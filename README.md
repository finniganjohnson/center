# Center — local proof of concept

A large screen of lights for Codex and Claude Code sessions, available as a macOS app or a local browser dashboard. Click a desktop session's light to open that exact chat in its desktop app. Active sessions are shown first; use Include inactive to reveal idle sessions and paused background jobs.

The project lives at `/Users/finn/projects/agent-call-light`. Center is the new name for the original Call Light prototype; the project path and internal app identity remain stable.

The [Center theme brief](docs/center-theme-brief.md) defines the visual direction: warm charcoal and ivory, muted sage, clear status colors, quiet motion, and a dithered mark around a central dot. Session titles lead the screen. The proposed persistent return point is a future feature.

## Desktop app

Open **Center** from Spotlight or `/Users/finn/Applications/Center.app`. It has its own window, Dock icon, and native full screen. No terminal or browser is needed. Opening the app starts its local backend; quitting or closing the window stops it. It does not start at login.

The compact toolbar beside the window controls contains Big screen and a light/dark toggle. Appearance changes apply to both the dashboard and native chrome and survive reloads and restarts. The dashboard starts directly with your sessions, with no branding header.

The installed app bundles the dashboard and Node. Codex monitoring needs the running Codex/ChatGPT desktop app; Claude monitoring needs the installed Claude CLI at `~/.local/bin/claude`.

To rebuild and install source changes, quit Center first, then run:

```sh
cd /Users/finn/projects/agent-call-light
npm run desktop:install
```

`npm run desktop:build` creates `build/Center.app` without installing it. Building requires macOS, the Xcode Swift tools, and Node 20.11+ with its distribution's `LICENSE` next to the `bin` directory (as provided by nvm). For another Node installation layout, set `NODE_LICENSE` to that license file. Builds target the current Mac's architecture. The app is signed locally for this Mac; public distribution and notarization are not configured.

Source edits are not live in the installed app: rebuild and reopen it. See [desktop architecture](docs/desktop.md) for the process lifecycle and native bridge.

On the first Center install, quit the old Call Light app. The installer moves that recognized generated app into `build/previous/` for rollback after Center passes signature verification. Interface icons are local Font Awesome assets; the brand mark is the custom point pattern specified in the brief, rendered by `desktop/BuildIcon.swift`. Running the build regenerates the committed web PNGs and a `build/center-icon-sizes.png` sheet with 16–256 px previews.

## Browser development

```sh
cd /Users/finn/projects/agent-call-light
npm start
```

Then open http://127.0.0.1:4317. Requires macOS and Node 20.11+. Claude CLI location can be overridden with `CLAUDE_BIN`. No npm dependencies, API key, hooks, or cloud deployment. Stop with Control-C. The desktop app uses its own free local port and can run alongside the browser server. In a browser, Big screen requests fullscreen or opens your normal browser if the embedded browser refuses. `npm test` runs the state, route, and desktop lifecycle checks.

Blue means working. Amber means the runtime is waiting for approval or user input. Green means an observed active turn ended; it is not a guarantee the task succeeded. Clicking clears that green light. Red means a runtime error. Gray means idle, paused, or unavailable, distinguished by the text label.

## What the prototype proves

For Codex, the bridge subscribes to the desktop app's existing local IPC stream at `~/.codex/ipc/ipc.sock`. Snapshots and patches provide runtime status. Clicking uses macOS `open` with `codex://threads/<id>`.

For Claude, it runs the installed CLI's read-only `claude agents --json` command every two seconds, with no overlapping calls and a five-second timeout. This lists interactive sessions and available background jobs, including saved jobs from earlier work. It maps busy/running to Working, waiting (and interactive blocked) to Needs your input, and an observed transition to idle to Ready to review. Background blocked maps to Paused: that persisted marker alone cannot establish a current input request. Paused jobs are available under Include inactive and do not raise the attention count. This is a conservative display policy, not proof that every blocked background job is old or abandoned; inspect paused jobs when you want to resume them. It reads only the matching PID's session metadata JSON to map desktop sessions to `claude://code/continue?session=<hostSessionId>`. It never reads `.key` files or Claude transcripts. Background terminal sessions offer `claude attach <sessionId>`; sessions running in an editor show session details because no exact desktop route has been established for them. It does not import or duplicate these sessions.

