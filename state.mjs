// Only these metadata fields survive a desktop snapshot. Transcript content is discarded.
const fields = new Set(['id', 'title', 'cwd', 'threadRuntimeStatus', 'hasUnreadTurn']);
const blocked = new Set(['__proto__', 'prototype', 'constructor']);

export function projectSnapshot(state) {
  return Object.fromEntries(Object.entries(state).filter(([key]) => fields.has(key)));
}

export function applyMetadataPatches(state, patches) {
  const next = structuredClone(state);
  for (const { op, path, value } of patches) {
    if (!Array.isArray(path)) throw new Error('Unsupported patch path');
    if (!path.length) {
      if (op === 'replace') return projectSnapshot(value);
      throw new Error('Unsupported root patch');
    }
    if (!fields.has(path[0])) continue;
    if (path.some(part => blocked.has(part))) throw new Error('Unsafe patch path');
    let parent = next;
    for (const part of path.slice(0, -1)) {
      if (parent[part] == null) throw new Error('Missing patch parent');
      parent = parent[part];
    }
    const key = path.at(-1);
    if (op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete parent[key];
    } else if (op === 'add' && Array.isArray(parent)) {
      parent.splice(Number(key), 0, value);
    } else if (op === 'add' || op === 'replace') parent[key] = value;
    else throw new Error('Unsupported patch operation');
  }
  return next;
}

export function classify(meta, ready = false) {
  const status = meta?.threadRuntimeStatus;
  if (status?.type === 'systemError') return 'error';
  if (status?.type === 'active') {
    if (status.activeFlags?.some(flag => ['waitingOnApproval', 'waitingOnUserInput'].includes(flag))) return 'attention';
    return 'working';
  }
  if (status?.type === 'idle') return ready ? 'ready' : 'idle';
  return 'unknown';
}

export function updateRecord(previous, change, owner) {
  if (change.type !== 'snapshot' && change.type !== 'patches') return null;
  if (change.type === 'patches' && (!previous || previous.owner !== owner || previous.revision !== change.baseRevision)) return null;
  const meta = change.type === 'snapshot'
    ? projectSnapshot(change.conversationState)
    : applyMetadataPatches(previous.meta, change.patches);
  const wasActive = previous?.meta?.threadRuntimeStatus?.type === 'active';
  const nowIdle = meta.threadRuntimeStatus?.type === 'idle';
  const ready = nowIdle && (Boolean(previous?.ready) || wasActive);
  return { meta, ready, owner, revision: change.revision, receivedAt: Date.now() };
}
