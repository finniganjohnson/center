import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeStatus, claudeTarget } from './claude.mjs';

test('Claude interactive and background statuses map without guessing unknown values', () => {
  assert.equal(claudeStatus({ status: 'busy' }), 'working');
  assert.equal(claudeStatus({ status: 'waiting' }), 'attention');
  assert.equal(claudeStatus({ state: 'blocked' }), 'attention');
  assert.equal(claudeStatus({ status: 'idle' }, true), 'ready');
  assert.equal(claudeStatus({ status: 'new-value' }), 'unknown');
});

test('Claude desktop links use the host ID only for a matching live session', () => {
  const session = { sessionId: '123', kind: 'interactive' };
  const metadata = { sessionId: '123', entrypoint: 'claude-desktop', hostSessionId: 'local_abc-123' };
  assert.equal(claudeTarget(session, metadata).url, 'claude://code/continue?session=local_abc-123');
  assert.equal(claudeTarget(session, { ...metadata, sessionId: 'different' }).kind, 'details');
  assert.equal(claudeTarget(session, { ...metadata, hostSessionId: 'https://example.com' }).kind, 'details');
  assert.deepEqual(claudeTarget({ ...session, kind: 'background' }), { kind: 'copy', text: 'claude attach 123', label: 'Copy terminal attach command' });
});
