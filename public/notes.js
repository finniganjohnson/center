import { canApplyLoadedBoard, mergeNoteWorkspace, orderedNotes, searchNotes, noteNavigationTarget, orderedFolders, folderPath, trashEntry, restoreEntry } from './notes-model.js';
import { createNotesMenu } from './notes-menu.js';

const page = document.querySelector('#notesPage');
const board = document.querySelector('#notesBoard');
const status = document.querySelector('#notesSaveStatus');
const retry = document.querySelector('#notesRetry');
const archiveToggle = document.querySelector('#notesArchive');
const trashToggle = document.querySelector('#notesTrash');
const contextMenu = createNotesMenu(document.querySelector('#notesContextMenu'));
const addButtons = [...page.querySelectorAll('[data-new-note]')];
const tree = document.querySelector('#notesTree');
const editorScroll = document.querySelector('#notesEditorScroll');
const editorTitle = document.querySelector('#notesEditorTitle');
const moveFolder = document.querySelector('#notesMoveFolder');
const archiveNote = document.querySelector('#notesArchiveNote');
const checklistButton = document.querySelector('#notesChecklist');
const newFolderButton = document.querySelector('#notesNewFolder');
const quickDialog = document.querySelector('#notesQuickOpen');
const quickInput = document.querySelector('#notesQuickQuery');
const quickList = document.querySelector('#notesQuickResults');
const folderDialog = document.querySelector('#notesFolderDialog');
const folderName = document.querySelector('#notesFolderName');
let cards = [], baseline = [], revision = 0, generation = 0, savedGeneration = 0;
let folders = [], baselineFolders = [], activeID = null, selectedFolderID = null;
let loaded = false, loading, saving, timer, archived = false, trashed = false, visible = false;
let conflictCopies = 0, droppedFolders = 0, relocatedNotes = 0;
let editingFolderID = null, creatingParentID = null, quickResults = [], quickIndex = 0;
let noteDrag = null, suppressNoteClick = false;
const collapsedFolders = new Set(), editorStates = new Map();
const copy = value => structuredClone(value);
const dirty = () => generation !== savedGeneration;

