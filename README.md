# Center — local proof of concept

A large screen of lights for Codex and Claude Code sessions, available as a macOS app or a local browser dashboard. Click a desktop session's light to open that exact chat in its desktop app. Active sessions are shown first; use Include inactive to reveal idle sessions and paused background jobs.

The project lives at `/Users/finn/projects/center`. Center is the new name for the original Call Light prototype; the internal app identity remains stable.

The [Center theme brief](docs/center-theme-brief.md) defines the visual direction: warm charcoal and ivory surfaces, clear status colors, quiet motion, and a large blue dot with two thick concentric bands on a pure-white tile. Center's brand blue is **`#0725eb`**, saved in `assets/brand/center.json` and exposed to the web UI as `--brand`. Session titles lead the screen. The proposed persistent return point is a future feature.

## Desktop app

Open **Center** from Spotlight or `/Users/finn/Applications/Center.app`. It has its own window, Dock icon, and native full screen. No terminal or browser is needed. Opening the app starts its local backend; quitting or closing the window stops it. It does not start at login.

The compact toolbar beside the window controls contains Big screen and a light/dark toggle. Appearance changes apply to both the dashboard and native chrome and survive reloads and restarts. Center opens on its blue dot and two rings. The rings gently ripple once per app launch (or browser tab), then settle. Clicking the dot zooms the existing dot and both rings together until the center fills the window, fading the whole mark away as your agents fade in. Returning Home shrinks the mark back into place over 550 ms, starting the motion and background fade immediately as the page fades out. Reduced-motion preferences skip these animations. The session feed stays connected across both views, and `#agents` opens the session board directly.

The installed app bundles the dashboard and Node. Codex monitoring needs the running Codex/ChatGPT desktop app; Claude monitoring needs the installed Claude CLI at `~/.local/bin/claude`.

Home also has four corner dots for new pages. Press **⌘1** for the blue center, **⌘2** for red (top left), **⌘3** for orange (top right), **⌘4** for yellow (bottom left), or **⌘5** for green (bottom right). The selected dot's two rings expand from beneath it; deselecting collapses them back under the dot. Press **Enter** to zoom into the selected page and **Escape** to return home with that dot still selected. Blue opens your agents; red opens Notes, orange opens Job search, green opens Spotify, and yellow opens a placeholder. The corner dots are clickable, and URL fragments preserve the selection or open page across Back and reload (`#red` selects red; `#page/red` opens it). Clicking the blue center still opens your agents.

