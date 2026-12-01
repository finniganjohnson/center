# Nested Notes Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans task by task.

**Goal:** Add explorer context menus, nested folders, and recoverable deletion.
**Architecture:** Extend the existing store and model with parent IDs and trash-operation IDs, then use those helpers in the current DOM explorer and dialogs.
**Tech Stack:** Vanilla JavaScript, Node tests, AppKit/WKWebView.
**Spec:** `docs/superpowers/specs/2026-11-18-nested-notes.md`

## Constraints and review focus

- Preserve existing content, IDs, archive state, autosave, and unrelated working-tree changes.
- Retain 100 folders, 200 ordinary notes / 400 including recovery copies, and the existing 2 MB limit.
- Reject cycles/missing parents; old client writes must not strip nesting or trash metadata.
- Deleting/restoring subtrees must leave separately trashed items alone.
- Concurrent folder deletion and note edits/additions must keep every draft reachable and saveable.
- Context-menu keyboard focus/Escape and native right-click must coexist with global shortcuts and drag selection.

## Task 1: Storage and model

- [x] Add failing tests for nested persistence, invalid hierarchy, old-client metadata, traversal, subtree trash/restore, and concurrent deletion/edit recovery.
- [x] Add version-3 storage, `folderPath`, `orderedFolders`, `trashEntry`, and `restoreEntry`; extend ordering and conflict normalization.
- [x] Run `node --test notes.test.mjs` and inspect results.

## Task 2: Explorer and menus

- [x] Render nested folders, ancestry expansion, full folder paths, and Trash.
- [x] Add accessible context menus and rename dialog; create notes/subfolders in the chosen location.
- [x] Wire Delete/Restore to model helpers; keep Trash read-only and drag targets restricted to live folders.
- [x] Verify context creation, rename, nesting, delete/restore, dragging, keyboard isolation, and reload with isolated data.

## Task 3: Delivery

- [x] Run full suite and syntax/diff checks; get an independent final review and address material findings.
- [x] Build and verify native right-click with isolated data.
- [x] Back up notes, gracefully quit, install, reopen, and verify existing data.

Pre-flight: Task 2 consumes the helpers and optional parent/trash fields from Task 1. Task 3 verifies that same stored representation. No conflicting interfaces found. The existing dirty tree is retained; no automatic commits or branch changes.

Review: three important findings addressed in one fix pass. Independent folder fields now merge without undoing a remote deletion; retry was verified against the actual persisted remote state (RED→GREEN). Restored/concurrently created folders get unique live sibling names (RED→GREEN). Folder-dialog submission revalidates a destination deleted during an in-flight save (browser reproduction failed before and stayed saveable after the fix). The minor cancel-focus issue was also fixed and verified through the UI. No review findings remain deferred.

Delivery verification: full suite 76 passed, 1 optional native Spotify check skipped. Native right-click, keyboard menu actions, creation under three folder levels, and Reload persistence passed against isolated data. Browser drag into a subfolder and folder Trash/Restore passed. The signed build was installed after graceful quit; installed source matches the verified source. Existing user notes were backed up before installation. Preview with synthetic data: `work/nested-notes-context-menu.jpg`.
