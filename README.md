# Call Light — local proof of concept

A large screen of lights for Codex and Claude Code sessions. Click a desktop session's light to open that exact chat in its desktop app. Active sessions are shown first; use Include idle to reveal all live sessions. Big screen requests fullscreen, or opens your normal browser if the embedded browser refuses.

The project lives at `/Users/finn/projects/agent-call-light`.

```sh
cd /Users/finn/projects/agent-call-light
npm start
```

Then open http://127.0.0.1:4317. Requires macOS and Node 20+. Codex monitoring needs the running Codex/ChatGPT desktop app. Claude monitoring needs the installed Claude CLI (`~/.local/bin/claude`, override with `CLAUDE_BIN`). No npm dependencies, API key, hooks, or cloud deployment. Stop with Control-C. `npm test` runs the metadata transition and link mapping checks.

Blue means working. Amber means the runtime is waiting for approval or user input. Green means an observed active turn ended; it is not a guarantee the task succeeded. Clicking clears that green light. Red means a runtime error. Gray means idle or unavailable, distinguished by the text label.

## What the prototype proves

For Codex, the bridge subscribes to the desktop app's existing local IPC stream at `~/.codex/ipc/ipc.sock`. Snapshots and patches provide runtime status. Clicking uses macOS `open` with `codex://threads/<id>`.

For Claude, it runs the installed CLI's read-only `claude agents --json` command every two seconds, with no overlapping calls and a five-second timeout. This lists active interactive and background sessions. It maps busy/running to Working, waiting/blocked to Needs you, and an observed transition to idle to Ready. It reads only the matching PID's session metadata JSON to map desktop sessions to `claude://code/continue?session=<hostSessionId>`. It never reads `.key` files or Claude transcripts. Background terminal sessions offer `claude attach <sessionId>`; sessions running in an editor show session details because no exact desktop route has been established for them. It does not import or duplicate these sessions.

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
- `*.test.mjs`: transition, revision-gap, metadata filtering, and Claude route checks.

## Verification

Observed on November 16, 2026: 1 Codex chat and 15 Claude sessions were detected. A Claude session changed from idle to working and then Ready while the board was open. Clicking Points refactor implementation opened that exact Claude desktop chat; its native window title and route matched. The Codex click handler launched the correct registered URL, but the computer-use tool cannot inspect the Codex app itself, so the native navigation result needs your visual check. Synthetic checks cover approval/input states and revision gaps; five tests pass. The CLI reported one existing background session blocked; the board reflects that source state and does not independently adjudicate why it is blocked.

The next useful step is to observe several real chats and input/approval pauses, then decide whether to package this as a small native window. An official shared-server or event API would be preferable if the desktop exposes one in a future version.
