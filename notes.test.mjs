import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { NotesStore, serveNotes } from './notes.mjs';
import { canApplyLoadedBoard, mergeBoards } from './public/notes-model.js';
import * as workspace from './public/notes-model.js';

const card = (id = 'note-1', body = 'Remember this') => ({ id, kind: 'note', title: 'A thought', body, items: [], archived: false });
const temporaryStore = async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'center-notes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { file: path.join(directory, 'notes.json'), store: new NotesStore(path.join(directory, 'notes.json')) };
};

test('notes persist across store instances, including checklists and archived cards', async t => {
  const { file, store } = await temporaryStore(t);
  assert.deepEqual(await store.read(), { version: 1, revision: 0, cards: [] });
  const cards = [card(), { ...card('list-1'), kind: 'checklist', archived: true, items: [{ id: 'item-1', text: 'Do this', done: true }] }];
  const saved = await store.save({ revision: 0, cards });
  assert.equal(saved.revision, 1);
  assert.deepEqual((await new NotesStore(file).read()).cards, cards);
});

test('folders, empty folders, and note membership survive a store reload', async t => {
  const { file, store } = await temporaryStore(t);
  const folders = [{ id: 'work', name: 'Work' }, { id: 'empty', name: 'Ideas' }];
  const cards = [{ ...card(), folderId: 'work', items: [{ id: 'task', text: 'Ship', done: true }] }];
  const saved = await store.save({ revision: 0, folders, cards });
  assert.equal(saved.version, 3);
  const reloaded = await new NotesStore(file).read();
  assert.deepEqual(reloaded.folders, folders);
  assert.deepEqual(reloaded.cards, cards);
});

test('version-1 notes upgrade without changing existing content or archive state', async t => {
  const { file, store } = await temporaryStore(t);
  const cards = [{ ...card(), kind: 'checklist', archived: true, items: [{ id: 'task', text: 'Keep', done: true }] }];
  await writeFile(file, JSON.stringify({ version: 1, revision: 4, cards }));
  assert.deepEqual((await store.read()).cards, cards);
  const saved = await store.save({ revision: 4, cards, folders: [] });
  assert.equal(saved.version, 3);
  assert.deepEqual(saved.cards, cards);
});

test('an older client cannot erase folders or membership by omitting the new fields', async t => {
  const { store } = await temporaryStore(t);
  await store.save({ revision: 0, folders: [{ id: 'work', name: 'Work' }], cards: [{ ...card(), folderId: 'work' }] });
  const saved = await store.save({ revision: 1, cards: [card('note-1', 'Edited by older client')] });
  assert.deepEqual(saved.folders, [{ id: 'work', name: 'Work' }]);
  assert.equal(saved.cards[0].folderId, 'work');
  assert.equal(saved.cards[0].body, 'Edited by older client');
});

test('invalid folders and unknown membership cannot overwrite saved notes', async t => {
  const { file, store } = await temporaryStore(t);
  await store.save({ revision: 0, cards: [card()], folders: [] });
  const before = await readFile(file, 'utf8');
  for (const folders of [[{ id: 'work', name: '' }], [{ id: 'work', name: 'x'.repeat(121) }], [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], Array.from({ length: 101 }, (_, i) => ({ id: `f${i}`, name: 'Folder' }))]) {
    await assert.rejects(store.save({ revision: 1, cards: [card()], folders }), error => error.status === 400);
  }
  await assert.rejects(store.save({ revision: 1, cards: [{ ...card(), folderId: 'missing' }], folders: [] }), error => error.status === 400);
  assert.equal(await readFile(file, 'utf8'), before);
});

test('folder merging retains remote additions and local renames without changing identities', () => {
  const base = [{ id: 'work', name: 'Work' }];
  const merged = workspace.mergeFolders(base, [{ id: 'work', name: 'Projects' }, { id: 'local', name: 'Ideas' }], [...base, { id: 'remote', name: 'Personal' }]);
  assert.deepEqual(merged, [{ id: 'work', name: 'Projects' }, { id: 'remote', name: 'Personal' }, { id: 'local', name: 'Ideas' }]);
  assert.deepEqual(workspace.mergeFolders(base, base, [{ id: 'work', name: 'Remote rename' }]), [{ id: 'work', name: 'Remote rename' }]);
});

