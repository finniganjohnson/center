import { validNoteText } from './public/notes-text.js';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { FileLock, FileLockError } from './file-lock.mjs';
import { randomUUID } from 'node:crypto';

const MAX_BYTES = 2 * 1024 * 1024;
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
class NotesError extends Error {
  constructor(message, status, state) { super(message); this.status = status; this.state = state; }
}
const invalid = () => { throw new NotesError('This board is too large or contains invalid notes.', 400); };
const validOptionalID = value => value == null || typeof value === 'string' && idPattern.test(value);
function foldersFrom(value) {
  if (!Array.isArray(value) || value.length > 100) invalid();
  const seen = new Set();
  return value.map(folder => {
    if (!folder || typeof folder.id !== 'string' || !idPattern.test(folder.id) || seen.has(folder.id)
      || typeof folder.name !== 'string' || !folder.name.trim() || folder.name.length > 120
      || !validOptionalID(folder.parentId) || !validOptionalID(folder.trashId)) invalid();
    seen.add(folder.id);
    return { id: folder.id, name: folder.name,
      ...(folder.parentId !== undefined ? { parentId: folder.parentId } : {}), ...(folder.trashId !== undefined ? { trashId: folder.trashId } : {}) };
  });
}
function checkMembership(cards, folders) {
  const byID = new Map(folders.map(folder => [folder.id, folder]));
  for (const folder of folders) {
    const seen = new Set([folder.id]);
    let parent = folder.parentId;
    while (parent != null) {
      const ancestor = byID.get(parent);
      if (!ancestor || seen.has(parent) || !folder.trashId && ancestor.trashId) invalid();
      seen.add(parent); parent = ancestor.parentId;
    }
  }
  if (cards.some(card => card.folderId != null && (!byID.has(card.folderId) || !card.trashId && byID.get(card.folderId).trashId))) invalid();
}
function cardsFrom(value) {
  // Reserve room for recovery copies without allowing more ordinary notes.
  if (!Array.isArray(value) || value.length > 400 || value.filter(card => !card?.conflictOf).length > 200) invalid();
  const seen = new Set();
  const cards = value.map(card => {
    if (!card || typeof card.id !== 'string' || !idPattern.test(card.id) || seen.has(card.id) || !['note', 'checklist', 'inline'].includes(card.kind)
      || typeof card.title !== 'string' || card.title.length > 200 || typeof card.body !== 'string'
      || typeof card.archived !== 'boolean' || !Array.isArray(card.items) || card.items.length > 100) invalid();
    if (card.kind === 'inline' ? card.items.length !== 0 || !validNoteText(card.body) : card.body.length > 20000) invalid();
    if (card.folderId !== undefined && card.folderId !== null && (typeof card.folderId !== 'string' || !idPattern.test(card.folderId))) invalid();
    if (card.conflictOf !== undefined && (typeof card.conflictOf !== 'string' || !idPattern.test(card.conflictOf))) invalid();
    if (!validOptionalID(card.trashId)) invalid();
    seen.add(card.id);
    const itemIDs = new Set();
    const items = card.items.map(item => {
      if (!item || typeof item.id !== 'string' || !idPattern.test(item.id) || itemIDs.has(item.id) || typeof item.text !== 'string' || item.text.length > 1000 || typeof item.done !== 'boolean') invalid();
      itemIDs.add(item.id);
      return { id: item.id, text: item.text, done: item.done };
    });
    return { id: card.id, kind: card.kind, title: card.title, body: card.body, items, archived: card.archived,
      ...(card.folderId !== undefined ? { folderId: card.folderId } : {}), ...(card.conflictOf !== undefined ? { conflictOf: card.conflictOf } : {}),
      ...(card.trashId !== undefined ? { trashId: card.trashId } : {}) };
  });
  if (Buffer.byteLength(JSON.stringify(cards)) > MAX_BYTES) invalid();
  return cards;
}

export class NotesStore extends FileLock {
  constructor(file) { super(file); this.file = file; }
  async read() {
    let text;
    try { text = await readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return { version: 1, revision: 0, cards: [] }; throw error; }
    const value = JSON.parse(text);
    if (![1, 2, 3, 4].includes(value.version) || !Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error('Unsupported notes file.');
    const cards = cardsFrom(value.cards);
    const folders = foldersFrom(value.folders ?? []);
    checkMembership(cards, folders);
    return { version: value.version, revision: value.revision, cards, ...(value.folders !== undefined ? { folders } : {}) };
  }
  async save(value) {
    if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0) invalid();
    const cards = cardsFrom(value.cards);
    const suppliedFolders = value.folders === undefined ? undefined : foldersFrom(value.folders);
    const lease = await this.acquire();
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      const current = await this.read();
      if (current.revision !== value.revision) throw new NotesError('This board changed in another window.', 409, current);
      const folders = suppliedFolders ?? current.folders ?? [];
      // An older web client does not know about folder fields. Preserve them.
      if (suppliedFolders === undefined) {
        const existing = new Map(current.cards.map(card => [card.id, card.folderId]));
        for (const card of cards) if (card.folderId === undefined && existing.get(card.id) !== undefined) card.folderId = existing.get(card.id);
      }
      const previousFolders = new Map((current.folders ?? []).map(folder => [folder.id, folder]));
      for (const folder of folders) for (const field of ['parentId', 'trashId']) {
        const previous = previousFolders.get(folder.id);
        if (folder[field] === undefined && previous?.[field] !== undefined) folder[field] = previous[field];
      }
      const previousCards = new Map(current.cards.map(card => [card.id, card]));
      for (const card of cards) if (card.trashId === undefined && previousCards.get(card.id)?.trashId !== undefined) card.trashId = previousCards.get(card.id).trashId;
      checkMembership(cards, folders);
      // Older servers must refuse a board once it contains inline checklists.
      const version = current.version === 4 || cards.some(card => card.kind === 'inline') ? 4 : 3;
      const next = { version, revision: current.revision + 1, cards, folders };
      if (Buffer.byteLength(JSON.stringify(next)) > MAX_BYTES) invalid();
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(next)); await file.sync(); }
      finally { await file.close(); }
      await rename(temporary, this.file);
      return next;
    } finally {
      await unlink(temporary).catch(() => {});
      await unlink(lease).catch(() => {});
    }
  }
}

export async function serveNotes(request, response, store, origins) {
  const reply = (status, value) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
  if ((request.headers.origin && !origins.includes(request.headers.origin)) || request.headers['sec-fetch-site'] === 'cross-site') {
    reply(403, { error: 'Open this board from Center.' }); return;
  }
  try {
    if (request.method === 'GET') { reply(200, await store.read()); return; }
    if (request.method !== 'PUT') { reply(405, { error: 'Method not allowed.' }); return; }
    if (!origins.includes(request.headers.origin)) { reply(403, { error: 'Open this board from Center.' }); return; }
    if (!request.headers['content-type']?.startsWith('application/json')) { reply(415, { error: 'Send notes as JSON.' }); return; }
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BYTES) { reply(413, { error: 'This board has reached its storage limit. Your edits are still here.' }); return; }
      chunks.push(chunk);
    }
    let value;
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { reply(400, { error: 'Could not read those notes.' }); return; }
    reply(200, await store.save(value));
  } catch (error) {
    const status = error instanceof FileLockError ? 503 : error instanceof NotesError ? error.status : 500;
    reply(status, { error: error instanceof NotesError || error instanceof FileLockError ? error.message : 'Could not access your saved notes. Your edits have not been discarded.', ...(error.state ? { state: error.state } : {}) });
  }
}
