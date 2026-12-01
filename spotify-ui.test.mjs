import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/spotify.js', import.meta.url), 'utf8');
const ready = (overrides = {}) => ({ status: 'ready', playing: true, position: 65, volume: 42,
  track: { name: 'Song', artist: 'Artist', album: 'Album', duration: 215 }, ...overrides });
const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

function player({ native = true } = {}) {
  let now = 0, id = 0;
  const timers = new Map(), elements = new Map(), calls = [];
  function element(name) {
    if (elements.has(name)) return elements.get(name);
    const listeners = new Map(), attributes = new Map();
    const node = {
      hidden: false, disabled: false, textContent: '', value: '', dataset: {},
      style: { setProperty() {} },
      getAttribute: key => attributes.get(key),
      setAttribute: (key, value) => attributes.set(key, String(value)),
      removeAttribute: key => attributes.delete(key),
      querySelector: key => element(`${name} ${key}`),
      closest: () => node.inertAncestor || null,
      addEventListener: (type, callback) => listeners.set(type, callback),
      emit: (type, event = {}) => listeners.get(type)?.({ target: node, ...event }),
      focus() { document.activeElement = node; },
      contains: target => target === node || name === '#spotifyVolumeControl' &&
        ['#spotifyVolume', '#spotifyVolumeSlider', '#spotifyVolumePanel'].some(key => elements.get(key) === target),
    };
    elements.set(name, node);
    return node;
  }
  const document = element('document');
  document.body = element('body');
  document.hidden = false;
  document.querySelector = element;
  const window = { webkit: { messageHandlers: { spotify: { postMessage: payload => new Promise(resolve => {
    calls.push({ payload: { ...payload }, resolve });
  }) } } } };
  if (!native) delete window.webkit;
  vm.runInNewContext(source, { window, document, URL, performance: { now: () => now },
    setTimeout: (callback, delay) => { timers.set(++id, { at: now + delay, callback }); return id; },
    clearTimeout: key => timers.delete(key),
  });
  return { window, document, calls, element,
    key(key, modifiers = {}) {
      let prevented = false;
      document.emit('keydown', { key, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false,
        preventDefault: () => { prevented = true; }, ...modifiers });
      return prevented;
    },
    async reply(index, state) { calls[index].resolve(state); await settle(); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const entry = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!entry) break;
        timers.delete(entry[0]); now = entry[1].at; entry[1].callback();
      }
      now = end;
    },
  };
}

test('song progress advances while playing, freezes while paused, and clamps to the duration', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  assert.equal(p.element('#spotifyElapsed').textContent, '1:05');
  assert.equal(p.element('#spotifyDuration').textContent, '3:35');
  p.advance(1000);
  assert.equal(p.element('#spotifyElapsed').textContent, '1:06');
  p.advance(500);
  await p.reply(1, ready({ playing: false }));
  p.advance(3000);
  assert.equal(p.element('#spotifyElapsed').textContent, '1:05');
  await p.reply(2, ready({ position: 214 }));
  p.advance(2000);
  assert.equal(p.element('#spotifyElapsed').textContent, '3:35');
  assert.equal(p.element('#spotifyProgress').value, 215);
});

test('a volume edit survives an in-flight status read and sends the selected value once', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  const slider = p.element('#spotifyVolumeSlider');
  p.advance(1500);
  slider.value = '25';
  slider.emit('input');
  slider.emit('change');
  assert.equal(p.calls.length, 3, 'volume bypasses the status read');
  await p.reply(1, ready());
  assert.equal(slider.value, '25');
  assert.equal(p.calls.length, 3);
  assert.deepEqual(p.calls[2].payload, { action: 'setVolume', value: '25' });
  assert.equal(p.element('#spotifyMessage').textContent, '', 'volume updates should be quiet');
  await p.reply(2, { status: 'commandSent' });
  assert.equal(slider.value, '25');
  assert.equal(p.element('#spotifyVolumeValue').textContent, '25%');
  assert.equal(p.calls.length, 3);
});