test('a conflicting active note has an explicit mapping to its preserved local copy', () => {
  const base = [card('active', 'original')];
  const merged = mergeBoards(base, [card('active', 'local draft')], [card('active', 'remote draft')], () => 'recovered');
  assert.equal(merged.localCopies?.active, 'recovered');
  assert.equal(merged.cards.find(note => note.id === 'recovered').conflictOf, 'active');
});

test('simultaneous folder additions at the limit leave all notes saveable', async t => {
  const { store } = await temporaryStore(t);
  const base = { folders: Array.from({ length: 99 }, (_, i) => ({ id: `f${i}`, name: `Folder ${i}` })), cards: [] };
  const local = { folders: [...base.folders, { id: 'local', name: 'Local folder' }], cards: [{ ...card('local-note'), folderId: 'local' }] };
  const remote = { folders: [...base.folders, { id: 'remote', name: 'Remote folder' }], cards: [{ ...card('remote-note'), folderId: 'remote' }] };
  await store.save({ revision: 0, ...remote });
  const merged = workspace.mergeNoteWorkspace(base, local, remote);
  assert.equal(merged.folders.length, 100);
  assert.equal(merged.droppedFolders, 1);
  assert.equal(merged.cards.find(note => note.id === 'local-note').folderId, null);
  assert.equal(merged.cards.find(note => note.id === 'remote-note').folderId, 'remote');
  const saved = await store.save({ revision: 1, cards: merged.cards, folders: merged.folders });
  assert.equal(saved.cards.length, 2);
});

test('recovery copies remain saveable when the normal note limit is reached', async t => {
  const { store } = await temporaryStore(t);
  const base = Array.from({ length: 200 }, (_, i) => card(`note-${i}`));
  const local = structuredClone(base); local[0].body = 'Local draft';
  const remote = structuredClone(base); remote[0].body = 'Remote draft';
  await store.save({ revision: 0, cards: remote });
  const merged = mergeBoards(base, local, remote, () => 'recovered');
  const saved = await store.save({ revision: 1, cards: merged.cards });
  assert.equal(saved.cards.length, 201);
  assert.equal(saved.cards.find(note => note.id === 'recovered').body, 'Local draft');
  assert.equal(saved.cards.find(note => note.id === 'note-0').body, 'Remote draft');
  await assert.rejects(store.save({ revision: 2, cards: [...base, card('extra-normal-note')] }), error => error.status === 400);
});

test('simultaneous new notes at capacity preserve both writers as saveable notes', async t => {
  const { store } = await temporaryStore(t);
  const base = Array.from({ length: 199 }, (_, i) => card(`note-${i}`));
  const local = [card('local-new', 'Local new note'), ...base];
  const remote = [card('remote-new', 'Remote new note'), ...base];
  await store.save({ revision: 0, cards: remote });
  const merged = mergeBoards(base, local, remote);
  const saved = await store.save({ revision: 1, cards: merged.cards });
  assert.equal(saved.cards.length, 201);
  assert.equal(saved.cards.filter(note => !note.conflictOf).length, 200);
  assert.equal(saved.cards.find(note => note.id === 'local-new').body, 'Local new note');
  assert.equal(saved.cards.find(note => note.id === 'remote-new').body, 'Remote new note');
});

test('note navigation follows explorer order and wraps notes, including notes with no checklist', () => {
  const folders = [{ id: 'work', name: 'Work' }, { id: 'personal', name: 'Personal' }];
  const cards = [{ ...card('personal'), folderId: 'personal' }, { ...card('hidden'), archived: true }, { ...card('work'), folderId: 'work' }, card('unfiled')];
  const ordered = workspace.orderedNotes(cards, folders, false);
  assert.deepEqual(ordered.map(note => note.id), ['unfiled', 'work', 'personal']);
  assert.equal(workspace.noteNavigationTarget(ordered, 'personal', 'nextSession'), 'unfiled');
  assert.equal(workspace.noteNavigationTarget(ordered, 'unfiled', 'previousSession'), 'personal');
  assert.equal(workspace.noteNavigationTarget(ordered, 'unfiled', '2'), 'work');
  assert.equal(workspace.noteNavigationTarget(ordered, 'unfiled', '9'), null);
  assert.equal(workspace.noteNavigationTarget([], null, 'nextSession'), null);
  assert.equal(workspace.noteNavigationTarget(ordered, null, 'previousSession'), 'personal');
  assert.deepEqual(workspace.orderedNotes(cards, folders, true).map(note => note.id), ['hidden']);
});

