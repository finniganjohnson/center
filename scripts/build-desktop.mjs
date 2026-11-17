import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile, chmod, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('The desktop build requires macOS and Xcode command-line tools.');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.join(root, 'build');
const app = path.join(build, 'Call Light.app');
const contents = path.join(app, 'Contents');
const resources = path.join(contents, 'Resources');
const executable = path.join(contents, 'MacOS');
const identifier = 'dev.calllight.desktop';
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' });

async function removeGeneratedApp(target) {
  try { await access(target); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const plist = await readFile(path.join(target, 'Contents/Info.plist'), 'utf8');
  if (!plist.includes(`<string>${identifier}</string>`)) throw new Error(`Refusing to replace an unrecognized app: ${target}`);
  // The source project lives outside the generated bundle and can rebuild it.
  await rm(target, { recursive: true });
}

await mkdir(build, { recursive: true });
await removeGeneratedApp(app);
await mkdir(executable, { recursive: true });
await mkdir(path.join(resources, 'app'), { recursive: true });
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${identifier}</string>
  <key>CFBundleName</key><string>Call Light</string>
  <key>CFBundleDisplayName</key><string>Call Light</string>
  <key>CFBundleExecutable</key><string>CallLight</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.2.0</string>
  <key>CFBundleVersion</key><string>2</string>
  <key>CFBundleIconFile</key><string>CallLight</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
`;
await writeFile(path.join(contents, 'Info.plist'), plist);
for (const file of ['server.mjs', 'claude.mjs', 'state.mjs', 'package.json', 'public']) {
  await cp(path.join(root, file), path.join(resources, 'app', file), { recursive: true });
}
// Node from the local installation is bundled so Finder launches do not need a shell PATH.
await cp(process.execPath, path.join(executable, 'node'));
await chmod(path.join(executable, 'node'), 0o755);
const licensePath = process.env.NODE_LICENSE || path.resolve(process.execPath, '../../LICENSE');
const license = await readFile(licensePath);
await writeFile(path.join(resources, 'Node-LICENSE.txt'), license);
const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`;
run('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-O', '-target', target,
  '-framework', 'AppKit', '-framework', 'WebKit', 'desktop/CallLight.swift', '-o', path.join(executable, 'CallLight')]);
const iconset = path.join(build, 'CallLight.iconset');
await mkdir(iconset, { recursive: true });
run('/usr/bin/xcrun', ['swift', 'desktop/BuildIcon.swift', path.join(root, 'public/icons/bell.svg'), iconset]);
run('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(resources, 'CallLight.icns')]);
run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', path.join(executable, 'node')]);
run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app]);
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
console.log(`Built: ${app}`);

if (process.argv.includes('--install')) {
  const destination = path.join(os.homedir(), 'Applications', 'Call Light.app');
  const processes = execFileSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8' });
  if (processes.split('\n').some(line => line.trim() === path.join(destination, 'Contents/MacOS/CallLight'))) {
    throw new Error('Quit Call Light before installing an update.');
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await removeGeneratedApp(destination);
  await cp(app, destination, { recursive: true });
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', destination]);
  console.log(`Installed: ${destination}`);
}
