import test from 'node:test';
import assert from 'node:assert/strict';
import { projectSnapshot, classify, updateRecord } from './state.mjs';

test('working → needs input → turn ended → acknowledged', () => {
  let record = updateRecord(null, { type: 'snapshot', revision: 1, conversationState: { id: 'a', threadRuntimeStatus: { type: 'active', activeFlags: [] } } }, 'owner');
  assert.equal(classify(record.meta, record.ready), 'working');
  record = updateRecord(record, { type: 'patches', baseRevision: 1, revision: 2, patches: [{ op: 'add', path: ['threadRuntimeStatus', 'activeFlags', 0], value: 'waitingOnUserInput' }] }, 'owner');
  assert.equal(classify(record.meta, record.ready), 'attention');
  record = updateRecord(record, { type: 'patches', baseRevision: 2, revision: 3, patches: [{ op: 'replace', path: ['threadRuntimeStatus'], value: { type: 'idle' } }] }, 'owner');
  assert.equal(classify(record.meta, record.ready), 'ready');
  assert.equal(classify(record.meta, false), 'idle');
});

test('revision gaps and owner changes require a fresh snapshot', () => {
  const record = { revision: 4, owner: 'one', meta: {} };
  assert.equal(updateRecord(record, { type: 'patches', baseRevision: 3, revision: 5, patches: [] }, 'one'), null);
  assert.equal(updateRecord(record, { type: 'patches', baseRevision: 4, revision: 5, patches: [] }, 'two'), null);
});

test('transcripts are dropped and unsupported status stays unknown', () => {
  assert.deepEqual(projectSnapshot({ id: 'a', turns: ['private text'], turnHistory: { private: true }, title: 'Title' }), { id: 'a', title: 'Title' });
  assert.equal(classify({ threadRuntimeStatus: { type: 'futureStatus' } }), 'unknown');
  assert.equal(classify({ threadRuntimeStatus: { type: 'systemError' } }), 'error');
  assert.equal(classify({ threadRuntimeStatus: { type: 'active', activeFlags: ['waitingOnApproval'] } }), 'attention');
});