test('quick open matches titles case-insensitively and prioritizes title prefixes', () => {
  const cards = [{ ...card('b'), title: 'Review project plan' }, { ...card('a'), title: 'Project plan' }, { ...card('c', 'project plan'), title: 'Other note' }, { ...card('d'), title: '' }];
  assert.deepEqual(workspace.searchNotes(cards, ' PROJECT plan ').map(note => note.id), ['a', 'b']);
  assert.deepEqual(workspace.searchNotes(cards, 'missing'), []);
  assert.deepEqual(workspace.searchNotes(cards, '').map(note => note.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(workspace.searchNotes(cards, 'untitled').map(note => note.id), ['d']);
});

test('concurrent saves from separate store instances reject a stale writer', async t => {
  const { file, store } = await temporaryStore(t);
  const results = await Promise.allSettled([
    store.save({ revision: 0, cards: [card('first')] }),
    new NotesStore(file).save({ revision: 0, cards: [card('second')] }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = results.find(result => result.status === 'rejected');
  assert.equal(rejected.reason.status, 409);
  const persisted = await new NotesStore(file).read();
  assert.equal(persisted.revision, 1);
  assert.equal(persisted.cards.length, 1);
  assert.deepEqual(rejected.reason.state, persisted);
});

test('invalid or corrupt data cannot overwrite an existing board', async t => {
  const { file, store } = await temporaryStore(t);
  await store.save({ revision: 0, cards: [card()] });
  const before = await readFile(file, 'utf8');
  await assert.rejects(store.save({ revision: 1, cards: [{ ...card(), body: 'x'.repeat(20001) }] }), error => error.status === 400);
  assert.equal(await readFile(file, 'utf8'), before);
  await writeFile(file, '{broken');
  await assert.rejects(store.save({ revision: 1, cards: [] }));
  assert.equal(await readFile(file, 'utf8'), '{broken');
});

test('concurrent edits merge independent cards and retain both conflicting versions', () => {
  const base = [card('a', 'original A'), card('b', 'original B')];
  const independent = mergeBoards(base, [card('a', 'local A'), base[1]], [base[0], card('b', 'remote B')], () => 'copy');
  assert.deepEqual(independent.cards.map(item => item.body), ['local A', 'remote B']);
  assert.equal(independent.copies, 0);
  const conflict = mergeBoards(base, [card('a', 'local A'), base[1]], [card('a', 'remote A'), base[1]], () => 'copy');
  assert.equal(conflict.copies, 1);
  assert.deepEqual(conflict.cards.map(item => item.body).sort(), ['local A', 'original B', 'remote A']);
  assert.equal(conflict.cards.find(item => item.id === 'copy').title, 'A thought (local copy)');
});

test('retrying a save already committed does not duplicate cards', () => {
  const base = [card('a', 'original')];
  const edited = [card('a', 'edited')];
  assert.deepEqual(mergeBoards(base, edited, edited, () => 'copy'), { cards: edited, copies: 0 });
});

test('a conflict copy preserves a title already at the length limit', () => {
  const original = { ...card(), title: 'A'.repeat(200) };
  const merged = mergeBoards([original], [{ ...original, body: 'local' }], [{ ...original, body: 'remote' }], () => 'copy');
  assert.equal(merged.cards.find(item => item.id === 'copy').title, original.title);
});

test('a delayed load cannot replace edits that have already autosaved', () => {
  // GET starts at revision 7, then typing and its PUT finish before GET returns.
  assert.equal(canApplyLoadedBoard(4, 5, 7, 8), false);
  // Even a newer remote revision must go through conflict merging after local edits.
  assert.equal(canApplyLoadedBoard(4, 5, 9, 8), false);
  assert.equal(canApplyLoadedBoard(4, 4, 6, 7), false);
  assert.equal(canApplyLoadedBoard(4, 4, 8, 7), true);
});

test('card and checklist IDs must be strings', async t => {
  const { store } = await temporaryStore(t);
  await assert.rejects(store.save({ revision: 0, cards: [{ ...card(), id: null }] }), error => error.status === 400);
  await assert.rejects(store.save({ revision: 0, cards: [{ ...card(), kind: 'checklist', items: [{ id: 123, text: 'Task', done: false }] }] }), error => error.status === 400);
  assert.equal((await store.read()).revision, 0);
});

test('notes API enforces write origin, validates JSON, and returns conflict state', async t => {
  const { store } = await temporaryStore(t);
  let origin;
  const server = http.createServer((request, response) => serveNotes(request, response, store, [origin]));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `${origin}/api/notes`;
  assert.equal((await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, cards: [] }) })).status, 403);
  assert.equal((await fetch(url, { headers: { Origin: 'https://example.com' } })).status, 403);
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'PUT', headers, body: '{broken' })).status, 400);
  const saved = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ revision: 0, cards: [card()] }) });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).revision, 1);
  const conflict = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ revision: 0, cards: [] }) });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).state.cards[0].body, 'Remember this');
  assert.equal((await (await fetch(url)).json()).revision, 1);
});

