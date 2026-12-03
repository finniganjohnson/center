import AppKit
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, NSToolbarDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var backend: Process?
    private var inputPipe: Pipe?
    private var outputPipe: Pipe?
    private var errorPipe: Pipe?
    private var outputBuffer = Data()
    private var recentError = ""
    private var serverURL: URL?
    private var startupTimer: Timer?
    private var quitting = false
    private var showingError = false
    private enum NotesAction { case quit, reload }
    private var pendingNotesAction: NotesAction?
    private var notesSaveRequest: UUID?
    private var notesSaveTimer: Timer?
    private let spotify = SpotifyController()
    private var theme = UserDefaults.standard.string(forKey: "CenterTheme") == "light" ? "light" : "dark"
    private let bigScreenID = NSToolbarItem.Identifier("CenterBigScreen")
    private let appearanceID = NSToolbarItem.Identifier("CenterAppearance")
    private var appearanceItem: NSToolbarItem?
    private var bigScreenItem: NSToolbarItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.appearance = NSAppearance(named: theme == "light" ? .aqua : .darkAqua)
        makeMenu()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "callLight")
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "spotify")
        configuration.userContentController.addUserScript(themeScript())
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = false

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Center"
        window.titleVisibility = .hidden
        window.delegate = self
        window.toolbarStyle = .unifiedCompact
        let toolbar = NSToolbar(identifier: "CenterUtilityToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.allowsUserCustomization = false
        window.toolbar = toolbar
        window.minSize = NSSize(width: 760, height: 620)
        window.collectionBehavior = [.fullScreenPrimary]
        updateAppearance()
        window.contentView = webView
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("CallLightMainWindow")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        let background = theme == "light" ? "#f3f0e9" : "#201f1c"
        let foreground = theme == "light" ? "#2b2b25" : "#efe9de"
        webView.loadHTMLString("""
            <!doctype html><html><body style="background:\(background);color:\(foreground);font:15px -apple-system;padding:40px">
            <p>Connecting to your agents…</p></body></html>
            """, baseURL: nil)
        startBackend()
    }

    private func makeMenu() {
        let menu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "Center")
        appMenu.addItem(withTitle: "About Center", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Center", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Center", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        menu.addItem(appItem)

        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        let newNote = NSMenuItem(title: "New Note", action: #selector(createNote), keyEquivalent: "n")
        newNote.target = self
        fileMenu.addItem(newNote)
        let quickOpen = NSMenuItem(title: "Quick Open Note…", action: #selector(quickOpenNote), keyEquivalent: "p")
        quickOpen.target = self
        fileMenu.addItem(quickOpen)
        fileItem.submenu = fileMenu
        menu.addItem(fileItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        menu.addItem(editItem)

        let formatItem = NSMenuItem()
        let formatMenu = NSMenu(title: "Format")
        let checklist = NSMenuItem(title: "Checklist", action: #selector(startChecklist), keyEquivalent: "l")
        checklist.keyEquivalentModifierMask = [.command, .shift]
        checklist.target = self
        formatMenu.addItem(checklist)
        formatItem.submenu = formatMenu
        menu.addItem(formatItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        // Escape is handled in the page so an open dialog closes first.
        let home = NSMenuItem(title: "Home", action: #selector(goHome), keyEquivalent: "")
        home.target = self
        viewMenu.addItem(home)
        for index in 1...9 {
            let page = NSMenuItem(title: "Select \(index)", action: #selector(selectPage(_:)), keyEquivalent: String(index))
            page.tag = index
            page.target = self
            viewMenu.addItem(page)
        }
        let nextSession = NSMenuItem(title: "Next Item", action: #selector(focusNextSession), keyEquivalent: "\t")
        nextSession.keyEquivalentModifierMask = [.control]
        nextSession.target = self
        viewMenu.addItem(nextSession)
        let previousSession = NSMenuItem(title: "Previous Item", action: #selector(focusPreviousSession), keyEquivalent: "\t")
        previousSession.keyEquivalentModifierMask = [.control, .shift]
        previousSession.target = self
        viewMenu.addItem(previousSession)
        let shortcuts = NSMenuItem(title: "Keyboard Shortcuts", action: #selector(showShortcuts), keyEquivalent: "/")
        shortcuts.target = self
        viewMenu.addItem(shortcuts)
        viewMenu.addItem(.separator())
        let reload = NSMenuItem(title: "Reload Dashboard", action: #selector(reloadDashboard), keyEquivalent: "r")
        reload.target = self
        viewMenu.addItem(reload)
        let fullScreen = NSMenuItem(title: "Toggle Full Screen", action: #selector(toggleFullScreen), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        fullScreen.target = self
        viewMenu.addItem(fullScreen)
        viewItem.submenu = viewMenu
        menu.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowItem.submenu = windowMenu
        menu.addItem(windowItem)
        NSApp.windowsMenu = windowMenu
        NSApp.mainMenu = menu
    }

    @objc private func reloadDashboard() {
        guard serverURL != nil, pendingNotesAction == nil else { return }
        protectNotesBefore(.reload)
    }
    @objc private func toggleFullScreen() { window.toggleFullScreen(nil) }
    @objc private func createNote() {
        guard pendingNotesAction == nil else { return }
        webView.evaluateJavaScript("window.centerRunShortcut?.('newNote')", completionHandler: nil)
    }
    @objc private func startChecklist() {
        guard pendingNotesAction == nil else { return }
        webView.evaluateJavaScript("window.centerRunShortcut?.('checklist')", completionHandler: nil)
    }
    @objc private func quickOpenNote() {
        guard pendingNotesAction == nil else { return }
        webView.evaluateJavaScript("window.centerRunShortcut?.('quickOpen')", completionHandler: nil)
    }
    @objc private func goHome() { webView.evaluateJavaScript("window.centerRunShortcut?.('home')", completionHandler: nil) }
    @objc private func showShortcuts() { webView.evaluateJavaScript("window.centerRunShortcut?.('help')", completionHandler: nil) }
    @objc private func focusNextSession() { webView.evaluateJavaScript("window.centerRunShortcut?.('nextSession')", completionHandler: nil) }
    @objc private func focusPreviousSession() { webView.evaluateJavaScript("window.centerRunShortcut?.('previousSession')", completionHandler: nil) }
    @objc private func selectPage(_ sender: NSMenuItem) {
        guard (1...9).contains(sender.tag) else { return }
        webView.evaluateJavaScript("window.centerRunShortcut?.('\(sender.tag)')", completionHandler: nil)
    }

    private func themeScript() -> WKUserScript {
        // Only a closed set of locally stored values is interpolated into this script.
        WKUserScript(source: "window.centerInitialTheme = '\(theme)';", injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    private func updateAppearance() {
        NSApp.appearance = NSAppearance(named: theme == "light" ? .aqua : .darkAqua)
        window.backgroundColor = theme == "light"
            ? NSColor(calibratedRed: 0.953, green: 0.941, blue: 0.914, alpha: 1)
            : NSColor(calibratedRed: 0.125, green: 0.122, blue: 0.110, alpha: 1)
        appearanceItem?.label = theme == "light" ? "Dark mode" : "Light mode"
        appearanceItem?.toolTip = theme == "light" ? "Switch to dark mode" : "Switch to light mode"
    }

    @objc private func toggleAppearance() {
        theme = theme == "light" ? "dark" : "light"
        UserDefaults.standard.set(theme, forKey: "CenterTheme")
        updateAppearance()
        // Rebuild the startup script too, so reloads use the latest choice.
        let controller = webView.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(themeScript())
        webView.evaluateJavaScript("window.centerSetTheme?.('\(theme)')", completionHandler: nil)
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [bigScreenID, appearanceID, .flexibleSpace]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar)
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier identifier: NSToolbarItem.Identifier,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        guard identifier == bigScreenID || identifier == appearanceID else { return nil }
        let item = NSToolbarItem(itemIdentifier: identifier)
        let isAppearance = identifier == appearanceID
        let file = isAppearance ? "appearance.svg" : "expand.svg"
        if let url = Bundle.main.resourceURL?.appendingPathComponent("app/public/icons/\(file)"),
           let image = NSImage(contentsOf: url) {
            image.size = NSSize(width: 16, height: 16)
            image.isTemplate = true
            item.image = image
        }
        item.label = isAppearance ? (theme == "light" ? "Dark mode" : "Light mode") : "Big screen"
        item.toolTip = isAppearance ? "Switch to \(theme == "light" ? "dark" : "light") mode" : "Enter full screen (⌃⌘F)"
        item.target = self
        item.action = isAppearance ? #selector(toggleAppearance) : #selector(toggleFullScreen)
        if isAppearance { appearanceItem = item } else { bigScreenItem = item }
        return item
    }

    func windowDidEnterFullScreen(_ notification: Notification) {
        bigScreenItem?.label = "Exit full screen"
        bigScreenItem?.toolTip = "Exit full screen (⌃⌘F)"
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        bigScreenItem?.label = "Big screen"
        bigScreenItem?.toolTip = "Enter full screen (⌃⌘F)"
    }

    private func startBackend() {
        guard let resources = Bundle.main.resourceURL, let executables = Bundle.main.executableURL?.deletingLastPathComponent() else {
            fail("The app bundle is incomplete. Rebuild and reinstall Center.")
            return
        }
        let process = Process()
        process.executableURL = executables.appendingPathComponent("node")
        process.currentDirectoryURL = resources.appendingPathComponent("app", isDirectory: true)
        process.arguments = ["server.mjs"]
        var environment = ProcessInfo.processInfo.environment
        environment["PORT"] = "0"
        environment["CALL_LIGHT_DESKTOP"] = "1"
        environment.removeValue(forKey: "NODE_OPTIONS")
        environment.removeValue(forKey: "NODE_PATH")
        process.environment = environment
        let input = Pipe(), output = Pipe(), errors = Pipe()
        inputPipe = input; outputPipe = output; errorPipe = errors
        process.standardInput = input
        process.standardOutput = output
        process.standardError = errors
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.receiveOutput(data) }
        }
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.recentError = String((self.recentError + String(decoding: data, as: UTF8.self)).suffix(2000))
            }
        }
        process.terminationHandler = { [weak self] process in
            DispatchQueue.main.async {
                guard let self = self, !self.quitting else { return }
                self.fail("The local connection stopped (exit \(process.terminationStatus)). Reopen Center to reconnect.\n\n\(self.recentError)")
            }
        }
        backend = process
        do {
            try process.run()
            startupTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in
                guard let self = self, self.serverURL == nil else { return }
                self.fail("The local connection took too long to start. Reopen Center to try again.")
            }
        } catch {
            fail("Could not start the bundled runtime: \(error.localizedDescription)")
        }
    }

    private func receiveOutput(_ data: Data) {
        guard !quitting, serverURL == nil else { return }
        outputBuffer.append(data)
        if outputBuffer.count > 65536 { fail("The local connection sent an invalid startup response."); return }
        while let end = outputBuffer.firstIndex(of: 10) {
            let line = String(decoding: outputBuffer[..<end], as: UTF8.self)
            outputBuffer.removeSubrange(...end)
            let prefix = "CALL_LIGHT_READY "
            guard line.hasPrefix(prefix),
                  let payload = line.dropFirst(prefix.count).data(using: .utf8),
                  let message = try? JSONSerialization.jsonObject(with: payload) as? [String: String],
                  let address = message["url"], let url = URL(string: address),
                  url.scheme == "http", url.host == "127.0.0.1",
                  let port = url.port, (1...65535).contains(port) else { continue }
            startupTimer?.invalidate()
            serverURL = url
            webView.load(URLRequest(url: url))
            return
        }
    }

    private func fail(_ detail: String) {
        guard !quitting, !showingError else { return }
        showingError = true
        startupTimer?.invalidate()
        let alert = NSAlert()
        alert.messageText = "Center couldn’t connect"
        alert.informativeText = detail
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let serverURL = serverURL,
              message.frameInfo.securityOrigin.protocol == "http",
              message.frameInfo.securityOrigin.host == "127.0.0.1",
              message.frameInfo.securityOrigin.port == serverURL.port,
              let body = message.body as? [String: String], body["action"] == "fullscreen" else { return }
        toggleFullScreen()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if serverURL == nil && url.absoluteString == "about:blank" { decisionHandler(.allow); return }
        let sameOrigin = url.scheme == serverURL?.scheme && url.host == serverURL?.host && url.port == serverURL?.port
        decisionHandler(sameOrigin ? .allow : .cancel)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == "spotify", message.frameInfo.isMainFrame, let serverURL = serverURL,
              message.frameInfo.securityOrigin.protocol == "http",
              message.frameInfo.securityOrigin.host == "127.0.0.1",
              message.frameInfo.securityOrigin.port == serverURL.port,
              let body = message.body as? [String: String], let action = body["action"] else {
            replyHandler(nil, "Unrecognized Spotify request"); return
        }
        spotify.request(action, value: body["value"]) { result in replyHandler(result, nil) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail("Could not load the dashboard: \(error.localizedDescription)") }
    }

    // Keep the window and its backend alive until the last edit has reached disk.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting || serverURL == nil { return .terminateNow }
        if pendingNotesAction == .quit { return .terminateLater }
        if pendingNotesAction != nil { return .terminateCancel }
        protectNotesBefore(.quit)
        return .terminateLater
    }
    private func protectNotesBefore(_ action: NotesAction) {
        pendingNotesAction = action
        let request = UUID()
        notesSaveRequest = request
        let finish: (Bool) -> Void = { [weak self] saved in
            guard let self = self, self.notesSaveRequest == request else { return }
            self.notesSaveRequest = nil
            self.notesSaveTimer?.invalidate()
            self.notesSaveTimer = nil
            let proceed: (Bool) -> Void = { [weak self] allowed in
                guard let self = self else { return }
                self.pendingNotesAction = nil
                if !allowed { self.webView.evaluateJavaScript("window.centerNotesResumeEditing?.(); document.body.inert = false", completionHandler: nil) }
                if action == .quit { NSApp.reply(toApplicationShouldTerminate: allowed) }
                else if allowed { self.webView.reload() }
            }
            if saved { proceed(true); return }
            let alert = NSAlert()
            alert.messageText = "Your latest notes haven’t been saved"
            alert.informativeText = "Keep Center open to retry saving, or continue without saving those edits."
            alert.addButton(withTitle: "Keep Working")
            alert.addButton(withTitle: action == .quit ? "Quit Without Saving" : "Reload Without Saving")
            alert.beginSheetModal(for: self.window) { response in proceed(response == .alertSecondButtonReturn) }
        }
        // A stalled web process must still offer a way to leave the app.
        let timer = Timer(timeInterval: 12, repeats: false) { _ in finish(false) }
        notesSaveTimer = timer
        RunLoop.main.add(timer, forMode: .common)
        RunLoop.main.add(timer, forMode: .modalPanel)
        webView.callAsyncJavaScript("""
            if (!window.centerNotesPrepareToLeave) return true;
            return await window.centerNotesPrepareToLeave() === true;
            """, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let value): finish(value as? Bool == true)
                case .failure: finish(false)
                }
            }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        spotify.stop()
        notesSaveTimer?.invalidate()
        startupTimer?.invalidate()
        outputPipe?.fileHandleForReading.readabilityHandler = nil
        errorPipe?.fileHandleForReading.readabilityHandler = nil
        try? inputPipe?.fileHandleForWriting.close()
        if let backend = backend, backend.isRunning { backend.terminate() }
    }
}

@main
struct CenterApplication {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}