test('the inline volume control leaves Escape to page navigation and progress continues off-page', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  let prevented = false;
  p.document.emit('keydown', { key: 'Escape', preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  p.window.centerSpotifySetVisible(false);
  p.advance(5000);
  assert.equal(p.calls.length, 2);
  assert.deepEqual(p.calls[1].payload, { action: 'status' });
  assert.equal(p.element('#spotifyMiniElapsed').textContent, '1:08');
});

test('Spotify preloads and refreshes the next song before the player page is opened', async () => {
  const p = player();
  assert.equal(p.calls.length, 1, 'status must load on startup, before visiting green');
  assert.deepEqual(p.calls[0].payload, { action: 'status' });
  await p.reply(0, ready());
  p.advance(1500);
  assert.equal(p.calls.length, 2);
  await p.reply(1, ready({ track: { name: 'Next song', album: 'Next album', duration: 180,
    artwork: 'https://i.scdn.co/image/next' }, position: 8, volume: 60 }));
  assert.equal(p.element('#spotifyTrack').textContent, 'Next song');
  assert.equal(p.element('#spotifyArtwork').src, 'https://i.scdn.co/image/next');
  assert.equal(p.element('#spotifyVolumeValue').textContent, '60%');
  p.window.centerSpotifySetVisible(true);
  assert.equal(p.element('#spotifyTrack').textContent, 'Next song', 'opening shows the refreshed state before the new reply');
  assert.equal(p.element('#spotifyElapsed').textContent, '0:08');
});

test('background status reads finish and keep polling without overlap across visibility changes', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  p.window.centerSpotifySetVisible(false);
  p.document.hidden = true;
  p.document.emit('visibilitychange');
  p.advance(10000);
  assert.equal(p.calls.length, 1, 'slow native reads must not overlap');
  await p.reply(0, ready({ volume: 17 }));
  assert.equal(p.element('#spotifyVolumeValue').textContent, '17%');
  p.advance(1500);
  assert.equal(p.calls.length, 2, 'status should refresh even with the web view hidden');
  p.document.hidden = false;
  p.document.emit('visibilitychange');
  p.window.centerSpotifySetVisible(true);
  assert.equal(p.calls.length, 2, 'returning during a read must reuse that request');
  await p.reply(1, ready({ volume: 23 }));
  assert.equal(p.element('#spotifyVolumeValue').textContent, '23%');
});

test('background polling rechecks unavailable Spotify without requesting connection', async () => {
  const p = player();
  assert.equal(p.calls.length, 1);
  await p.reply(0, { status: 'needsConnection' });
  p.advance(5000);
  assert.equal(p.calls.length, 2);
  assert.deepEqual(p.calls.map(call => call.payload.action), ['status', 'status']);
  await p.reply(1, ready());
  assert.equal(p.element('#spotifyTrack').textContent, 'Song');
});

test('a committed mini-player action finishes and polling continues when Center is hidden', async () => {
  const p = player();
  await p.reply(0, ready());
  p.advance(1500);
  p.element('#spotifyMiniNext').emit('click');
  p.document.hidden = true;
  p.document.emit('visibilitychange');
  await p.reply(1, ready());
  assert.equal(p.calls.length, 3);
  assert.deepEqual(p.calls[2].payload, { action: 'next' });
  await p.reply(2, { status: 'commandSent' });
  p.advance(1500);
  assert.deepEqual(p.calls[3].payload, { action: 'status' });
});

test('browser fallback does not poll a missing native bridge', () => {
  const p = player({ native: false });
  p.advance(20000);
  p.window.centerSpotifySetVisible(true);
  assert.equal(p.calls.length, 0);
  assert.equal(p.element('#spotifyTrack').textContent, 'Your music, on your Mac.');
});

test('playback commands are quiet while explicit connection still shows progress', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  p.element('#spotifyNext').emit('click');
  assert.deepEqual(p.calls[1].payload, { action: 'next' });
  assert.equal(p.element('#spotifyMessage').textContent, '');
  await p.reply(1, { status: 'needsConnection' });
  p.element('#spotifyConnect').emit('click');
  assert.deepEqual(p.calls[2].payload, { action: 'connect' });
  assert.equal(p.element('#spotifyMessage').textContent, 'Connecting to Spotify…');
});

test('Command-Up and Command-Down change Spotify volume by five percentage points', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  assert.equal(p.key('ArrowDown'), true);
  assert.deepEqual(p.calls[1].payload, { action: 'setVolume', value: '37' });
  assert.equal(p.element('#spotifyVolumeValue').textContent, '37%');
  await p.reply(1, { status: 'commandSent' });
  assert.equal(p.key('ArrowUp'), true);
  assert.deepEqual(p.calls[2].payload, { action: 'setVolume', value: '42' });
  assert.equal(p.element('#spotifyMessage').textContent, '');
});

test('rapid volume shortcuts accumulate before the native reply without overlapping requests', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  p.key('ArrowUp');
  p.key('ArrowUp', { repeat: true });
  p.key('ArrowUp', { repeat: true });
  assert.equal(p.calls.length, 2);
  assert.equal(p.element('#spotifyVolumeValue').textContent, '57%');
  await p.reply(1, { status: 'commandSent' });
  assert.equal(p.calls.length, 3);
  assert.deepEqual(p.calls[2].payload, { action: 'setVolume', value: '57' });
  assert.equal(p.element('#spotifyVolumeValue').textContent, '57%');
});