test('stale cleanup cannot remove another process’s live lease or acknowledge two conflicting saves', { timeout: 10000 }, async t => {
  const { file } = await temporaryStore(t);
  const directory = path.dirname(file);
  const dead = spawn(process.execPath, ['-e', '']);
  const deadPID = dead.pid;
  await once(dead, 'exit');
  const staleID = randomUUID();
  await mkdir(`${file}.locks`);
  await writeFile(path.join(`${file}.locks`, `${staleID}.json`), JSON.stringify({ id: staleID, pid: deadPID, ticket: 1, choosing: false }));
  const release = path.join(directory, 'release-cleaner');
  const worker = path.join(directory, 'worker.mjs');
  await writeFile(worker, `
    import { NotesStore } from ${JSON.stringify(new URL('./notes.mjs', import.meta.url).href)};
    import { existsSync } from 'node:fs';
    const [file, mode, stalePID, release] = process.argv.slice(2);
    const store = new NotesStore(file);
    if (mode === 'cleaner') {
      const kill = process.kill.bind(process);
      let paused = false;
      process.kill = (pid, signal) => {
        if (pid === Number(stalePID) && !paused) {
          paused = true;
          process.send({ type: 'observed-stale' });
          while (!existsSync(release)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        }
        return kill(pid, signal);
      };
      await store.leases();
    } else {
      const read = store.read.bind(store);
      store.read = async () => {
        const value = await read();
        process.send({ type: 'read-revision' });
        await new Promise(resolve => process.once('message', resolve));
        return value;
      };
    }
    try {
      const state = await store.save({ revision: 0, cards: [{ id: mode, kind: 'note', title: mode, body: mode, items: [], archived: false }] });
      process.send({ type: 'result', status: 200, state });
    } catch (error) { process.send({ type: 'result', status: error.status }); }
    process.disconnect();
  `);
  const start = mode => {
    const child = fork(worker, [file, mode, String(deadPID), release], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const queued = [];
    const waiting = new Map();
    child.on('message', message => {
      const resolve = waiting.get(message.type);
      if (resolve) { waiting.delete(message.type); resolve(message); }
      else queued.push(message);
    });
    child.next = type => {
      const index = queued.findIndex(message => message.type === type);
      if (index !== -1) return Promise.resolve(queued.splice(index, 1)[0]);
      return new Promise(resolve => waiting.set(type, resolve));
    };
    return child;
  };
  const cleaner = start('cleaner');
  await cleaner.next('observed-stale');
  const writer = start('writer');
  await writer.next('read-revision');
  await writeFile(release, 'go');
  // A live writer stays protected while the paused cleaner resumes stale cleanup.
  await new Promise(resolve => setTimeout(resolve, 100));
  writer.send('finish');
  const results = await Promise.all([writer.next('result'), cleaner.next('result')]);
  assert.deepEqual(results.map(result => result.status), [200, 409]);
  const saved = await new NotesStore(file).read();
  assert.equal(saved.revision, 1);
  assert.equal(saved.cards[0].id, 'writer');
});


test('nested folders and trash metadata survive version-3 persistence', async t => {
  const { store, file } = await temporaryStore(t);
  const folders = [{ id: 'work', name: 'Work', parentId: null }, { id: 'project', name: 'Project', parentId: 'work', trashId: 'deleted' }];
  const cards = [{ ...card(), folderId: 'project', trashId: 'deleted' }];
  await store.save({ revision: 0, cards, folders });
  const saved = await new NotesStore(file).read();
  assert.equal(saved.version, 3);
  assert.deepEqual(saved.folders, folders);
  assert.deepEqual(saved.cards, cards);
});

test('invalid parent graphs and live contents in Trash cannot overwrite the store', async t => {
  const { store, file } = await temporaryStore(t);
  await store.save({ revision: 0, cards: [], folders: [] });
  const before = await readFile(file, 'utf8');
  const graphs = [
    [{ id: 'a', name: 'A', parentId: 'missing' }],
    [{ id: 'a', name: 'A', parentId: 'a' }],
    [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }],
    [{ id: 'a', name: 'A', trashId: 'deleted' }, { id: 'b', name: 'B', parentId: 'a' }],
    [{ id: 'a', name: 'A', trashId: 42 }],
  ];
  for (const folders of graphs) await assert.rejects(store.save({ revision: 1, cards: [], folders }), error => error.status === 400);
  await assert.rejects(store.save({ revision: 1, cards: [{ ...card(), folderId: 'a' }], folders: [{ id: 'a', name: 'A', trashId: 'deleted' }] }), error => error.status === 400);
  assert.equal(await readFile(file, 'utf8'), before);
});

