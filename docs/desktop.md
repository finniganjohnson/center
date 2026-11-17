# macOS desktop version

The app is named Center and installs as `Center.app`. Its bundle identifier, native bridge name, executable name, and saved window key retain their original internal names for compatibility. The custom dithered mark is rendered at each icon size, with fewer and larger points at small sizes. The previous Call Light bundle is archived to `build/previous/` during the first install under the new name.

The existing local dashboard runs inside a Swift AppKit window using the system WKWebView. The app bundles the JavaScript backend, static assets, and the existing Node runtime. Claude Code still needs to be installed for its sessions to be available.

This is the smallest native shell for the user's Mac. A full Electron package would also reuse the web UI but add a separate browser runtime. Rewriting the dashboard in native controls would duplicate the existing UI work. A cross-platform requirement would justify revisiting the choice.

Each desktop instance owns a backend on an OS-assigned loopback port. Startup reports that port over stdout before the window loads. An open stdin pipe ties the backend's lifetime to the app, including unexpected app termination. Quit closes that pipe and sends a termination signal only to the child it launched. The existing browser server on port 4317 is independent.

The window permits navigation only to its own local server. Its native JavaScript bridge supports full-screen toggling only, from the main frame at that server's origin. Chat opening continues through the existing validated local endpoint. Session state remains in memory, and unavailable sources keep their existing behavior.

The build is intended for local use on this Mac, uses ad-hoc signing, and is not a notarized distributable. Build output is ignored by Git. Source changes require a rebuild/reinstall; the app carries its own copy of the dashboard code.

Verification on November 17, 2026: the real server integration test covers dynamic-port startup, HTTP serving, origin rejection, and teardown with an open stream. The installed app displayed both live sources, entered and exited native full screen, and opened the selected Claude desktop chat. Quitting removed both the native process and its owned backend/listener; the browser server on port 4317 remained running. Native Codex chat navigation is still subject to the visual-verification limitation described in the README.

The window uses a compact native toolbar beside the macOS window controls. Full screen and appearance are native toolbar actions; the dashboard has no branding header. The browser version keeps a small utility row for those controls. Center remembers the desktop appearance in UserDefaults (`CenterTheme`) and injects it before the page loads; the browser uses localStorage. Both support light and dark palettes, and the native window chrome follows the same selection.
