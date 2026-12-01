# Notes Workspace Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace red-page cards with a folder explorer, one full-size note editor, and keyboard navigation between notes.

**Architecture:** Extend the existing local JSON store with folders and optional note membership. Keep the current autosave/conflict protocol and vanilla DOM editor, adding pure ordering/search/navigation helpers and a native Quick Open action.

**Tech Stack:** JavaScript modules, Node built-in tests, AppKit/WKWebView, local Font Awesome SVG assets.

**Spec:** `docs/superpowers/specs/2026-11-18-notes-workspace.md`

## Global constraints

- Preserve existing notes, checklist data, archive state, and unrelated working-tree changes.
- No new runtime dependency. Icons come from `~/fontawesome/`.
- Retain 200-note / 100-item / 20,000-character limits. Add 100 folders with names of at most 120 characters.
- New and existing notes use the same revisioned atomic save and failure/retry behavior.

## Review focus

- Old files and older clients must not silently erase folder assignments.
- Switching while an autosave or initial load is in flight must retain the visible draft.
- Empty lists, missing indexes, collapsed folders, and archived notes must keep navigation coherent.
- Quick Open and folder dialogs must retain focus and intercept Escape/Enter without triggering page navigation.
- Native shortcuts, page transitions, and the Spotify mini player must coexist with the full-height editor.

### Task 1: Persistent folders and workspace model

Files: `notes.mjs`, `public/notes-model.js`, `notes.test.mjs`.

- [x] Add failing tests for folder round trips, legacy data, invalid membership, older-client writes, and independent concurrent folder edits.
- [x] Add `folders: [{id, name}]` and optional `folderId` validation/persistence while retaining version-1 reads.
- [x] Add pure `mergeFolders`, `orderedNotes`, `searchNotes`, and `noteNavigationTarget` helpers and tests for ordering, matching, wrapping, and out-of-range indexes.
- [x] Run `node --test notes.test.mjs`.

### Task 2: Explorer, full editor, and Quick Open

Files: `public/index.html`, `public/style.css`, `public/notes.js`, `public/app.js`, local icons, `server.mjs`.

- [x] Replace the card grid with an explorer sidebar, editor toolbar, one selected note, and persistent status footer.
- [x] Add folder creation/rename, note movement, archive browsing, and empty states.
- [x] Preserve editor focus/caret and drafts across note switches. Render sidebar title changes without replacing the active editor.
- [x] Add title search in a keyboard-operated modal; route Command-P and note-switching shortcuts through shared handlers.
- [x] Verify actual UI behavior with isolated notes: editing, switching, search, folders, archive, reload, and dialog isolation.

### Task 3: Native integration and delivery

Files: `desktop/CallLight.swift`, `README.md`, `docs/desktop.md`.

- [x] Add the native Quick Open menu action, update shortcut help and documentation.
- [x] Run `npm test`, syntax/diff checks, and the desktop build.
- [x] Verify shortcuts in a native build using an isolated notes file; review the final changes.
- [x] Back up local note data, install the update after graceful quit, and reopen Center.

Review: completed independently. Corrected pointer caret restoration, active local-copy selection, capacity recovery, post-load modal guards, and archive counts. Notes model/storage regression checks passed after failing first; pointer and conflict UI checks passed. Full suite: 64 passed, 1 optional native Spotify check skipped. Existing working-tree changes were retained; no commits or branch changes were made.

Delivery: the signed desktop build was installed and reopened. Native Quick Open, Control-Tab / Control-Shift-Tab, Command-number, new note, checklist insertion, arrow navigation, and empty-row Backspace were exercised with isolated data. Existing notes opened successfully in the installed app. A timestamped copy of the real notes file was retained in the user's Center application-support directory before installation. Preview with sample data: `work/notes-workspace.jpg`.

Folder interaction follow-up: selected folders now fill the entire group, with separate selection and disclosure buttons. Notes move between folders using pointer capture, a floating title, destination highlighting, and edge scrolling. This keeps dragging within the sidebar across browser and native WebView input; drops outside a folder cancel. The existing folder selector shares the same move operation. Browser checks covered new-note placement, empty/collapsed destinations, Unfiled, cancellation, and persistence; native checks covered moves into collapsed folders and content after Reload. Final suite: 65 passed, 1 optional native Spotify check skipped. Rebuilt, signature-verified, installed, and reopened; existing notes were backed up and remained byte-for-byte unchanged. Sample preview: `work/notes-folder-selection.jpg`.