test('older clients cannot strip nesting or restore Trash by omitting metadata', async t => {
  const { store } = await temporaryStore(t);
  await store.save({ revision: 0, cards: [{ ...card(), folderId: 'child', trashId: 'deleted' }], folders: [{ id: 'root', name: 'Root' }, { id: 'child', name: 'Child', parentId: 'root' }] });
  const saved = await store.save({ revision: 1, cards: [{ ...card(), folderId: 'child' }], folders: [{ id: 'root', name: 'Root' }, { id: 'child', name: 'Renamed' }] });
  assert.equal(saved.folders[1].parentId, 'root');
  assert.equal(saved.cards[0].trashId, 'deleted');
});

test('navigation follows nested explorer order and excludes trashed entries', () => {
  const folders = [{ id: 'child', name: 'Project', parentId: 'work' }, { id: 'other', name: 'Personal' }, { id: 'work', name: 'Work' }, { id: 'gone', name: 'Gone', trashId: 'deleted' }];
  const cards = [{ ...card('nested'), folderId: 'child' }, { ...card('root'), folderId: 'work' }, { ...card('other'), folderId: 'other' }, card('unfiled'), { ...card('deleted'), folderId: 'gone', trashId: 'deleted' }];
  assert.deepEqual(workspace.orderedNotes(cards, folders).map(note => note.id), ['unfiled', 'other', 'root', 'nested']);
  assert.deepEqual(workspace.orderedFolders(folders).map(folder => folder.id), ['other', 'work', 'child']);
  assert.equal(workspace.folderPath(folders, 'child'), 'Work / Project');
  assert.deepEqual(workspace.orderedNotes(cards, folders, false, true).map(note => note.id), ['deleted']);
});

test('trash and restore a folder subtree without restoring previously deleted items', async t => {
  const { store } = await temporaryStore(t);
  const original = { folders: [{ id: 'work', name: 'Work' }, { id: 'child', name: 'Project', parentId: 'work' }, { id: 'old', name: 'Old', parentId: 'work', trashId: 'earlier' }], cards: [
    { ...card('active'), folderId: 'child', items: [{ id: 'item', text: 'Keep', done: true }] },
    { ...card('archived'), folderId: 'work', archived: true },
    { ...card('old-note'), folderId: 'child', trashId: 'earlier' }, card('outside')
  ] };
  const deleted = workspace.trashEntry(original, 'folder', 'work', 'batch');
  assert.equal(original.folders[0].trashId, undefined);
  assert.deepEqual(deleted.folders.map(folder => folder.trashId), ['batch', 'batch', 'earlier']);
  assert.deepEqual(deleted.cards.map(note => note.trashId), ['batch', 'batch', 'earlier', undefined]);
  await store.save({ revision: 0, ...deleted });
  const restored = workspace.restoreEntry(deleted, 'folder', 'work');
  assert.deepEqual(restored.cards[0].items, original.cards[0].items);
  assert.equal(restored.cards[1].archived, true);
  assert.equal(restored.cards[2].trashId, 'earlier');
  assert.equal(restored.folders[2].trashId, 'earlier');
  assert.equal(restored.folders[1].parentId, 'work');
  assert.ok(!restored.cards[0].trashId && !restored.folders[0].trashId);
  await store.save({ revision: 1, ...restored });
});