test('volume shortcuts clamp to 0–100 and do not send redundant changes at the limits', async () => {
  for (const [volume, key, target] of [[97, 'ArrowUp', '100'], [3, 'ArrowDown', '0']]) {
    const p = player();
    p.window.centerSpotifySetVisible(true);
    await p.reply(0, ready({ volume }));
    assert.equal(p.key(key), true);
    assert.deepEqual(p.calls[1].payload, { action: 'setVolume', value: target });
    assert.equal(p.key(key), true);
    await p.reply(1, { status: 'commandSent' });
    assert.equal(p.calls.length, 2);
  }
});

test('volume shortcuts leave other pages, dialogs, and unrelated key combinations alone', async () => {
  const p = player();
  await p.reply(0, ready());
  assert.equal(p.key('ArrowUp'), false, 'Home must not change Spotify volume');
  p.window.centerSpotifySetVisible(true);
  await p.reply(1, ready());
  for (const modifiers of [{ metaKey: false }, { ctrlKey: true }, { altKey: true }, { shiftKey: true },
    { isComposing: true }, { defaultPrevented: true }]) {
    assert.equal(p.key('ArrowUp', modifiers), false);
  }
  p.element('#shortcutDialog').open = true;
  assert.equal(p.key('ArrowDown'), false);
  p.element('#shortcutDialog').open = false;
  p.element('#spotifyPage').inertAncestor = {};
  assert.equal(p.key('ArrowDown'), false);
  p.element('#spotifyPage').inertAncestor = null;
  p.document.hidden = true;
  assert.equal(p.key('ArrowUp'), false);
  assert.equal(p.calls.length, 2);
});

test('the mini player is visible off the Spotify page and shares current track and playback state', async () => {
  const p = player();
  await p.reply(0, ready());
  assert.equal(p.element('#spotifyMini').hidden, false);
  assert.equal(p.element('#spotifyMiniTrack').textContent, 'Song');
  assert.equal(p.element('#spotifyMiniArtist').textContent, 'Artist');
  assert.equal(p.element('#spotifyMiniElapsed').textContent, '1:05');
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Pause Spotify');
  p.element('#spotifyMiniPlay').emit('click');
  assert.deepEqual(p.calls[1].payload, { action: 'playpause' });
  await p.reply(1, { status: 'commandSent' });
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
  p.window.centerSpotifySetVisible(true);
  assert.equal(p.element('#spotifyMini').hidden, false, 'the bar stays rendered for the slide');
  assert.equal(p.element('#spotifyMini').inert, true, 'offscreen controls must not take focus');
  assert.equal(p.element('#spotifyMini').getAttribute('aria-hidden'), 'true');
  p.window.centerSpotifySetVisible(false);
  assert.equal(p.element('#spotifyMini').hidden, false);
  assert.equal(p.element('#spotifyMini').inert, false);
  assert.equal(p.element('#spotifyMini').getAttribute('aria-hidden'), 'false');
});

test('mini-player volume stays synchronized and survives navigation during a pending read', async () => {
  const p = player();
  await p.reply(0, ready());
  p.advance(1500);
  const slider = p.element('#spotifyMiniVolumeSlider');
  slider.value = '27';
  slider.emit('input');
  slider.emit('change');
  assert.equal(p.element('#spotifyVolumeSlider').value, '27');
  p.window.centerSpotifySetVisible(true);
  await p.reply(1, ready());
  assert.deepEqual(p.calls[2].payload, { action: 'setVolume', value: '27' });
  await p.reply(2, { status: 'commandSent' });
  assert.equal(p.element('#spotifyVolumeValue').textContent, '27%');
  assert.equal(slider.value, '27');
});

test('mini-player mute restores the previous audible volume', async () => {
  const p = player();
  await p.reply(0, ready({ volume: 35 }));
  p.element('#spotifyMiniVolume').emit('click');
  assert.equal(p.calls.length, 2);
  assert.deepEqual(p.calls[1].payload, { action: 'setVolume', value: '0' });
  await p.reply(1, { status: 'commandSent' });
  assert.equal(p.element('#spotifyMiniVolume').getAttribute('aria-label'), 'Unmute Spotify');
  p.element('#spotifyMiniVolume').emit('click');
  assert.deepEqual(p.calls[2].payload, { action: 'setVolume', value: '35' });
});

