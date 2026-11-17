import AppKit
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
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

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.appearance = NSAppearance(named: .darkAqua)
        makeMenu()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "callLight")
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = false

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Call Light"
        window.minSize = NSSize(width: 760, height: 620)
        window.collectionBehavior = [.fullScreenPrimary]
        window.backgroundColor = NSColor(calibratedRed: 0.063, green: 0.075, blue: 0.067, alpha: 1)
        window.contentView = webView
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("CallLightMainWindow")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        webView.loadHTMLString("""
            <!doctype html><html><body style="background:#101311;color:#edf0e9;font:20px -apple-system;padding:64px">
            <h1>Call Light</h1><p>Connecting to your agents…</p></body></html>
            """, baseURL: nil)
        startBackend()
    }

    private func makeMenu() {
        let menu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "Call Light")
        appMenu.addItem(withTitle: "About Call Light", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Call Light", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Call Light", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        menu.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        menu.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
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

    @objc private func reloadDashboard() { if serverURL != nil { webView.reload() } }
    @objc private func toggleFullScreen() { window.toggleFullScreen(nil) }

    private func startBackend() {
        guard let resources = Bundle.main.resourceURL, let executables = Bundle.main.executableURL?.deletingLastPathComponent() else {
            fail("The app bundle is incomplete. Rebuild and reinstall Call Light.")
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
                self.fail("The local connection stopped (exit \(process.terminationStatus)). Reopen Call Light to reconnect.\n\n\(self.recentError)")
            }
        }
        backend = process
        do {
            try process.run()
            startupTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in
                guard let self = self, self.serverURL == nil else { return }
                self.fail("The local connection took too long to start. Reopen Call Light to try again.")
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
        alert.messageText = "Call Light couldn’t connect"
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

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail("Could not load the dashboard: \(error.localizedDescription)") }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        startupTimer?.invalidate()
        outputPipe?.fileHandleForReading.readabilityHandler = nil
        errorPipe?.fileHandleForReading.readabilityHandler = nil
        try? inputPipe?.fileHandleForWriting.close()
        if let backend = backend, backend.isRunning { backend.terminate() }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