test('restoring one note restores its ancestor folders without restoring sibling notes', async t => {
  const { store } = await temporaryStore(t);
  const trashed = { folders: [{ id: 'root', name: 'Root', trashId: 'batch' }, { id: 'child', name: 'Child', parentId: 'root', trashId: 'batch' }], cards: [
    { ...card('one'), folderId: 'child', trashId: 'batch' }, { ...card('two'), folderId: 'child', trashId: 'batch' }
  ] };
  const restored = workspace.restoreEntry(trashed, 'note', 'one');
  assert.ok(restored.folders.every(folder => !folder.trashId));
  assert.ok(!restored.cards[0].trashId);
  assert.equal(restored.cards[1].trashId, 'batch');
  await store.save({ revision: 0, ...restored });
});

test('a concurrent deletion preserves edited and newly added notes in reachable live folders', async t => {
  const { store } = await temporaryStore(t);
  const base = { folders: [{ id: 'root', name: 'Root' }, { id: 'child', name: 'Child', parentId: 'root' }], cards: [{ ...card('draft', 'original'), folderId: 'child' }] };
  const remote = workspace.trashEntry(base, 'folder', 'root', 'batch');
  const local = structuredClone(base); local.cards[0].body = 'Edited locally'; local.cards.push({ ...card('new'), folderId: 'child' });
  const merged = workspace.mergeNoteWorkspace(base, local, remote, () => 'local-copy');
  const edited = merged.cards.find(note => note.id === 'local-copy');
  assert.equal(edited.body, 'Edited locally');
  assert.ok(!edited.trashId);
  assert.equal(edited.folderId, null);
  assert.equal(merged.cards.find(note => note.id === 'new').folderId, null);
  assert.equal(merged.cards.find(note => note.id === 'draft').trashId, 'batch');
  await store.save({ revision: 0, cards: merged.cards, folders: merged.folders });
});

test('concurrent hierarchy edits cannot leave cycles or children under trashed parents', async t => {
  const { store } = await temporaryStore(t);
  const base = { folders: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], cards: [] };
  const local = { folders: [{ ...base.folders[0], parentId: 'b' }, base.folders[1]], cards: [] };
  const remote = { folders: [base.folders[0], { ...base.folders[1], parentId: 'a' }], cards: [] };
  const merged = workspace.mergeNoteWorkspace(base, local, remote);
  await store.save({ revision: 0, cards: merged.cards, folders: merged.folders });
  assert.equal(workspace.orderedFolders(merged.folders).length, 2);
});

test('renaming a folder while another window deletes it still allows the conflict retry to save', async t => {
  const { store } = await temporaryStore(t);
  const base = { folders: [{ id: 'work', name: 'Work' }], cards: [{ ...card('base'), folderId: 'work' }] };
  await store.save({ revision: 0, ...base });
  const remote = workspace.trashEntry(base, 'folder', 'work', 'deleted-remotely');
  await store.save({ revision: 1, ...remote });
  const local = structuredClone(base); local.folders[0].name = 'Projects'; local.cards.push({ ...card('new'), folderId: 'work' });
  const merged = workspace.mergeNoteWorkspace(base, local, remote);
  assert.equal(merged.folders[0].name, 'Projects');
  assert.equal(merged.folders[0].trashId, 'deleted-remotely');
  assert.equal(merged.cards.find(note => note.id === 'new').folderId, null);
  const saved = await store.save({ revision: 2, cards: merged.cards, folders: merged.folders });
  assert.equal(saved.cards.find(note => note.id === 'new').body, 'Remember this');
});