function setStatus(message, failed = false) {
  status.textContent = message;
  status.dataset.error = String(failed);
  retry.hidden = !failed;
}
function controls() {
  addButtons.forEach(button => { button.disabled = !loaded || cards.filter(card => !card.conflictOf).length >= 200; });
  archiveToggle.disabled = trashToggle.disabled = !loaded;
  archiveToggle.querySelector('span').textContent = archived ? 'Back to notes' : 'Archived';
  archiveToggle.querySelector('small').textContent = cards.filter(card => card.archived && !card.trashId).length;
  archiveToggle.setAttribute('aria-pressed', String(archived));
  trashToggle.querySelector('span').textContent = trashed ? 'Back to notes' : 'Trash';
  trashToggle.querySelector('small').textContent = cards.filter(card => card.trashId).length + folders.filter(folder => folder.trashId).length;
  trashToggle.setAttribute('aria-pressed', String(trashed));
  newFolderButton.disabled = !loaded || trashed || folders.length >= 100;
  document.querySelector('#notesFind').disabled = !loaded;
  const visibleCount = currentNotes().length;
  document.querySelector('#notesSidebarCount').textContent = `${visibleCount} ${visibleCount === 1 ? 'note' : 'notes'}`;
}
async function request(method, value) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('/api/notes', {
      method, headers: value ? { 'Content-Type': 'application/json' } : undefined,
      body: value ? JSON.stringify(value) : undefined, signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Could not save your notes.'), { status: response.status, state: result.state });
    return result;
  } finally { clearTimeout(timeout); }
}
function changed() {
  generation++;
  conflictCopies = 0;
  droppedFolders = 0; relocatedNotes = 0;
  setStatus('Unsaved edits');
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
async function load() {
  if (loading || dirty()) return loading;
  const loadingGeneration = generation;
  setStatus('Opening your board…');
  loading = (async () => {
    try {
      const state = await request('GET');
      // A stale GET must not undo an edit that has already finished autosaving.
      if (!canApplyLoadedBoard(loadingGeneration, generation, state.revision, revision)) return;
      cards = copy(state.cards); baseline = copy(state.cards); revision = state.revision;
      folders = copy(state.folders ?? []); baselineFolders = copy(folders);
      loaded = true;
      render(true);
      setStatus('Saved on this Mac');
    } catch {
      setStatus('Could not open your saved board. Try again.', true);
    } finally { loading = undefined; controls(); }
  })();
  return loading;
}
function flush() {
  clearTimeout(timer);
  if (saving) return saving;
  if (!loaded || !dirty()) return Promise.resolve(!dirty());
  saving = (async () => {
    let conflicts = 0;
    while (dirty()) {
      const savingGeneration = generation;
      const snapshot = copy(cards);
      const folderSnapshot = copy(folders);
      setStatus('Saving…');
      try {
        const state = await request('PUT', { revision, cards: snapshot, folders: folderSnapshot });
        revision = state.revision;
        baseline = copy(state.cards);
        baselineFolders = copy(state.folders ?? []);
        savedGeneration = savingGeneration;
      } catch (error) {
        if (error.status === 409 && error.state && conflicts++ < 3) {
          const merged = mergeNoteWorkspace({ cards: baseline, folders: baselineFolders }, { cards, folders }, { cards: error.state.cards, folders: error.state.folders ?? [] });
          rememberEditor();
          const localID = merged.localCopies?.[activeID];
          if (localID) { editorStates.set(localID, editorStates.get(activeID) || {}); activeID = localID; }
          cards = merged.cards;
          folders = merged.folders;
          droppedFolders += merged.droppedFolders; relocatedNotes += merged.relocatedNotes;
          conflictCopies += merged.copies;
          baseline = copy(error.state.cards);
          baselineFolders = copy(error.state.folders ?? []);
          revision = error.state.revision;
          generation++;
          render(true);
          continue;
        }
        setStatus(error.status === 400 || error.status === 413 ? `${error.message} Your edits are still here.` : 'Could not save. Your edits are still here; try again before closing Center.', true);
        return false;
      }
    }
    const copyMessage = conflictCopies ? ` Kept ${conflictCopies} local ${conflictCopies === 1 ? 'copy' : 'copies'} from a simultaneous edit.` : '';
    const folderMessage = droppedFolders ? ' Another window filled the folder limit; notes from extra folders are in Unfiled.' : relocatedNotes ? ' Kept live notes outside a folder changed in another window.' : '';
    setStatus(copyMessage || folderMessage ? `Saved.${copyMessage}${folderMessage}` : 'Saved on this Mac');
    return true;
  })().finally(() => { saving = undefined; });
  return saving;
}

const noteTitle = card => card.title.trim() || 'Untitled note';
const currentNotes = () => orderedNotes(cards, folders, archived, trashed);
const currentNote = () => cards.find(card => card.id === activeID);
const folderTitle = id => folderPath(folders, id);
const liveFolders = () => orderedFolders(folders);
function expandAncestors(id) {
  const seen = new Set();
  while (id && !seen.has(id)) { seen.add(id); collapsedFolders.delete(id); id = folders.find(folder => folder.id === id)?.parentId; }
  collapsedFolders.delete(null);
}
const icon = name => { const image = document.createElement('img'); image.src = `/icons/${name}.svg`; image.alt = ''; image.draggable = false; return image; };
const span = (text, className = '') => { const element = document.createElement('span'); element.textContent = text; element.className = className; return element; };

function rememberEditor() {
  if (!activeID) return false;
  const active = document.activeElement;
  const previous = editorStates.get(activeID) || {};
  const inside = board.contains(active) && active.dataset.field;
  editorStates.set(activeID, { ...previous, scroll: editorScroll.scrollTop, ...(inside ? {
    field: active.dataset.field, item: active.dataset.item, start: active.selectionStart, end: active.selectionEnd,
  } : {}) });
  return Boolean(inside);
}
board.addEventListener('focusout', event => {
  const input = event.target;
  const id = input.closest('[data-note-id]')?.dataset.noteId;
  if (!id || !input.dataset.field) return;
  editorStates.set(id, { field: input.dataset.field, item: input.dataset.item, start: input.selectionStart, end: input.selectionEnd, scroll: editorScroll.scrollTop });
});
function focusEditor(field) {
  const state = editorStates.get(activeID) || {};
  const inputs = [...board.querySelectorAll('[data-field]')];
  const target = inputs.find(input => input.dataset.field === (field || state.field || 'body')
    && (!state.item || field || input.dataset.item === state.item)) || board.querySelector('.note-body');
  target?.focus({ preventScroll: true });
  if (target && !field && Number.isInteger(state.start)) target.setSelectionRange(state.start, state.end);
  editorScroll.scrollTop = state.scroll || 0;
}
function openNote(id, field) {
  if (!currentNotes().some(card => card.id === id)) return;
  rememberEditor();
  activeID = id;
  selectedFolderID = currentNote().folderId ?? null;
  expandAncestors(selectedFolderID);
  render();
  focusEditor(field);
  tree.querySelector(`[data-note-link="${id}"]`)?.scrollIntoView({ block: 'nearest' });
}
function updateTitle(card) {
  tree.querySelector(`[data-note-link="${card.id}"] .notes-note-label`)?.replaceChildren(document.createTextNode(noteTitle(card)));
  editorTitle.textContent = `${folderTitle(card.folderId)} / ${noteTitle(card)}`;
}
function moveNoteToFolder(id, folderID) {
  const card = cards.find(note => note.id === id);
  if (!card || card.trashId || (folderID !== null && !folders.some(folder => folder.id === folderID && !folder.trashId))) return false;
  if ((card.folderId ?? null) === folderID) return false;
  card.folderId = folderID;
  selectedFolderID = folderID;
  expandAncestors(folderID);
  changed(); renderSidebar();
  if (id === activeID) { moveFolder.value = folderID || ''; updateTitle(card); }
  return true;
}
function clearNoteDrag() {
  const drag = noteDrag;
  noteDrag = null;
  if (drag?.active) suppressNoteClick = true;
  cancelAnimationFrame(drag?.frame);
  drag?.preview?.remove();
  if (drag && tree.hasPointerCapture(drag.pointerID)) tree.releasePointerCapture(drag.pointerID);
  tree.classList.remove('is-dragging-note');
  tree.querySelectorAll('.is-dragging, .is-drop-target').forEach(element => element.classList.remove('is-dragging', 'is-drop-target'));
}
function noteDropTarget(x, y) {
  const group = document.elementFromPoint(x, y)?.closest('.notes-folder');
  const card = cards.find(note => note.id === noteDrag?.id && note.archived === archived && !note.trashId);
  return card && group && tree.contains(group) && (card.folderId ?? '') !== group.dataset.folder ? group : null;
}
function trackNoteDrag() {
  if (!noteDrag?.active) return;
  const { x, y } = noteDrag;
  const bounds = tree.getBoundingClientRect();
  if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
    const edge = 28;
    if (y < bounds.top + edge) tree.scrollTop -= (bounds.top + edge - y) / 3;
    else if (y > bounds.bottom - edge) tree.scrollTop += (y - bounds.bottom + edge) / 3;
  }
  const target = noteDropTarget(x, y);
  tree.querySelectorAll('.notes-folder').forEach(group => group.classList.toggle('is-drop-target', group === target));
  noteDrag.preview.style.left = `${x + 14}px`;
  noteDrag.preview.style.top = `${y + 12}px`;
  noteDrag.frame = requestAnimationFrame(trackNoteDrag);
}
tree.addEventListener('pointerdown', event => {
  clearNoteDrag(); suppressNoteClick = false;
  const button = event.target.closest('[data-note-link]');
  if (!button || trashed || document.querySelector('dialog[open]') || !event.isPrimary || event.button !== 0 || document.body.inert) return;
  noteDrag = { id: button.dataset.noteLink, pointerID: event.pointerId, startX: event.clientX, startY: event.clientY, active: false };
});
window.addEventListener('pointermove', event => {
  if (!noteDrag || event.pointerId !== noteDrag.pointerID) return;
  if (!visible || document.body.inert) { clearNoteDrag(); return; }
  noteDrag.x = event.clientX; noteDrag.y = event.clientY;
  if (!noteDrag.active) {
    if (Math.hypot(noteDrag.x - noteDrag.startX, noteDrag.y - noteDrag.startY) < 5) return;
    const card = cards.find(note => note.id === noteDrag.id);
    if (!card) { clearNoteDrag(); return; }
    noteDrag.active = true;
    tree.setPointerCapture(noteDrag.pointerID);
    tree.classList.add('is-dragging-note');
    tree.querySelector(`[data-note-link="${card.id}"]`)?.classList.add('is-dragging');
    const preview = span(noteTitle(card), 'notes-drag-preview');
    preview.setAttribute('aria-hidden', 'true'); document.body.append(preview);
    noteDrag.preview = preview;
    trackNoteDrag();
  }
  event.preventDefault();
});
window.addEventListener('pointerup', event => {
  if (!noteDrag || event.pointerId !== noteDrag.pointerID) return;
  const { id, active } = noteDrag;
  const target = active && visible && !document.body.inert ? noteDropTarget(event.clientX, event.clientY) : null;
  const folderID = target?.dataset.folder || null;
  clearNoteDrag();
  if (!active) return;
  event.preventDefault();
  if (target && moveNoteToFolder(id, folderID)) {
    const moved = tree.querySelector(`[data-note-link="${id}"]`);
    moved?.focus({ preventScroll: true }); moved?.scrollIntoView({ block: 'nearest' });
  }
});
tree.addEventListener('click', event => {
  if (suppressNoteClick && event.detail > 0) { event.preventDefault(); event.stopImmediatePropagation(); }
  suppressNoteClick = false;
}, true);
window.addEventListener('pointercancel', clearNoteDrag);
tree.addEventListener('lostpointercapture', clearNoteDrag);
window.addEventListener('blur', clearNoteDrag);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && noteDrag?.active) {
    event.preventDefault(); event.stopImmediatePropagation(); clearNoteDrag();
  }
}, true);
function renderSidebar() {
  clearNoteDrag();
  const scroll = tree.scrollTop;
  tree.replaceChildren();
  const notes = currentNotes();
  document.querySelector('#notesExplorerLabel').textContent = trashed ? 'TRASH' : archived ? 'ARCHIVE' : 'EXPLORER';
  const visibleFolders = orderedFolders(folders, trashed);
  const folderIDs = new Set(visibleFolders.map(folder => folder.id));
  const appendFolder = (folder, parent) => {
    const groupNotes = notes.filter(card => folder.id === null ? !folderIDs.has(card.folderId) : card.folderId === folder.id);
    const children = folder.id === null ? [] : visibleFolders.filter(child => child.parentId === folder.id);
    const group = document.createElement('section'); group.className = 'notes-folder';
    group.classList.toggle('is-selected', selectedFolderID === folder.id);
    group.dataset.folder = folder.id || '';
    const heading = document.createElement('div'); heading.className = 'notes-folder-heading';
    const toggle = document.createElement('button'); toggle.className = 'notes-folder-toggle'; toggle.type = 'button';
    const isClosed = collapsedFolders.has(folder.id);
    const disclosure = document.createElement('button'); disclosure.className = 'notes-folder-disclosure notes-icon-button'; disclosure.type = 'button';
    disclosure.setAttribute('aria-label', `${isClosed ? 'Expand' : 'Collapse'} folder ${folder.name}`);
    disclosure.setAttribute('aria-expanded', String(!isClosed));
    disclosure.append(icon('chevron-right'));
    disclosure.addEventListener('click', () => {
      if (isClosed) collapsedFolders.delete(folder.id); else collapsedFolders.add(folder.id);
      renderSidebar();
      [...tree.querySelectorAll('.notes-folder')].find(element => element.dataset.folder === (folder.id || ''))?.querySelector('.notes-folder-disclosure').focus();
    });
    toggle.setAttribute('aria-pressed', String(selectedFolderID === folder.id));
    toggle.title = trashed ? folder.name : `New notes will go in ${folderTitle(folder.id)}`;
    toggle.append(icon('folder'), span(folder.name), span(String(groupNotes.length), 'notes-folder-count'));
    toggle.addEventListener('click', () => {
      selectedFolderID = folder.id;
      collapsedFolders.delete(folder.id);
      renderSidebar();
      [...tree.querySelectorAll('.notes-folder-toggle')].find(button => button.dataset.folder === (folder.id || ''))?.focus();
    });
    toggle.dataset.folder = folder.id || '';
    heading.append(disclosure, toggle);
    if (folder.id && !trashed) {
      const rename = document.createElement('button'); rename.className = 'notes-folder-rename notes-icon-button'; rename.type = 'button';
      rename.setAttribute('aria-label', `Rename folder ${folder.name}`); rename.title = 'Rename folder'; rename.append(icon('pen'));
      rename.addEventListener('click', () => showFolderDialog(folder)); heading.append(rename);
    }
    group.append(heading);
    const contents = document.createElement('div'); contents.className = 'notes-folder-contents'; contents.hidden = isClosed;
    for (const card of groupNotes) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'notes-note-link'; button.dataset.noteLink = card.id;
      button.setAttribute('aria-current', String(card.id === activeID)); button.title = noteTitle(card);
      const index = notes.findIndex(note => note.id === card.id) + 1;
      button.append(icon(card.items.length ? 'list-check' : 'file-lines'), span(noteTitle(card), 'notes-note-label'));
      if (index <= 9) { button.append(span(`⌘${index}`, 'notes-note-index')); button.setAttribute('aria-keyshortcuts', `Meta+${index}`); }
      button.addEventListener('click', () => openNote(card.id)); contents.append(button);
    }
    if (folder.id !== null) children.forEach(child => appendFolder(child, contents));
    if (!groupNotes.length && !children.length) contents.append(span('No notes', 'notes-folder-empty'));
    group.append(contents); parent.append(group);
  };
  appendFolder({ id: null, name: trashed ? 'Other deleted notes' : 'Unfiled' }, tree);
  visibleFolders.filter(folder => !folderIDs.has(folder.parentId)).forEach(folder => appendFolder(folder, tree));
  tree.scrollTop = scroll;
}
function render(keepFocus = false) {
  const restoreFocus = keepFocus && rememberEditor();
  const notes = currentNotes();
  if (!notes.some(card => card.id === activeID)) {
    activeID = notes[0]?.id ?? null;
    if (activeID) selectedFolderID = currentNote().folderId ?? null;
  }
  if (selectedFolderID !== null && !folders.some(folder => folder.id === selectedFolderID && Boolean(folder.trashId) === trashed)) selectedFolderID = null;
  const card = currentNote();
  if (card) expandAncestors(card.folderId);
  renderSidebar();
  board.replaceChildren();
  moveFolder.replaceChildren();
  for (const folder of [{ id: '', name: 'Unfiled' }, ...liveFolders()]) {
    const option = document.createElement('option'); option.value = folder.id; option.textContent = folderTitle(folder.id); moveFolder.append(option);
  }
  moveFolder.disabled = checklistButton.disabled = !card || trashed;
  archiveNote.disabled = !card;
  moveFolder.value = card?.folderId || '';
  archiveNote.setAttribute('aria-label', trashed || archived ? 'Restore note' : 'Archive note'); archiveNote.title = trashed || archived ? 'Restore note' : 'Archive note';
  if (!card) {
    editorTitle.textContent = trashed ? 'Trash' : archived ? 'Archived notes' : 'Notes';
    const empty = document.createElement('div'); empty.className = 'notes-empty';
    const heading = document.createElement('h2'); heading.textContent = loaded ? (trashed ? 'Trash' : archived ? 'Nothing archived.' : 'A little room to think.') : 'Opening your notes…';
    const text = document.createElement('p'); text.textContent = trashed ? 'Right-click a deleted note or folder to restore it.' : archived ? 'Archived notes will appear here.' : 'Create a note with ⌘N, or find one with ⌘P.';
    empty.append(icon('file-lines'), heading, text);
    if (loaded && !archived && !trashed) { const create = document.createElement('button'); create.className = 'quiet'; create.textContent = 'New note'; create.addEventListener('click', createNote); empty.append(create); }
    board.append(empty); controls(); return;
  }
  const article = document.createElement('article'); article.className = 'note-editor'; article.dataset.noteId = card.id;
  const title = document.createElement('input'); title.className = 'note-title'; title.type = 'text'; title.maxLength = 200;
  title.readOnly = trashed;
  title.placeholder = 'Untitled note'; title.value = card.title; title.setAttribute('aria-label', 'Note title'); title.dataset.field = 'title';
  title.addEventListener('input', () => { card.title = title.value; changed(); updateTitle(card); });
  const body = document.createElement('textarea'); body.className = 'note-body'; body.maxLength = 20000;
  body.readOnly = trashed;
  body.placeholder = 'Start writing…'; body.value = card.body; body.dataset.field = 'body'; body.setAttribute('aria-label', 'Note text');
  title.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault(); event.stopPropagation();
    body.focus();
  });
  const resizeBody = () => { body.style.height = '0px'; body.style.height = `${body.scrollHeight}px`; };
  body.addEventListener('input', () => { card.body = body.value; changed(); resizeBody(); });
  article.append(title, body);
  const list = document.createElement('div'); list.className = 'note-checklist';
  const add = document.createElement('button'); add.type = 'button'; add.className = 'note-add-item'; add.textContent = '+ Add item';
  const updateChecklist = () => {
    const hasItems = card.items.length > 0;
    list.hidden = add.hidden = !hasItems;
    article.classList.toggle('note-has-checklist', hasItems);
    add.disabled = checklistButton.disabled = trashed || card.items.length >= 100;
    resizeBody();
  };
  const addItem = () => {
    if (trashed || card.items.length >= 100) return;
    const item = { id: crypto.randomUUID(), text: '', done: false };
    card.items.push(item); appendItem(item); changed(); updateChecklist(); renderSidebar();
    list.lastElementChild.querySelector('input[type="text"]').focus();
  };
  const appendItem = item => {
    const row = document.createElement('div'); row.className = 'note-check-row'; row.dataset.done = String(item.done);
    const check = document.createElement('input'); check.type = 'checkbox'; check.checked = item.done; check.disabled = trashed;
    check.setAttribute('aria-label', item.text ? `Complete ${item.text}` : 'Complete item');
    check.addEventListener('change', () => { item.done = check.checked; row.dataset.done = String(item.done); changed(); });
    const text = document.createElement('input'); text.type = 'text'; text.readOnly = trashed; text.value = item.text; text.maxLength = 1000;
    text.placeholder = 'Something to do…'; text.setAttribute('aria-label', 'Checklist item'); text.dataset.field = 'item'; text.dataset.item = item.id;
    text.addEventListener('input', () => { item.text = text.value; check.setAttribute('aria-label', item.text ? `Complete ${item.text}` : 'Complete item'); changed(); });
    text.addEventListener('keydown', event => {
      if (trashed || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault(); event.stopPropagation();
        const adjacent = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
        const target = adjacent?.querySelector('input[type="text"]');
        if (target) { const position = Math.min(text.selectionStart, target.value.length); target.focus(); target.setSelectionRange(position, position); }
      }
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); addItem(); }
      if (event.key === 'Backspace' && text.value === '') {
        event.preventDefault(); event.stopPropagation();
        const adjacent = row.previousElementSibling || row.nextElementSibling;
        card.items.splice(card.items.indexOf(item), 1); row.remove(); updateChecklist(); changed(); renderSidebar();
        const target = adjacent?.querySelector('input[type="text"]') || body;
        target.focus(); target.setSelectionRange(target.value.length, target.value.length);
      }
    });
    row.append(check, text); list.append(row);
  };
  card.items.forEach(appendItem);
  add.addEventListener('click', addItem);
  checklistButton.onclick = addItem;
  article.append(list, add); board.append(article);
  updateChecklist(); updateTitle(card); controls();
  if (restoreFocus) focusEditor();
}

