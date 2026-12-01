import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

test('native playback sends fixed Spotify events once and reports errors without retrying', {
  skip: process.platform !== 'darwin',
}, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'center-spotify-commands-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const main = path.join(directory, 'main.swift');
  const executable = path.join(directory, 'CommandProbe');
  await writeFile(main, `
import AppKit
import Carbon

let target = NSAppleEventDescriptor(processIdentifier: 12345)
let controller = SpotifyController()
for value: String? in [nil, "", "-1", "101", "+50", " 50", "50 ", "1.5", "NaN", "50; quit()"] {
    var status: String?
    controller.request("setVolume", value: value) { result in status = result["status"] as? String }
    precondition(status == "invalidAction", "Reject invalid volumes before accessing Spotify")
}
precondition(SpotifyPlaybackCommand(rawValue: "quit") == nil)
// Codes independently read from Spotify.app/Contents/Resources/Spotify.sdef.
for (action, code): (String, UInt32) in [("playpause", 0x506c5073), ("next", 0x4e657874), ("previous", 0x50726576)] {
    let command = SpotifyPlaybackCommand(rawValue: action)!
    var sends = 0
    let result = command.send(to: target) { event, options, timeout in
        sends += 1
        precondition(event.eventClass == 0x73706679)
        precondition(event.eventID == code)
        precondition(event.attributeDescriptor(forKeyword: keyAddressAttr)?.data == target.data)
        precondition(options.contains(.waitForReply) && options.contains(.neverInteract))
        precondition(timeout > 0 && timeout <= 2)
        return NSAppleEventDescriptor()
    }
    precondition(sends == 1 && result["status"] as? String == "commandSent")
}
for (code, expected): (Int32, String) in [(-1743, "denied"), (-600, "notRunning"), (-1712, "error")] {
    var sends = 0
    let result = SpotifyPlaybackCommand.next.send(to: target) { _, _, _ in
        sends += 1
        let reply = NSAppleEventDescriptor.record()
        reply.setDescriptor(NSAppleEventDescriptor(int32: code), forKeyword: keyErrorNumber)
        return reply
    }
    precondition(sends == 1 && result["status"] as? String == expected)
}
var sends = 0
let result = SpotifyPlaybackCommand.playpause.send(to: target) { _, _, _ in
    sends += 1
    throw NSError(domain: NSOSStatusErrorDomain, code: -1712)
}
precondition(sends == 1 && result["status"] as? String == "error")
for volume in [0, 37, 100] {
    var writes = 0
    let result = SpotifyPlaybackCommand.setVolume.send(to: target, volume: volume) { event, options, timeout in
        writes += 1
        precondition(event.eventClass == 0x636f7265 && event.eventID == 0x73657464) // core/setd
        let property = event.paramDescriptor(forKeyword: keyDirectObject)!
        precondition(property.descriptorType == typeObjectSpecifier)
        precondition(property.paramDescriptor(forKeyword: AEKeyword(keyAEDesiredClass))?.typeCodeValue == typeProperty)
        precondition(property.paramDescriptor(forKeyword: AEKeyword(keyAEKeyForm))?.enumCodeValue == OSType(formPropertyID))
        precondition(property.paramDescriptor(forKeyword: AEKeyword(keyAEKeyData))?.typeCodeValue == 0x70566f6c) // pVol
        precondition(property.paramDescriptor(forKeyword: AEKeyword(keyAEContainer))?.descriptorType == typeNull)
        precondition(event.paramDescriptor(forKeyword: keyAEData)?.int32Value == Int32(volume))
        precondition(options.contains(.neverInteract) && timeout <= 2)
        return NSAppleEventDescriptor()
    }
    precondition(writes == 1 && result["status"] as? String == "commandSent")
}
for volume: Int? in [nil, -1, 101] {
    let result = SpotifyPlaybackCommand.setVolume.send(to: target, volume: volume) { _, _, _ in
        fatalError("Invalid volume must never send an event")
    }
    precondition(result["status"] as? String == "invalidAction")
}
print("native command checks passed")
`);
  await exec('/usr/bin/xcrun', ['swiftc', '-swift-version', '5',
    path.join(import.meta.dirname, 'desktop/SpotifyController.swift'), main, '-o', executable], { timeout: 30_000 });
  const { stdout } = await exec(executable, [], { timeout: 5_000 });
  assert.match(stdout, /native command checks passed/);
});

// Opt in with Spotify already running. This uses the actual macOS permission
// check, without requesting consent, launching Spotify, or changing playback.
test('native Spotify status returns instead of hanging during permission lookup', {
  skip: process.platform !== 'darwin' || process.env.CENTER_TEST_SPOTIFY_NATIVE !== '1',
}, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'center-spotify-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const main = path.join(directory, 'main.swift');
  const executable = path.join(directory, 'SpotifyProbe');
  await writeFile(main, `
import AppKit

let controller = SpotifyController()
for value: String? in [nil, "", "-1", "101", "1.5", "NaN", "50; quit()"] {
    var status: String?
    controller.request("setVolume", value: value) { result in status = result["status"] as? String }
    precondition(status == "invalidAction", "Invalid volume must be rejected before accessing Spotify")
}
guard !NSRunningApplication.runningApplications(withBundleIdentifier: "com.spotify.client").isEmpty else {
    print("notRunning")
    exit(0)
}
controller.request("status") { result in
    print(result["status"] as? String ?? "missingStatus")
    exit(0)
}
RunLoop.main.run()
`);
  await exec('/usr/bin/xcrun', ['swiftc', '-swift-version', '5',
    path.join(import.meta.dirname, 'desktop/SpotifyController.swift'), main, '-o', executable], { timeout: 30_000 });
  let stdout;
  try {
    ({ stdout } = await exec(executable, [], { timeout: 8_000, killSignal: 'SIGKILL' }));
  } catch (error) {
    assert.fail(error.killed ? 'Native Spotify status never replied within 8 seconds' : error.message);
  }
  if (stdout.trim() === 'notRunning') return t.skip('Open Spotify to exercise the permission lookup');
  // An authorized probe returns error because this bare test executable has no
  // bundled JXA resource. The regression is the missing native reply, not playback.
  assert.ok(['needsConnection', 'denied', 'error'].includes(stdout.trim()), `Unexpected status: ${stdout}`);
});
