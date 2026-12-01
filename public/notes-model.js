const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function canApplyLoadedBoard(startGeneration, currentGeneration, incomingRevision, currentRevision) {
  return startGeneration === currentGeneration && incomingRevision >= currentRevision;
}

// Keep independent edits; retain both versions if two windows edit the same card.
export function mergeBoards(base, local, remote, newID = () => crypto.randomUUID()) {
  const before = new Map(base.map(card => [card.id, card]));
  const latest = new Map(remote.map(card => [card.id, card]));
  const cards = remote.map(card => structuredClone(card));
  let copies = 0;
  const localCopies = Object.create(null);
  for (const card of local) {
    if (same(card, before.get(card.id)) || same(card, latest.get(card.id))) continue;
    const index = cards.findIndex(item => item.id === card.id);
    if (index === -1) {
      const added = structuredClone(card);
      if (!added.conflictOf && cards.filter(note => !note.conflictOf).length >= 200) {
        added.conflictOf = added.id;
        copies++;
      }
      cards.unshift(added);
    }
    else if (same(latest.get(card.id), before.get(card.id))) cards[index] = structuredClone(card);
    else {
      const title = card.title.length <= 187 ? `${card.title || 'Untitled'} (local copy)` : card.title;
      const id = newID();
      cards.unshift({ ...structuredClone(card), id, title, conflictOf: card.conflictOf || card.id });
      localCopies[card.id] = id;
      copies++;
    }
  }
  return { cards, copies, ...(Object.keys(localCopies).length ? { localCopies } : {}) };
}

// Stable folder IDs retain independent edits; concurrent metadata changes use the local value.
export function mergeFolders(base, local, remote) {
  const before = new Map(base.map(folder => [folder.id, folder]));
  const result = remote.map(folder => structuredClone(folder));
  for (const folder of local) {
    if (same(folder, before.get(folder.id))) continue;
    const index = result.findIndex(entry => entry.id === folder.id);
    if (index < 0) { if (result.length < 100) result.push(structuredClone(folder)); }
    else {
      // A rename must not undo an independent move or deletion in another window.
      for (const field of ['name', 'parentId', 'trashId']) {
        if (folder[field] !== undefined && !same(folder[field], before.get(folder.id)?.[field])) result[index][field] = folder[field];
      }
    }
  }
  return result;
}

export function mergeNoteWorkspace(base, local, remote, newID) {
  const merged = mergeBoards(base.cards, local.cards, remote.cards, newID);
  const folders = mergeFolders(base.folders, local.folders, remote.folders);
  const byID = new Map(folders.map(folder => [folder.id, folder]));
  // Independent hierarchy edits can form a cycle or remove a new child's parent.
  for (const folder of folders) {
    const seen = new Set([folder.id]);
    let parent = folder.parentId;
    while (parent != null) {
      const ancestor = byID.get(parent);
      if (!ancestor || seen.has(parent) || !folder.trashId && ancestor.trashId) { folder.parentId = null; break; }
      seen.add(parent); parent = ancestor.parentId;
    }
  }
  disambiguateFolderNames(folders);
  const droppedFolders = local.folders.filter(folder => !byID.has(folder.id)).length;
  let relocatedNotes = 0;
  const cards = merged.cards.map(card => {
    let folderID = card.folderId;
    while (folderID && (!byID.has(folderID) || !card.trashId && byID.get(folderID).trashId)) folderID = byID.get(folderID)?.parentId ?? null;
    if (folderID !== card.folderId) { relocatedNotes++; return { ...card, folderId: folderID }; }
    return card;
  });
  return { ...merged, cards, folders, droppedFolders, relocatedNotes };
}

export function orderedFolders(folders, trashed = false) {
  const visible = folders.filter(folder => Boolean(folder.trashId) === trashed);
  const ids = new Set(visible.map(folder => folder.id));
  const ordered = [], seen = new Set();
  const visit = folder => {
    if (seen.has(folder.id)) return;
    seen.add(folder.id); ordered.push(folder);
    visible.filter(child => child.parentId === folder.id).forEach(visit);
  };
  visible.filter(folder => !ids.has(folder.parentId)).forEach(visit);
  visible.forEach(visit);
  return ordered;
}

export function folderPath(folders, id) {
  const names = [], seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    const folder = folders.find(item => item.id === id);
    if (!folder) break;
    names.unshift(folder.name); id = folder.parentId;
  }
  return names.join(' / ') || 'Unfiled';
}

