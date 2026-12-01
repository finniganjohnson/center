import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

async function startServer(t, file) {
  const child = fork(new URL('./server.mjs', import.meta.url), [], {
    silent: true, env: { ...process.env, PORT: '0', CENTER_LEADS_FILE: file,
      CODEX_IPC_SOCKET: path.join(path.dirname(file), 'no-socket'), CLAUDE_BIN: '/usr/bin/false' },
  });
  const stopped = once(child, 'exit');
  t.after(async () => { child.kill(); await stopped; });
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) if (line.startsWith('Center: ')) return line.slice(8) + '/api/leads';
    throw new Error('Server exited before startup.');
  } finally { lines.close(); }
}

function json(url, method, data, headers) {
  return fetch(url, { method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...headers } });
}

test('browser and agent servers share persistent leads and reject stale edits', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'center-leads-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'leads.json');
  const a = await startServer(t, file);
  const b = await startServer(t, file);
  assert.deepEqual(await (await fetch(a)).json(), { leads: [] });
  const id = randomUUID();
  const input = { id, company: ' Sample ', role: 'Engineer' };
  const created = await json(a, 'POST', input);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('location'), '/api/leads/' + id);
  assert.equal(created.headers.get('etag'), '"1"');
  const lead = await created.json();
  assert.equal(lead.company, 'Sample');
  assert.equal(lead.status, 'open');
  assert.equal(lead.replyStatus, 'unreplied');
  assert.equal(lead.lastMessageDate, '');
  assert.equal((await json(b, 'POST', input)).status, 409);
  assert.deepEqual(await (await fetch(b + '/' + id)).json(), lead);

  const item = a + '/' + id;
  const otherItem = b + '/' + id;
  const edits = await Promise.all([
    json(item, 'PATCH', { contact: 'Sam' }, { 'If-Match': '"1"' }),
    json(otherItem, 'PATCH', { status: 'closed' }, { 'If-Match': '"1"' }),
  ]);
  assert.deepEqual(edits.map(r => r.status).sort(), [200, 412]);
  const changes = await Promise.all([
    json(item, 'PATCH', { lastCallDate: '2026-11-30' }),
    json(otherItem, 'PATCH', { nextStep: 'Follow up', replyStatus: 'inConversation', lastMessageDate: '2026-11-29', lastMessageTime: '09:26' }),
  ]);
  assert.deepEqual(changes.map(r => r.status), [200, 200]);
  const current = await (await fetch(otherItem)).json();
  assert.equal(current.version, 4);
  assert.equal(current.role, 'Engineer');
  assert.equal(current.lastCallDate, '2026-11-30');
  assert.equal(current.nextStep, 'Follow up');
  assert.equal(current.replyStatus, 'inConversation');
  assert.equal(current.lastMessageDate, '2026-11-29');
  assert.equal(current.lastMessageTime, '09:26');

  for (const data of [{ company: '' }, { replyStatus: 'invalid' }, { lastMessageTime: '25:30' }, { lastMessageDate: '2026-02-30' }, { lastMessageDate: '', lastMessageTime: '09:26' }, { lastCallDate: '2026-02-31' }, { version: 0 }, { status: 'lost' }, []]) {
    assert.equal((await json(item, 'PATCH', data)).status, 400);
  }
  assert.equal((await fetch(item, { method: 'DELETE', headers: { Origin: 'https://example.com' } })).status, 403);
  assert.equal((await fetch(a, { method: 'POST', body: 'company=test' })).status, 415);
  assert.equal((await fetch(item, { method: 'DELETE', headers: { 'If-Match': '"1"' } })).status, 412);
  const cleared = await json(item, 'PATCH', { lastMessageDate: '' }, { 'If-Match': '"4"' });
  assert.equal((await cleared.json()).lastMessageTime, '');
  assert.equal((await fetch(item, { method: 'DELETE', headers: { 'If-Match': '"5"' } })).status, 204);
  assert.equal((await fetch(otherItem)).status, 404);
  assert.deepEqual(await (await fetch(a)).json(), { leads: [] });
});
