import test from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeMonitor, claudeStatus, claudeTarget } from './claude.mjs';

test('Claude interactive and background statuses map without guessing unknown values', () => {
  assert.equal(claudeStatus({ status: 'busy' }), 'working');
  assert.equal(claudeStatus({ status: 'waiting' }), 'attention');
  assert.equal(claudeStatus({ state: 'blocked' }), 'attention');
  assert.equal(claudeStatus({ kind: 'background', state: 'blocked' }), 'paused');
  assert.equal(claudeStatus({ kind: 'background', state: 'running' }), 'working');
  assert.equal(claudeStatus({ kind: 'background', state: 'waiting' }), 'attention');
  assert.equal(claudeStatus({ status: 'idle' }, true), 'ready');
  assert.equal(claudeStatus({ status: 'new-value' }), 'unknown');
});

test('saved blocked background jobs are projected as paused, not a live input request', () => {
  const monitor = new ClaudeMonitor(() => {});
  monitor.connected = true;
  monitor.records.set('claude:parked', {
    key: 'claude:parked', id: 'parked', kind: 'background', title: 'Saved background job',
    project: 'example', rawStatus: 'blocked', ready: false, receivedAt: 0,
    target: { kind: 'copy', label: 'Copy terminal attach command' },
  });
  assert.equal(monitor.threads()[0].status, 'paused');
  monitor.records.get('claude:parked').rawStatus = 'running';
  assert.equal(monitor.threads()[0].status, 'working');
  monitor.connected = false;
  assert.equal(monitor.threads()[0].status, 'unknown');
});

test('Claude desktop links use the host ID only for a matching live session', () => {
  const session = { sessionId: '123', kind: 'interactive' };
  const metadata = { sessionId: '123', entrypoint: 'claude-desktop', hostSessionId: 'local_abc-123' };
  assert.equal(claudeTarget(session, metadata).url, 'claude://code/continue?session=local_abc-123');
  assert.equal(claudeTarget(session, { ...metadata, sessionId: 'different' }).kind, 'details');
  assert.equal(claudeTarget(session, { ...metadata, hostSessionId: 'https://example.com' }).kind, 'details');
  assert.deepEqual(claudeTarget({ ...session, kind: 'background' }), { kind: 'copy', text: 'claude attach 123', label: 'Copy terminal attach command' });
});