function disambiguateFolderNames(folders, revived = new Set()) {
  const used = new Map();
  const ordered = folders.filter(folder => !folder.trashId).sort((a, b) => Number(revived.has(a.id)) - Number(revived.has(b.id)));
  for (const folder of ordered) {
    const parent = folder.parentId ?? null;
    if (!used.has(parent)) used.set(parent, new Set());
    const names = used.get(parent), original = folder.name;
    for (let suffix = 2; names.has(folder.name.toLocaleLowerCase()); suffix++) {
      const ending = ` (${suffix})`;
      folder.name = original.slice(0, 120 - ending.length) + ending;
    }
    names.add(folder.name.toLocaleLowerCase());
  }
}

function subtreeIDs(folders, id) {
  const ids = new Set([id]);
  for (let previous = -1; previous !== ids.size;) {
    previous = ids.size;
    folders.forEach(folder => { if (ids.has(folder.parentId)) ids.add(folder.id); });
  }
  return ids;
}

export function trashEntry(state, type, id, trashID = crypto.randomUUID()) {
  const next = structuredClone(state);
  if (type === 'note') {
    const card = next.cards.find(note => note.id === id);
    if (card && !card.trashId) card.trashId = trashID;
  } else if (type === 'folder' && next.folders.some(folder => folder.id === id && !folder.trashId)) {
    const ids = subtreeIDs(next.folders, id);
    next.folders.forEach(folder => { if (ids.has(folder.id) && !folder.trashId) folder.trashId = trashID; });
    next.cards.forEach(card => { if (ids.has(card.folderId) && !card.trashId) card.trashId = trashID; });
  }
  return next;
}

export function restoreEntry(state, type, id) {
  const next = structuredClone(state);
  const restoreParents = folderID => {
    const seen = new Set();
    while (folderID && !seen.has(folderID)) {
      seen.add(folderID);
      const folder = next.folders.find(item => item.id === folderID);
      if (!folder) break;
      folder.trashId = null; folderID = folder.parentId;
    }
  };
  if (type === 'note') {
    const card = next.cards.find(note => note.id === id);
    if (card?.trashId) { card.trashId = null; restoreParents(card.folderId); }
  } else if (type === 'folder') {
    const folder = next.folders.find(item => item.id === id);
    if (!folder?.trashId) return next;
    const batch = folder.trashId, ids = subtreeIDs(next.folders, id);
    next.folders.forEach(item => { if (ids.has(item.id) && item.trashId === batch) item.trashId = null; });
    next.cards.forEach(card => { if (ids.has(card.folderId) && card.trashId === batch) { card.trashId = null; restoreParents(card.folderId); } });
    restoreParents(id);
  }
  const revived = new Set(next.folders.filter(folder => !folder.trashId && state.folders.find(before => before.id === folder.id)?.trashId).map(folder => folder.id));
  disambiguateFolderNames(next.folders, revived);
  return next;
}

export function orderedNotes(cards, folders, archived = false, trashed = false) {
  const visible = cards.filter(card => Boolean(card.trashId) === trashed && (trashed || card.archived === archived));
  const ordered = orderedFolders(folders, trashed);
  const ids = new Set(ordered.map(folder => folder.id));
  return [...visible.filter(card => !ids.has(card.folderId)), ...ordered.flatMap(folder => visible.filter(card => card.folderId === folder.id))];
}

export function noteNavigationTarget(notes, activeID, command) {
  if (!notes.length) return null;
  const current = notes.findIndex(note => note.id === activeID);
  const direction = command === 'nextSession' ? 1 : command === 'previousSession' ? -1 : 0;
  const index = direction ? (current < 0 ? (direction > 0 ? 0 : notes.length - 1) : (current + direction + notes.length) % notes.length)
    : (/^[1-9]$/.test(command) ? Number(command) - 1 : -1);
  return notes[index]?.id ?? null;
}

export function searchNotes(notes, query) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return notes;
  const title = note => (note.title.trim() || 'Untitled note').toLocaleLowerCase();
  const words = needle.split(/\s+/);
  return notes.filter(note => words.every(word => title(note).includes(word)))
    .sort((a, b) => Number(title(b).startsWith(needle)) - Number(title(a).startsWith(needle)));
}