test('an unavailable mini player explains how to connect and disables its controls', async () => {
  const p = player();
  await p.reply(0, { status: 'needsConnection' });
  assert.equal(p.element('#spotifyMini').hidden, false);
  assert.equal(p.element('#spotifyMiniTrack').textContent, 'Connect Spotify');
  for (const id of ['Play', 'Previous', 'Next', 'Volume', 'VolumeSlider']) {
    assert.equal(p.element(`#spotifyMini${id}`).disabled, true);
  }
});

test('pause bypasses an outstanding read and stale replies cannot undo immediate feedback', async () => {
  const p = player();
  await p.reply(0, ready());
  p.advance(1500);
  p.element('#spotifyMiniPlay').emit('click');
  assert.deepEqual(p.calls[2]?.payload, { action: 'playpause' }, 'send before the status read finishes');
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
  assert.equal(p.element('#spotifyPlay').disabled, false, 'another deliberate click remains possible');
  await p.reply(2, { status: 'commandSent' });
  await p.reply(1, ready({ playing: true }));
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
  p.advance(300);
  assert.deepEqual(p.calls[3]?.payload, { action: 'status' });
  await p.reply(3, ready({ playing: false }));
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
});

test('rapid transport clicks are delivered once in order without intervening metadata reads', async () => {
  const p = player();
  await p.reply(0, ready());
  for (const id of ['Next', 'Next', 'Previous', 'Play', 'Play']) p.element(`#spotifyMini${id}`).emit('click');
  assert.equal(p.calls.length, 2, 'transport commands themselves remain serialized');
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Pause Spotify', 'two toggles cancel their displayed intent');
  for (let i = 1; i <= 5; i++) {
    assert.ok(p.calls[i], `queued click ${i} must be delivered`);
    await p.reply(i, { status: 'commandSent' });
  }
  assert.deepEqual(p.calls.map(call => call.payload.action), ['status', 'next', 'next', 'previous', 'playpause', 'playpause']);
  p.advance(300);
  assert.deepEqual(p.calls[6]?.payload, { action: 'status' });
});

test('a failed transport command clears queued clicks and is never retried', async () => {
  const p = player();
  await p.reply(0, ready());
  p.advance(1500);
  p.element('#spotifyMiniPlay').emit('click');
  p.element('#spotifyMiniNext').emit('click');
  assert.deepEqual(p.calls[2]?.payload, { action: 'playpause' });
  await p.reply(2, { status: 'denied' });
  await p.reply(1, ready());
  assert.equal(p.element('#spotifyMiniPlay').disabled, true);
  assert.equal(p.element('#spotifyMiniTrack').textContent, 'Allow Spotify access');
  p.advance(5000);
  assert.deepEqual(p.calls.map(call => call.payload.action), ['status', 'status', 'playpause', 'status']);
  await p.reply(3, ready({ playing: true }));
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Pause Spotify');
});

test('a skip refreshes again promptly when Spotify initially returns the old track', async () => {
  const p = player();
  await p.reply(0, ready());
  p.element('#spotifyMiniNext').emit('click');
  await p.reply(1, { status: 'commandSent' });
  p.advance(300);
  assert.deepEqual(p.calls[2]?.payload, { action: 'status' });
  await p.reply(2, ready());
  p.advance(400);
  assert.deepEqual(p.calls[3]?.payload, { action: 'status' });
  await p.reply(3, ready({ track: { name: 'Next song', duration: 180 } }));
  assert.equal(p.element('#spotifyMiniTrack').textContent, 'Next song');
});

test('pause feedback survives the first post-command snapshot while Spotify settles', async () => {
  const p = player();
  await p.reply(0, ready());
  p.element('#spotifyMiniPlay').emit('click');
  await p.reply(1, { status: 'commandSent' });
  p.advance(100);
  await p.reply(2, ready({ playing: true }));
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
  p.advance(300);
  await p.reply(3, ready({ playing: true }));
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Pause Spotify', 'eventually accept observed state if the intent did not take effect');
});

test('a volume reply overlapping playback retains its value without reverting playback intent', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  p.key('ArrowDown');
  p.element('#spotifyMiniPlay').emit('click');
  assert.deepEqual(p.calls[2]?.payload, { action: 'playpause' });
  await p.reply(1, { status: 'commandSent' });
  assert.equal(p.element('#spotifyVolumeValue').textContent, '37%');
  assert.equal(p.element('#spotifyMiniPlay').getAttribute('aria-label'), 'Play Spotify');
  p.key('ArrowDown');
  assert.deepEqual(p.calls[3]?.payload, { action: 'setVolume', value: '32' });
});