test('restoring a folder or note disambiguates revived names while preserving live replacements', async t => {
  const { store } = await temporaryStore(t);
  const state = { folders: [{ id: 'old', name: 'Work', trashId: 'deleted' }, { id: 'new', name: 'Work' }], cards: [{ ...card('old-note'), folderId: 'old', trashId: 'deleted' }] };
  for (const [type, id] of [['folder', 'old'], ['note', 'old-note']]) {
    const restored = workspace.restoreEntry(state, type, id);
    assert.equal(restored.folders.find(folder => folder.id === 'old').name, 'Work (2)');
    assert.equal(restored.folders.find(folder => folder.id === 'new').name, 'Work');
    assert.equal(restored.cards[0].folderId, 'old');
  }
  await store.save({ revision: 0, ...workspace.restoreEntry(state, 'folder', 'old') });
  assert.equal((await store.read()).folders[0].name, 'Work (2)');
});

test('concurrent same-named folders get distinct sibling names but keep names in different parents', () => {
  const base = { folders: [{ id: 'root', name: 'Root' }], cards: [] };
  const local = { folders: [...base.folders, { id: 'local', name: 'Ideas' }, { id: 'child', name: 'Ideas', parentId: 'root' }], cards: [] };
  const remote = { folders: [...base.folders, { id: 'remote', name: 'Ideas' }], cards: [] };
  const merged = workspace.mergeNoteWorkspace(base, local, remote);
  assert.equal(merged.folders.find(folder => folder.id === 'remote').name, 'Ideas');
  assert.equal(merged.folders.find(folder => folder.id === 'local').name, 'Ideas (2)');
  assert.equal(merged.folders.find(folder => folder.id === 'child').name, 'Ideas');
});

test('existing checklists open in body order and inline edits persist across reloads', async t => {
  const { noteText } = await import('./public/notes-text.js');
  const { file, store } = await temporaryStore(t);
  const legacy = { ...card(), items: [{ id: 'a', text: 'Task', done: true }] };
  const body = noteText(legacy);
  assert.equal(body, 'Remember this\n☑ Task');
  const edited = { ...legacy, kind: 'inline', body: body + '\nFollow-up\n☐ Next', items: [] };
  await store.save({ revision: 0, cards: [edited] });
  const saved = await new NotesStore(file).read();
  assert.equal(saved.version, 4);
  assert.equal(noteText(saved.cards[0]), edited.body);
});

test('inline notes retain the separate prose and task budgets', async t => {
  const { store } = await temporaryStore(t);
  const prose = 'a'.repeat(20000), task = '☐ ' + 'b'.repeat(1000);
  const inline = body => ({ ...card(), kind: 'inline', body });
  await store.save({ revision: 0, cards: [inline(prose + '\n' + task)] });
  for (const invalid of [prose + 'a', task + 'b', Array(101).fill('☐ x').join('\n')]) {
    await assert.rejects(store.save({ revision: 1, cards: [inline(invalid)] }), error => error.status === 400);
  }
});

test('checklist commands insert at the caret, retain selected text and exit an empty task', async () => {
  const { checklistEdit } = await import('./public/notes-text.js');
  const apply = (text, start, end, key) => {
    const edit = checklistEdit(text, start, end, key);
    return text.slice(0, edit.start) + edit.value + text.slice(edit.end);
  };
  assert.equal(apply('abovebelow', 5, 5, 'Checklist'), 'above\n☐ \nbelow');
  assert.equal(apply('one\ntwo', 0, 4, 'Checklist'), '☐ one\ntwo');
  assert.equal(apply('☑ task', 0, 0, 'Checklist'), '☐ \n☑ task');
  assert.equal(apply('a\nb\nc', 2, 5, 'Checklist'), 'a\n☐ b\n☐ c');
  assert.equal(apply('☑ one\nafter', 5, 5, 'Enter'), '☑ one\n☐ \nafter');
  assert.equal(apply('☑ one\n☐ \nafter', 8, 8, 'Enter'), '☑ one\n\nafter');
  assert.equal(checklistEdit('normal', 3, 3, 'Enter'), null);
});
