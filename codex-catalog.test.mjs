import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test('desktop sessions remain visible and track turns when the IPC listener is absent', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'center-catalog-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const profile = path.join(home, 'Library/Application Support/Codex');
  const sqlite = path.join(home, '.codex/sqlite');
  await mkdir(profile, { recursive: true });
  await mkdir(sqlite, { recursive: true });
  const lock = path.join(profile, 'SingletonLock');
  await symlink(`${os.hostname()}-${process.pid}`, lock);
  const db = path.join(sqlite, 'codex.db');
  const sql = query => execFileSync('/usr/bin/sqlite3', [db, query]);
  const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const idleId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  sql(`CREATE TABLE local_thread_catalog(host_id,thread_id,display_title,cwd,source_recency_at,missing_candidate);
    CREATE TABLE active_chat_turns(thread_id,profile,observed_at_ms);
    INSERT INTO local_thread_catalog VALUES
      ('local','${id}','Current chat','/work/example',2,0),
      ('local','${idleId}','Past chat','/work/example',1,0),
      ('local','cccccccc-cccc-cccc-cccc-cccccccccccc','Removed','/',3,1);
    INSERT INTO active_chat_turns VALUES ('${id}','${profile}',${Date.now()}),
      ('${idleId}','${profile}',1);`);
  const env = { ...process.env, HOME: home, CODEX_HOME: path.join(home, '.codex'), PORT: '0', CLAUDE_BIN: '/usr/bin/false' };
  delete env.CODEX_IPC_SOCKET;
  const child = spawn(process.execPath, ['server.mjs'], { cwd: import.meta.dirname, env });
  const exited = once(child, 'exit');
  t.after(async () => { child.kill(); await exited; });
  const [start] = await once(child.stdout, 'data');
  const endpoint = new URL('/api/state', start.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]);
  async function until(predicate) {
    let state;
    for (let tries = 0; tries < 35; tries++) {
      state = await (await fetch(endpoint)).json();
      if (predicate(state)) return state;
      await delay(100);
    }
    assert.fail(`Expected catalog state, got ${JSON.stringify(state.sources.codex)}: ${JSON.stringify(state.threads)}`);
  }
  const state = await until(state => state.sources.codex.connected && state.threads.length);
  assert.deepEqual(state.threads.map(t => [t.title, t.status, t.project]), [
    ['Current chat', 'working', 'example'], ['Past chat', 'idle', 'example'],
  ]);
  assert.equal(state.threads[0].url, `codex://threads/${id}`);
  sql(`DELETE FROM active_chat_turns WHERE thread_id='${id}'`);
  await until(state => state.threads.some(t => t.id === id && t.status === 'ready'));
  await unlink(lock);
  await until(state => !state.sources.codex.connected && state.threads.every(t => t.status === 'unknown'));
});