async function createNote() {
  if (document.body.inert || document.querySelector('dialog[open]')) return;
  if (!loaded) await load();
  if (!loaded || !visible || document.body.inert || document.querySelector('dialog[open]') || cards.filter(card => !card.conflictOf).length >= 200) return;
  rememberEditor();
  const card = { id: crypto.randomUUID(), kind: 'note', title: '', body: '', items: [], archived: false,
    folderId: folders.some(folder => folder.id === selectedFolderID && !folder.trashId) ? selectedFolderID : null };
  cards.unshift(card); archived = false; trashed = false; activeID = card.id; selectedFolderID = card.folderId;
  expandAncestors(card.folderId); changed(); render(); focusEditor('title');
}
function showFolderDialog(folder, parentID = selectedFolderID) {
  if (!loaded || document.body.inert || document.querySelector('dialog[open]')) return;
  editingFolderID = folder?.id ?? null;
  creatingParentID = folder ? folder.parentId ?? null : (folders.some(item => item.id === parentID && !item.trashId) ? parentID : null);
  document.querySelector('#notesFolderLocation').textContent = creatingParentID ? `Inside ${folderTitle(creatingParentID)}` : 'Top level';
  document.querySelector('#notesFolderDialogTitle').textContent = folder ? 'Rename folder' : 'New folder';
  document.querySelector('#notesFolderSubmit').textContent = folder ? 'Save name' : 'Create folder';
  document.querySelector('#notesFolderError').textContent = '';
  folderName.value = folder?.name || ''; folderDialog.showModal(); folderName.focus(); folderName.select();
}
newFolderButton.addEventListener('click', () => showFolderDialog());
document.querySelector('#notesFolderCancel').addEventListener('click', () => folderDialog.close());
document.querySelector('#notesFolderForm').addEventListener('submit', event => {
  event.preventDefault();
  const editing = editingFolderID && folders.find(folder => folder.id === editingFolderID);
  if (editingFolderID && (!editing || editing.trashId)) {
    document.querySelector('#notesFolderError').textContent = 'This folder was deleted in another window. Cancel and choose another folder.'; return;
  }
  if (editing) creatingParentID = editing.parentId ?? null;
  if (creatingParentID !== null && !folders.some(folder => folder.id === creatingParentID && !folder.trashId)) {
    document.querySelector('#notesFolderError').textContent = 'The destination folder was deleted in another window. Cancel and choose another folder.'; return;
  }
  const name = folderName.value.trim();
  if (!name || folders.some(folder => folder.id !== editingFolderID && !folder.trashId && (folder.parentId ?? null) === creatingParentID && folder.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    document.querySelector('#notesFolderError').textContent = name ? 'A folder with this name already exists here.' : 'Enter a folder name.'; return;
  }
  if (editing) editing.name = name;
  else {
    if (folders.length >= 100) return;
    const folder = { id: crypto.randomUUID(), name, parentId: creatingParentID }; folders.push(folder); selectedFolderID = folder.id;
  }
  expandAncestors(selectedFolderID); changed(); folderDialog.close(); render(true);
});
moveFolder.addEventListener('change', () => {
  moveNoteToFolder(activeID, moveFolder.value || null);
});
archiveNote.addEventListener('click', () => {
  if (trashed) { restoreItem('note', activeID); return; }
  const card = currentNote(); if (!card) return;
  const index = currentNotes().findIndex(note => note.id === card.id);
  rememberEditor(); card.archived = !card.archived;
  const notes = currentNotes(); activeID = notes[Math.min(index, notes.length - 1)]?.id ?? null;
  changed(); render(); if (activeID) focusEditor();
});
archiveToggle.addEventListener('click', () => { rememberEditor(); archived = !archived; trashed = false; activeID = null; render(); });
trashToggle.addEventListener('click', () => { rememberEditor(); trashed = !trashed; archived = false; activeID = null; render(); });

function trashItem(type, id) {
  rememberEditor();
  const next = trashEntry({ cards, folders }, type, id);
  cards = next.cards; folders = next.folders;
  changed(); render();
  if (activeID) focusEditor();
}
function restoreItem(type, id) {
  rememberEditor();
  const next = restoreEntry({ cards, folders }, type, id);
  cards = next.cards; folders = next.folders; trashed = false;
  if (type === 'note') {
    const card = cards.find(note => note.id === id);
    archived = Boolean(card?.archived); activeID = id; selectedFolderID = card?.folderId ?? null;
  } else { archived = false; activeID = null; selectedFolderID = id; }
  expandAncestors(selectedFolderID); changed(); render();
  if (type === 'folder') { selectedFolderID = id; renderSidebar(); }
  else focusEditor();
}
function createInside(folderID) {
  selectedFolderID = folderID; trashed = false; archived = false;
  createNote();
}
function showExplorerMenu(event, keyboard = false) {
  if (!loaded || document.body.inert || document.querySelector('dialog[open]')) return;
  event.preventDefault(); event.stopPropagation(); clearNoteDrag();
  const noteLink = event.target.closest('[data-note-link]');
  const group = event.target.closest('.notes-folder');
  const card = noteLink && cards.find(note => note.id === noteLink.dataset.noteLink);
  const folder = !card && folders.find(item => item.id === group?.dataset.folder);
  const type = card ? 'note' : 'folder';
  const id = card?.id ?? folder?.id ?? null;
  const folderID = card ? card.folderId ?? null : folder?.id ?? null;
  const bounds = (noteLink || group || tree).getBoundingClientRect();
  selectedFolderID = folderID;
  renderSidebar();
  const returnFocus = card ? tree.querySelector(`[data-note-link="${id}"]`)
    : [...tree.querySelectorAll('.notes-folder-toggle')].find(button => button.dataset.folder === (id || ''));
  const items = trashed ? (id ? [{ label: 'Restore', action: () => restoreItem(type, id) }] : []) : [
    { label: 'New Note', disabled: cards.filter(note => !note.conflictOf).length >= 200, action: () => createInside(folderID) },
    { label: 'New Folder', disabled: folders.length >= 100, action: () => showFolderDialog(undefined, folderID) },
    ...(id ? [
      { label: 'Rename', action: () => {
        if (card) { openNote(id, 'title'); board.querySelector('.note-title')?.select(); }
        else showFolderDialog(folders.find(item => item.id === id));
      } },
      { label: 'Delete', danger: true, action: () => trashItem(type, id) },
    ] : []),
  ];
  if (!items.length) return;
  contextMenu.show({ x: keyboard ? bounds.left + 20 : event.clientX, y: keyboard ? bounds.top + 24 : event.clientY,
    title: card ? noteTitle(card) : folder ? folder.name : 'Notes', items, returnFocus });
}
tree.addEventListener('contextmenu', event => showExplorerMenu(event));
tree.addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') showExplorerMenu(event, true);
});