test('a playback failure does not cancel an independently committed volume change', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready());
  p.advance(1500);
  p.key('ArrowDown');
  p.element('#spotifyMiniPlay').emit('click');
  assert.deepEqual(p.calls[2]?.payload, { action: 'setVolume', value: '37' });
  await p.reply(3, { status: 'error' });
  await p.reply(1, ready());
  await p.reply(2, { status: 'commandSent' });
  p.advance(5000);
  assert.deepEqual(p.calls[4]?.payload, { action: 'status' });
  await p.reply(4, ready({ volume: 37 }));
  assert.equal(p.element('#spotifyVolumeValue').textContent, '37%');
});

test('slider input sends volume before release and bypasses an outstanding status read', async () => {
  const p = player();
  await p.reply(0, ready());
  p.advance(1500);
  const slider = p.element('#spotifyMiniVolumeSlider');
  slider.value = '30';
  slider.emit('input');
  assert.deepEqual(p.calls[2]?.payload, { action: 'setVolume', value: '30' });
  await p.reply(2, { status: 'commandSent' });
  await p.reply(1, ready({ volume: 42 }));
  assert.equal(slider.value, '30', 'old reads cannot reset the draft after native acknowledgement');
  slider.emit('change');
  assert.equal(p.calls.length, 3, 'release does not duplicate an already sent value');
  p.advance(300);
  await p.reply(3, ready({ volume: 29 }));
  assert.equal(slider.value, '30', 'allow one settling read');
  p.advance(300);
  await p.reply(4, ready({ volume: 29 }));
  assert.equal(slider.value, '29', 'settle on Spotify rounding after the follow-up');
});

test('dragging coalesces values and release flushes the latest value across navigation', async () => {
  const p = player();
  await p.reply(0, ready());
  const slider = p.element('#spotifyMiniVolumeSlider');
  for (const value of ['30', '25', '20']) { slider.value = value; slider.emit('input'); }
  assert.deepEqual(p.calls[1]?.payload, { action: 'setVolume', value: '30' });
  assert.equal(p.calls.length, 2, 'only one volume write may be in flight');
  await p.reply(1, { status: 'commandSent' });
  p.advance(49);
  assert.equal(p.calls.length, 2, 'continuous dragging is rate limited');
  slider.value = '17';
  slider.emit('input');
  slider.emit('change');
  assert.deepEqual(p.calls[2]?.payload, { action: 'setVolume', value: '17' }, 'release flushes the latest value immediately');
  p.window.centerSpotifySetVisible(true);
  p.document.hidden = true;
  p.document.emit('visibilitychange');
  await p.reply(2, { status: 'commandSent' });
  assert.equal(p.element('#spotifyVolumeSlider').value, '17');
  assert.equal(p.calls.filter(call => call.payload.action === 'setVolume').length, 2);
});

test('a volume failure clears unsent volume targets without retrying or replaying playback', async () => {
  const p = player();
  await p.reply(0, ready());
  const slider = p.element('#spotifyMiniVolumeSlider');
  slider.value = '30'; slider.emit('input');
  slider.value = '20'; slider.emit('input');
  assert.ok(p.calls[1]);
  await p.reply(1, { status: 'denied' });
  p.advance(5000);
  assert.deepEqual(p.calls.map(call => call.payload.action), ['status', 'setVolume', 'status']);
  assert.equal(slider.disabled, true);
  await p.reply(2, ready({ volume: 42 }));
  assert.equal(slider.value, '42');
});

test('the full-page speaker mutes and restores volume just like the mini-player', async () => {
  const p = player();
  p.window.centerSpotifySetVisible(true);
  await p.reply(0, ready({ volume: 35 }));
  p.element('#spotifyVolume').emit('click');
  assert.deepEqual(p.calls[1]?.payload, { action: 'setVolume', value: '0' });
  assert.equal(p.element('#spotifyVolumeSlider').value, '0');
  await p.reply(1, { status: 'commandSent' });
  p.element('#spotifyVolume').emit('click');
  assert.deepEqual(p.calls[2]?.payload, { action: 'setVolume', value: '35' });
  assert.equal(p.element('#spotifyMiniVolumeSlider').value, '35');
});

test('releasing an already sent volume does not bypass the next drag throttle', async () => {
  const p = player();
  await p.reply(0, ready());
  const slider = p.element('#spotifyMiniVolumeSlider');
  slider.value = '30'; slider.emit('input');
  await p.reply(1, { status: 'commandSent' });
  slider.emit('change');
  slider.value = '25'; slider.emit('input');
  assert.equal(p.calls.length, 2);
  p.advance(50);
  assert.deepEqual(p.calls[2]?.payload, { action: 'setVolume', value: '25' });
});