Press **⌘ /** to toggle the keyboard shortcut menu. **Escape** closes an open menu first; a second press returns home. Close also dismisses the menu. The browser also has a Shortcuts button. Bare numbers and Q do not navigate. Navigation shortcuts ignore typing fields except for note navigation on the red page, stay inactive while the menu is open, and preserve normal Enter behavior on other controls. In the Mac app, **⌘Q** keeps its standard Quit behavior. Browsers may reserve Command shortcuts for their own tabs and application controls. Reduced motion skips the ring and page transitions.

On the agents page, sessions have visible indexes and one highlighted session. **Control-Tab** and **Control-Shift-Tab** cycle forward and backward, wrapping at the ends; **⌘1–⌘9** focus the corresponding visible session, and **Enter** opens it. Focus follows the same session when live updates reorder cards. If it disappears or is filtered out, the nearest remaining index becomes highlighted. Updates keep keyboard focus in a menu or editing control when one is active. On Home, **⌘1–⌘5** continue to select the colored dots. The shortcut menu shows the commands for the current page.

To rebuild and install source changes, quit Center first, then run:

```sh
cd /Users/finn/projects/center
npm run desktop:install
```

`npm run desktop:build` creates `build/Center.app` without installing it. Building requires macOS, the Xcode Swift tools, and Node 20.11+ with its distribution's `LICENSE` next to the `bin` directory (as provided by nvm). For another Node installation layout, set `NODE_LICENSE` to that license file. Builds target the current Mac's architecture. The app is signed locally for this Mac; public distribution and notarization are not configured.

Source edits are not live in the installed app: rebuild and reopen it. See [desktop architecture](docs/desktop.md) for the process lifecycle and native bridge.

On the first Center install, quit the old Call Light app. The installer moves that recognized generated app into `build/previous/` for rollback after Center passes signature verification. Interface icons are local Font Awesome assets. The earlier brand reference is `assets/brand/center-approved.png`; `desktop/BuildIcon.swift` renders the current dot and band geometry from `assets/brand/center.json` with the exact brand blue and a linear 100%–20% opacity fade. Running the build regenerates the committed web PNGs, `public/brand/brand.css`, and a `build/center-icon-sizes.png` sheet with 16–256 px previews. Use the JSON as the source of truth; generated assets are overwritten on rebuild.

### Job search and the local agent API

Open the orange page with **⌘3**, then **Enter**. Add a lead with a company name and optionally a role, contact, next step, notes, and last call date. **Companies called** groups leads by company and shows the most recent call first. Closing a lead keeps its call visible. Each lead stores its latest call date.

Agents can use the local HTTP API to manage these same leads. The [job leads API guide](docs/leads-api.md) covers desktop endpoint discovery, fields, CRUD examples, and retries after concurrent edits. Both the desktop and browser servers store leads in `~/Library/Application Support/Center/leads.json` by default. Set `CENTER_LEADS_FILE` to use a different file.

## Browser development

```sh
cd /Users/finn/projects/center
npm start
```

Then open http://127.0.0.1:4317. Requires macOS and Node 20.11+. Claude CLI location can be overridden with `CLAUDE_BIN`. No npm dependencies, API key, hooks, or cloud deployment. Stop with Control-C. The desktop app uses its own free local port and can run alongside the browser server. In a browser, Big screen requests fullscreen or opens your normal browser if the embedded browser refuses. `npm test` runs the state, route, and desktop lifecycle checks.

Blue means working. Amber means the runtime is waiting for approval or user input. Green means an observed active turn ended; it is not a guarantee the task succeeded. Clicking clears that green light. Red means a runtime error. Gray means idle, paused, or unavailable, distinguished by the text label.

## What the prototype proves

For Codex, the bridge first tries the desktop IPC stream at `~/.codex/ipc/ipc.sock`. When the default socket is unavailable, Center reads the running desktop app’s local SQLite session catalog in read-only mode every two seconds. It shows all cataloged active local chats and the 50 most recent local chats. **Include inactive** reveals idle chats. The catalog reports active turns and lets Center recognize when an observed turn ends. Detailed approval, input, and error states require the IPC stream. Clicking uses macOS `open` with `codex://threads/<id>`.

For Claude, it runs the installed CLI's read-only `claude agents --json` command every two seconds, with no overlapping calls and a five-second timeout. This lists interactive sessions and available background jobs, including saved jobs from earlier work. It maps busy/running to Working, waiting (and interactive blocked) to Needs your input, and an observed transition to idle to Ready to review. Background blocked maps to Paused: that persisted marker alone cannot establish a current input request. Paused jobs are available under Include inactive and do not raise the attention count. This is a conservative display policy, not proof that every blocked background job is old or abandoned; inspect paused jobs when you want to resume them. It reads only the matching PID's session metadata JSON to map desktop sessions to `claude://code/continue?session=<hostSessionId>`. It never reads `.key` files or Claude transcripts. Background terminal sessions offer `claude attach <sessionId>`; sessions running in an editor show session details because no exact desktop route has been established for them. It does not import or duplicate these sessions.

A local HTTP server sends projected metadata to the browser using Server-Sent Events. It sends no chat messages, starts no agents, and makes no approval decisions. Providers fail independently: if one goes offline, its cards become unavailable while the other keeps updating.

The Codex adapter uses an internal, versioned desktop protocol, not a supported public integration API. It was inspected against the installed app on November 16, 2026. The stream version used here is 13. Claude status uses a scripting command provided by the installed Claude Code 2.1.325; the metadata-to-desktop-link mapping is an internal integration. App updates may break these adapters. A browser on another computer cannot reach this localhost server.

The Codex desktop stream includes conversation content in its snapshots. The bridge receives those frames in memory, immediately projects them to title, workspace, runtime status, and unread state, and never saves or serves transcripts. Claude supplies session metadata only. Metadata and acknowledgments are in memory only. Only loopback connections are accepted, and the open-chat and open-browser actions require a same-origin browser request. Do not expose this prototype through a network tunnel.

With IPC, Codex discovery follows chats announced by connected desktop clients. Claude discovery follows the CLI's active-session inventory. This is not an exhaustive inventory of saved chats, remote hosts, or internal subagents. Open or run another desktop chat to make it discoverable. `CALL_LIGHT_THREADS=id,id npm start` can seed known Codex chat IDs; `CODEX_IPC_SOCKET` selects an explicit IPC endpoint and disables catalog fallback. New discoveries are subscribed to automatically. No periodic agent/model calls are involved.

Connection loss and missing stream revisions display unavailable state and trigger reconnection or resubscription. Closing the browser does not stop the server; stop it in the terminal when finished. The prototype does not install a login item or background service.

## Files

- `server.mjs`: local socket adapter, metadata feed, and validated desktop navigation.
- `state.mjs`: metadata projection, ordered patches, and light states.
- `claude.mjs`: Claude live-session polling and desktop route mapping.
- `public/`: browser UI, with local Font Awesome icons.
- `desktop/CallLight.swift`: macOS window, native full screen, and backend ownership.
- `assets/brand/`: approved icon reference and canonical color/geometry data.
- `desktop/BuildIcon.swift`: renders the approved Center mark, app icon, PNG assets, and CSS brand token.
- `scripts/build-desktop.mjs`: bundles, signs, and optionally installs the app.
- `*.test.mjs`: transition, revision-gap, metadata filtering, Claude route, and desktop lifecycle checks.

## Verification

Observed on November 16, 2026: 1 Codex chat and 15 Claude sessions were detected. A Claude session changed from idle to working and then Ready while the board was open. Clicking Points refactor implementation opened that exact Claude desktop chat; its native window title and route matched. The Codex click handler launched the correct registered URL, but the computer-use tool cannot inspect the Codex app itself, so the native navigation result needs your visual check. Synthetic checks cover approval/input states and revision gaps; five tests pass. The CLI reported one existing background session blocked; the board reflects that source state and does not independently adjudicate why it is blocked.

Observed on November 17, 2026: the installed macOS app displayed both providers (2 Codex chats and 21 Claude sessions during the check), entered and exited native full screen, and opened the exact Claude chat selected from its dashboard. Quitting removed its owned Node process and listener while the independent browser server remained running. The sixth automated test exercises real dynamic-port startup, same-origin protection, and parent-pipe shutdown with a live update stream open. Relaunch reconnects to live state; acknowledgments and observed Ready transitions reset because state is in memory.

The next useful step is to observe several real chats and input/approval pauses. An official shared-server or event API would be preferable if the desktop exposes one in a future version.

Center verification on November 17, 2026: native name/menu, both providers, inactive-session toggle, wrapped titles, native full screen, and exact Claude navigation were checked in the installed app. The custom icon was inspected at 16, 32, 64, 128, and 256 px. Seven automated tests pass, including the saved blocked-background projection regression. The app does not delete, stop, or resume a Claude job when changing how it is displayed.

## Notes

The red page is a full-height notes workspace. Folders and note names live in the left explorer, with one note open in the main editor. Folders can contain other folders. Right-click a note or folder for New Note, New Folder, Rename, and Delete; right-click empty explorer space for top-level creation. Shift-F10 opens the same menu from the keyboard. New items go inside the selected folder, and folder paths appear in Quick Open and the note movement selector. Existing notes and checklists keep their content; notes without a folder appear in Unfiled.

**Command-P** opens Quick Open, which searches note titles without changing the current draft. Use Up/Down and Enter to open a result, or Escape to dismiss it. **Control-Tab / Control-Shift-Tab** switch between notes with wrapping; **Command-1–9** opens the note at that explorer index, including while editing. Switching restores the note's editing position. Collapsed folders expand when a note inside them is opened.

Click a folder name to select it: a light fill covers the folder and its notes, showing where **Command-N** will create the next note. The chevron separately collapses or expands the folder. Drag a note onto a folder or any of its contents to move it, including into an empty or collapsed folder or back to Unfiled. The destination highlights during the drag, expands after the move, and becomes the selected folder. The editor's folder selector also remains available.

Delete moves a note, or a folder and its entire subtree, to recoverable Trash. Right-click an item in Trash and choose Restore. Restoring a folder leaves items deleted earlier in Trash; restoring an individual note also restores its ancestor folders. Name collisions receive a numbered suffix while keeping the existing live folder unchanged. Trashed notes are read-only until restored.

Write paragraphs and checklist items in the same note body. **Shift-Command-L** inserts a task at the cursor or turns selected lines into tasks. Enter continues a checklist. Enter on an empty task returns to prose, as does Shift-Enter at the end of a task. Click a checkbox to mark it complete. Cut, copy, and paste work across paragraphs and checklist items. Archive removes a note from the active explorer without deleting it; open Archived to restore it. The save status distinguishes pending edits, saved content, and failures, with a retry action when needed.

Notes stay on this Mac in `~/Library/Application Support/Center/notes.json`, outside the app bundle, so app updates and restarts retain them. Folders and note membership save in the same revision as note content. Earlier boards remain readable. Saving a note with an inline checklist upgrades the board to version 4, which older servers refuse to overwrite. Writes use a temporary file and atomic replacement. A small ticket directory coordinates separate browser/desktop processes; stale tickets are removed only by their unique acquisition IDs after their owner has exited. Revision checks detect stale saves. Independent changes merge, and simultaneous edits to the same card keep both versions, marking the local version as a copy. If simultaneous folder additions fill the 100-folder limit, extra folders are omitted and their notes remain in Unfiled with an explanation. Corrupt storage is reported rather than overwritten. `CENTER_NOTES_FILE` can point tests or a development server to an isolated file.

The native app flushes pending edits before Quit, window close, or Reload. Editing is paused during that flush. If saving fails or the web process stops responding, Center offers Keep Working or an explicit action to continue without saving. Browser navigation uses the standard unsaved-changes warning. The workspace supports up to 200 notes (including archived and trashed notes), with room for recovery copies up to 400 total notes, 100 folders (including Trash) with names up to 120 characters, 100 checklist items per note, 20,000 characters per note, and a 2 MB board/request limit; a rejected save retains the visible draft.

Combined pages verification on November 17, 2026: all 21 automated tests pass, including durable notes, conflict preservation, strict IDs, origin checks, stale-lease recovery, and Spotify command boundaries. An independent subprocess check also exercised six simultaneous note writers: one save succeeded and the five stale writers received the saved winner. The installed app passed signature verification. Native Command-number session selection and Control-Tab cycling were observed; synthetic session updates separately verified Enter sends exactly one open request and focus survives reorder/removal. Notes were verified through browser reload, archive/restore, native Reload, immediate Quit after editing, and immediate window close. The temporary native test card was removed. Spotify's browser fallback was inspected; its live native connection and playback still require the user's connection/Automation consent. Forced native save-failure and stalled-callback prompts were reviewed but not exercised in the installed app.