function renderQuickResults() {
  quickResults = searchNotes(currentNotes(), quickInput.value);
  quickIndex = Math.max(0, Math.min(quickIndex, quickResults.length - 1));
  quickList.replaceChildren();
  quickResults.forEach((card, index) => {
    const option = document.createElement('button'); option.type = 'button'; option.tabIndex = -1;
    option.id = `quick-note-${card.id}`; option.className = 'notes-quick-result'; option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(index === quickIndex));
    option.append(icon(card.items.length ? 'list-check' : 'file-lines'), span(noteTitle(card), 'notes-quick-title'), span(folderTitle(card.folderId), 'notes-quick-folder'));
    option.addEventListener('click', () => { quickDialog.close(); openNote(card.id); }); quickList.append(option);
  });
  const selected = quickList.children[quickIndex];
  if (selected) { quickInput.setAttribute('aria-activedescendant', selected.id); selected.scrollIntoView({ block: 'nearest' }); }
  else { quickInput.removeAttribute('aria-activedescendant'); quickList.append(span('No matching notes.', 'notes-quick-empty')); }
}
async function quickOpen() {
  if (quickDialog.open) { quickDialog.close(); return; }
  if (document.body.inert || document.querySelector('dialog[open]')) return;
  if (!loaded) await load();
  if (!loaded || !visible || document.body.inert || document.querySelector('dialog[open]')) return;
  quickInput.value = ''; quickIndex = 0; quickDialog.showModal(); renderQuickResults(); quickInput.focus();
}
quickInput.addEventListener('input', () => { quickIndex = 0; renderQuickResults(); });
quickInput.addEventListener('keydown', event => {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault(); event.stopPropagation();
    if (quickResults.length) quickIndex = (quickIndex + (event.key === 'ArrowDown' ? 1 : -1) + quickResults.length) % quickResults.length;
    renderQuickResults();
  } else if (event.key === 'Enter') {
    event.preventDefault(); event.stopPropagation();
    const card = quickResults[quickIndex]; if (card) { quickDialog.close(); openNote(card.id); }
  } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); quickDialog.close(); }
});
document.querySelector('#notesFind').addEventListener('click', quickOpen);
addButtons.forEach(button => button.addEventListener('click', createNote));
window.centerNotesCreate = createNote;
window.centerNotesQuickOpen = quickOpen;
window.centerNotesStartChecklist = () => {
  if (!loaded || !visible || trashed || document.body.inert || page.closest('[inert]') || document.querySelector('dialog[open]')) return;
  checklistButton.click();
};
window.centerNotesNavigate = command => {
  if (!loaded || !visible || document.body.inert || page.closest('[inert]') || document.querySelector('dialog[open]')) return;
  const id = noteNavigationTarget(currentNotes(), activeID, command);
  if (id) openNote(id);
};
retry.addEventListener('click', () => dirty() ? flush() : load());
window.centerNotesHasUnsavedChanges = dirty;
window.centerNotesFlush = flush;
let focusBeforeLeaving;
window.centerNotesPrepareToLeave = async () => {
  focusBeforeLeaving = document.activeElement;
  document.body.inert = true;
  return dirty() ? flush() : true;
};
window.centerNotesResumeEditing = () => {
  document.body.inert = false;
  if (focusBeforeLeaving?.isConnected) focusBeforeLeaving.focus({ preventScroll: true });
};
window.centerNotesSetVisible = show => {
  if (show === visible) return;
  visible = show;
  if (show) { if (dirty()) flush(); else load(); }
  else { rememberEditor(); if (dirty()) flush(); }
};
window.addEventListener('beforeunload', event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty()) flush(); });
window.addEventListener('resize', () => {
  const body = board.querySelector('.note-body');
  if (body) { body.style.height = '0px'; body.style.height = `${body.scrollHeight}px`; }
});
controls();
window.centerNotesSetVisible(document.body.dataset.view === 'color' && document.body.dataset.page === 'red');
