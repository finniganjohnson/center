# Nested notes and explorer menus

Right-clicking notes and folders opens New Note, New Folder, Rename, and Delete actions. Creation uses the clicked folder (or a note's containing folder). Empty explorer space offers top-level creation. Delete moves notes or the entire folder subtree to recoverable Trash, as requested. Trash offers Restore; there is no permanent purge in this change.

Folders gain optional parent IDs. The explorer renders an indented tree, highlights the selected group, and retains separate disclosure controls. Note dragging, Quick Open paths, folder movement, and numbered/Control-Tab navigation follow the hierarchy. The existing toolbar creates folders inside the selected folder; root creation remains available from the explorer menu. Folder names must be unique among live siblings, while different parents may contain the same name.

Use the existing JSON store and revisioned atomic saves. Version 3 adds parent IDs and nullable trash-operation IDs; versions 1 and 2 remain readable. Validate missing parents, cycles, and live contents in trashed folders. Restore preserves IDs, contents, archive state, hierarchy, and items independently deleted before a containing folder was deleted. Concurrent edits retain both note versions; surviving live content is moved out of a concurrently trashed parent so it stays reachable.

Keep the change in the current working tree and preserve unrelated edits. No runtime dependencies, no permanent deletion, and no automatic commits. Verification uses isolated data, meaningful storage/model regressions, browser and native UI checks, a signed build, backup, and installation.
