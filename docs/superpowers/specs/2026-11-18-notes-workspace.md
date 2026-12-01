# Notes workspace

The red page becomes a notes workspace: a compact folder and note explorer on the left and one active note filling the remaining area. It keeps Center's existing light/dark palette and local autosave. This replaces the bulletin-board layout and corrects the previous interpretation of note-switching shortcuts as checklist-row shortcuts.

Use a single level of named folders for the first version. Users can create and rename folders and move notes with an editor folder selector. Existing notes start in Unfiled; existing checklists and archived notes retain their contents. No dependency or rich-text editor migration is needed: a note still contains its title, text, and optional checklist.

Command-P opens a searchable note picker by title; arrows select a result, Enter opens it, and Escape closes it. Control-Tab / Control-Shift-Tab cycle notes with wrapping; Command-1–9 opens the corresponding note in explorer order, including while editing. Up/Down remain checklist-row navigation. Command-N and Shift-Command-L retain their existing behavior. Native menus and web keyboard handling share these actions.

Folders and note membership persist with the same revision-checked atomic save as note content. Old version-1 files remain readable. Concurrent changes retain note conflict copies and independent folders. Folder labels can use the local rename on a simultaneous rename; note contents are never deleted by folder changes. Creation remains limited to 200 ordinary notes; recovery copies have reserved capacity up to 400 total notes under the same 2 MB limit. Other limits are 100 checklist items per note, and 20,000 body characters; folders are limited to 100 with 120-character names.

The editor must not lose unsaved text, checklist state, or caret position when switching notes. Empty collections, no search matches, archived notes, pending loads, and save failures need usable UI. The Spotify mini player and other pages continue working.

Review decisions: reserve recovery capacity so a simultaneous edit at the creation limit can still save both drafts. When concurrent folder additions exceed 100, retain persisted folder identities and move notes from overflow folders into Unfiled with a visible explanation. Capture selection on editor focusout, and keep the active editor on the local conflict-copy ID. Recheck modal eligibility after initial loading.

Folder interaction follow-up: selecting a folder lightly fills the entire group, including its notes, to show the next new-note destination. The folder name selects and expands; a separate chevron controls collapse. Notes can be dragged onto any folder group, including empty folders, collapsed headers, and Unfiled. The drop destination highlights immediately, becomes selected, and expands after a successful move. Moving uses the existing folder-membership mutation and autosave; the open editor and its draft remain intact. External drags and same-folder drops do not move notes.
