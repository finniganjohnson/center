import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// This exercises the actual server without connecting it to the user's agent sessions.
test('desktop server chooses a free port and exits when its owning app disconnects', async t => {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: import.meta.dirname,
    env: { ...process.env, PORT: '0', CALL_LIGHT_DESKTOP: '1',
      CODEX_IPC_SOCKET: '/tmp/call-light-test-no-socket', CLAUDE_BIN: '/usr/bin/false' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const ready = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Missing desktop readiness message. Output: ${output}; errors: ${stderr}`)), 2000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.stdout.on('data', chunk => {
      output += chunk;
      const line = output.split('\n').find(line => line.startsWith('CALL_LIGHT_READY '));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line.slice('CALL_LIGHT_READY '.length))); }
    });
  });
  const url = new URL(ready.url);
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(Number(url.port) > 0, 'the reported port must be the actual allocated port');
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Center/);
  const brand = await fetch(new URL('/brand/center-mark.png', url));
  assert.equal(brand.status, 200);
  assert.equal(brand.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await brand.arrayBuffer()).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  for (const icon of ['volume-high', 'volume-low', 'volume-xmark']) {
    const asset = await fetch(new URL(`/icons/${icon}.svg`, url));
    assert.equal(asset.status, 200, `${icon} must be served to the Spotify player`);
    assert.equal(asset.headers.get('content-type'), 'image/svg+xml');
    assert.match(await asset.text(), /<svg /);
  }
  const state = await fetch(new URL('/api/state', url));
  assert.equal(state.status, 200);
  assert.ok(Array.isArray((await state.json()).threads));
  const foreignAction = await fetch(new URL('/api/open?key=unknown', url), {
    method: 'POST', headers: { Origin: 'https://example.com' },
  });
  assert.equal(foreignAction.status, 403);
  // Leave a live stream open: quitting must close it, not hang on an HTTP connection.
  const stream = await fetch(new URL('/events', url));
  assert.equal(stream.status, 200);
  child.stdin.end();
  const timeout = new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Backend outlived its desktop owner')), 4000);
    timer.unref();
    exited.finally(() => clearTimeout(timer));
  });
  const [code] = await Promise.race([exited, timeout]);
  assert.equal(code, 0);
  await stream.body.cancel();
});