A local HTTP server sends projected metadata to the browser using Server-Sent Events. It sends no chat messages, starts no agents, and makes no approval decisions. Providers fail independently: if one goes offline, its cards become unavailable while the other keeps updating.

The Codex adapter uses an internal, versioned desktop protocol, not a supported public integration API. It was inspected against the installed app on November 16, 2026. The stream version used here is 13. Claude status uses a scripting command provided by the installed Claude Code 2.1.325; the metadata-to-desktop-link mapping is an internal integration. App updates may break these adapters. A browser on another computer cannot reach this localhost server.

The Codex desktop stream includes conversation content in its snapshots. The bridge receives those frames in memory, immediately projects them to title, workspace, runtime status, and unread state, and never saves or serves transcripts. Claude supplies session metadata only. Metadata and acknowledgments are in memory only. Only loopback connections are accepted, and the open-chat and open-browser actions require a same-origin browser request. Do not expose this prototype through a network tunnel.

Codex discovery follows chats announced by connected desktop clients. Claude discovery follows the CLI's active-session inventory. This is not an exhaustive inventory of saved chats, remote hosts, or internal subagents. Open or run another desktop chat to make it discoverable. `CALL_LIGHT_THREADS=id,id npm start` can seed known Codex chat IDs; `CODEX_IPC_SOCKET` overrides the socket path. New discoveries are subscribed to automatically. No periodic agent/model calls are involved.

Connection loss and missing stream revisions display unavailable state and trigger reconnection or resubscription. Closing the browser does not stop the server; stop it in the terminal when finished. The prototype does not install a login item or background service.

## Files

- `server.mjs`: local socket adapter, metadata feed, and validated desktop navigation.
- `state.mjs`: metadata projection, ordered patches, and light states.
- `claude.mjs`: Claude live-session polling and desktop route mapping.
- `public/`: browser UI, with local Font Awesome icons.
- `desktop/CallLight.swift`: macOS window, native full screen, and backend ownership.
- `desktop/BuildIcon.swift`: renders the custom dithered Center mark, app icon, and PNG assets.
- `scripts/build-desktop.mjs`: bundles, signs, and optionally installs the app.
- `*.test.mjs`: transition, revision-gap, metadata filtering, Claude route, and desktop lifecycle checks.

## Verification

Observed on November 16, 2026: 1 Codex chat and 15 Claude sessions were detected. A Claude session changed from idle to working and then Ready while the board was open. Clicking Points refactor implementation opened that exact Claude desktop chat; its native window title and route matched. The Codex click handler launched the correct registered URL, but the computer-use tool cannot inspect the Codex app itself, so the native navigation result needs your visual check. Synthetic checks cover approval/input states and revision gaps; five tests pass. The CLI reported one existing background session blocked; the board reflects that source state and does not independently adjudicate why it is blocked.

Observed on November 17, 2026: the installed macOS app displayed both providers (2 Codex chats and 21 Claude sessions during the check), entered and exited native full screen, and opened the exact Claude chat selected from its dashboard. Quitting removed its owned Node process and listener while the independent browser server remained running. The sixth automated test exercises real dynamic-port startup, same-origin protection, and parent-pipe shutdown with a live update stream open. Relaunch reconnects to live state; acknowledgments and observed Ready transitions reset because state is in memory.

The next useful step is to observe several real chats and input/approval pauses. An official shared-server or event API would be preferable if the desktop exposes one in a future version.

Center verification on November 17, 2026: native name/menu, both providers, inactive-session toggle, wrapped titles, native full screen, and exact Claude navigation were checked in the installed app. The custom icon was inspected at 16, 32, 64, 128, and 256 px. Seven automated tests pass, including the saved blocked-background projection regression. The app does not delete, stop, or resume a Claude job when changing how it is displayed.
