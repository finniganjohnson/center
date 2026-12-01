import AppKit
import Carbon
import OSLog

/// Codes come from Spotify's installed scripting dictionary. Native transport
/// acknowledges the command without starting a script or reading track metadata.
enum SpotifyPlaybackCommand: String {
    case playpause, previous, next, setVolume

    func send(to target: NSAppleEventDescriptor, volume: Int? = nil,
              using sender: (NSAppleEventDescriptor, NSAppleEventDescriptor.SendOptions, TimeInterval) throws -> NSAppleEventDescriptor = {
                  try $0.sendEvent(options: $1, timeout: $2)
              }) -> [String: Any] {
        let eventID: AEEventID
        switch self {
        case .playpause: eventID = 0x506c5073 // PlPs
        case .previous: eventID = 0x50726576 // Prev
        case .next: eventID = 0x4e657874 // Next
        case .setVolume: eventID = AEEventID(kAESetData)
        }
        let event = NSAppleEventDescriptor(eventClass: self == .setVolume ? AEEventClass(kAECoreSuite) : 0x73706679, eventID: eventID,
            targetDescriptor: target, returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
        if self == .setVolume {
            guard let volume = volume, (0...100).contains(volume) else { return ["status": "invalidAction"] }
            // Set Spotify's application-level sound volume property (pVol).
            let property = NSAppleEventDescriptor.record()
            property.setDescriptor(NSAppleEventDescriptor(typeCode: typeProperty), forKeyword: AEKeyword(keyAEDesiredClass))
            property.setDescriptor(NSAppleEventDescriptor.null(), forKeyword: AEKeyword(keyAEContainer))
            property.setDescriptor(NSAppleEventDescriptor(enumCode: OSType(formPropertyID)), forKeyword: AEKeyword(keyAEKeyForm))
            property.setDescriptor(NSAppleEventDescriptor(typeCode: 0x70566f6c), forKeyword: AEKeyword(keyAEKeyData))
            guard let specifier = property.coerce(toDescriptorType: typeObjectSpecifier) else { return ["status": "error"] }
            event.setParam(specifier, forKeyword: keyDirectObject)
            event.setParam(NSAppleEventDescriptor(int32: Int32(volume)), forKeyword: keyAEData)
        }
        do {
            let reply = try sender(event, [.waitForReply, .neverInteract], 2)
            let error = reply.paramDescriptor(forKeyword: keyErrorNumber)?.int32Value ?? 0
            return ["status": error == 0 ? "commandSent" : Self.status(for: error)]
        } catch {
            return ["status": Self.status(for: OSStatus((error as NSError).code))]
        }
    }

    private static func status(for error: OSStatus) -> String {
        switch error {
        case OSStatus(errAEEventNotPermitted): return "denied"
        case OSStatus(errAEEventWouldRequireUserConsent): return "needsConnection"
        case OSStatus(procNotFound): return "notRunning"
        default: return "error"
        }
    }
}

/// Commands and script reads each have a serial worker. Slow status reads never
/// delay playback commands, and neither worker blocks the window's main thread.
final class SpotifyController {
    private let queue = DispatchQueue(label: "dev.calllight.spotify", qos: .userInitiated)
    private let playbackQueue = DispatchQueue(label: "dev.calllight.spotify.playback", qos: .userInitiated)
    private let logger = Logger(subsystem: "dev.calllight.desktop", category: "spotify")
    private let processLock = NSLock()
    private var activeProcess: Process?
    private var stopping = false
    private var busy = false // Accessed only by the main-thread message handler.
    private let actions: Set<String> = ["status", "connect", "open", "playpause", "previous", "next", "setVolume"]

    func request(_ action: String, value: String? = nil, completion: @escaping ([String: Any]) -> Void) {
        guard actions.contains(action) else { completion(["status": "invalidAction"]); return }
        var volume: Int?
        if action == "setVolume" {
            guard let value = value, value.range(of: "^[0-9]{1,3}$", options: .regularExpression) != nil,
                  let parsed = Int(value), (0...100).contains(parsed) else {
                completion(["status": "invalidAction"]); return
            }
            volume = parsed
        }
        let requestedVolume = volume
        let command = SpotifyPlaybackCommand(rawValue: action)
        guard command != nil || !busy else { completion(["status": "busy"]); return }
        guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.spotify.client") else {
            completion(["status": "notInstalled"]); return
        }
        if action == "open" {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            NSWorkspace.shared.openApplication(at: appURL, configuration: configuration) { _, error in
                DispatchQueue.main.async { completion(["status": error == nil ? "opened" : "error"]) }
            }
            return
        }
        guard let runningApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.spotify.client").first else {
            completion(["status": "notRunning"]); return
        }
        if command == nil { busy = true }
        let worker = command == nil ? queue : playbackQueue
        worker.async {
            self.processLock.lock()
            let stopped = self.stopping
            self.processLock.unlock()
            guard !stopped else {
                DispatchQueue.main.async {
                    if command == nil { self.busy = false }
                    completion(["status": "error"])
                }
                return
            }
            // Address the process we found directly. Bundle-ID resolution inside
            // this permission API can hang even while Spotify is running.
            let target = NSAppleEventDescriptor(processIdentifier: runningApp.processIdentifier)
            // Only an explicit Connect click may ask for consent. Polling cannot
            // raise a permission prompt, including after a rebuild or revocation.
            let permission = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, action == "connect")
            let result: [String: Any]
            switch permission {
            case noErr:
                if let command = command {
                    let started = ProcessInfo.processInfo.systemUptime
                    result = command.send(to: target, volume: requestedVolume)
                    let milliseconds = (ProcessInfo.processInfo.systemUptime - started) * 1000
                    self.logger.debug("Spotify \(action, privacy: .public) reply in \(milliseconds) ms: \(result["status"] as? String ?? "error", privacy: .public)")
                } else {
                    result = self.runScript()
                }
            case OSStatus(errAEEventWouldRequireUserConsent):
                result = ["status": "needsConnection"]
            case OSStatus(errAEEventNotPermitted):
                result = ["status": "denied"]
            case OSStatus(procNotFound):
                result = ["status": "notRunning"]
            default:
                result = ["status": "error"]
            }
            DispatchQueue.main.async {
                if command == nil { self.busy = false }
                completion(result)
            }
        }
    }

    private func runScript() -> [String: Any] {
        guard let script = Bundle.main.url(forResource: "spotify", withExtension: "js") else {
            return ["status": "error"]
        }
        let process = Process()
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        process.arguments = ["-l", "JavaScript", script.path, "status"]
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        processLock.lock()
        guard !stopping else { processLock.unlock(); return ["status": "error"] }
        activeProcess = process
        do { try process.run() }
        catch { activeProcess = nil; processLock.unlock(); return ["status": "error"] }
        processLock.unlock()
        let timeout = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5, execute: timeout)
        // Script output is bounded to less than 16 KB, including UTF-8 metadata.
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        timeout.cancel()
        processLock.lock()
        activeProcess = nil
        processLock.unlock()
        guard process.terminationStatus == 0, data.count <= 16384,
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let status = result["status"] as? String,
              ["ready", "notRunning", "denied", "error"].contains(status) else { return ["status": "error"] }
        return result
    }

    func stop() {
        processLock.lock()
        stopping = true
        if let process = activeProcess, process.isRunning { process.terminate() }
        processLock.unlock()
    }
}
