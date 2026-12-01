import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// JXA's Application object is supplied by macOS; exercise the actual bundled
// script against a stand-in so tests never change the user's Spotify playback.
const source = readFileSync(new URL('./desktop/spotify.js', import.meta.url), 'utf8');
function player({ running = true, state = 'paused', track = true, position = 65.5, duration = 215000, volume = 42 } = {}) {
  const commands = [];
  const app = {
    running: () => running,
    playerState: () => state,
    playerPosition: () => position,
    get soundVolume() { return () => volume; },
    set soundVolume(value) { volume = value; commands.push(['setVolume', value]); },
    currentTrack: () => {
      if (!track) throw new Error('No current track');
      return { name: () => 'A "quoted" song', artist: () => 'Artist', album: () => 'Album',
        id: () => 'spotify:track:123', artworkUrl: () => 'https://i.scdn.co/image/cover', duration: () => duration };
    },
    playpause: () => commands.push('playpause'),
    nextTrack: () => commands.push('next'),
    previousTrack: () => commands.push('previous'),
  };
  const context = vm.createContext({ Application: identifier => {
    assert.equal(identifier, 'com.spotify.client');
    return app;
  } });
  vm.runInContext(source, context);
  return { commands, run: (action, value) => JSON.parse(context.run([action, value])) };
}

test('Spotify status reads metadata without starting or changing playback', () => {
  const spotify = player();
  const result = spotify.run('status');
  assert.equal(result.status, 'ready');
  assert.equal(result.playing, false);
  assert.equal(result.track.name, 'A "quoted" song');
  assert.equal(result.track.artwork, 'https://i.scdn.co/image/cover');
  assert.equal(result.position, 65.5);
  assert.equal(result.track.duration, 215);
  assert.equal(result.volume, 42);
  assert.deepEqual(spotify.commands, []);
});

test('Spotify volume changes accept only whole percentages and do not change playback', () => {
  for (const value of [0, 37, 100]) {
    const spotify = player();
    const result = spotify.run('setVolume', String(value));
    assert.equal(result.status, 'ready');
    assert.equal(result.volume, value);
    assert.deepEqual(spotify.commands, [['setVolume', value]]);
  }
});

test('invalid Spotify volumes are rejected before accessing the app', () => {
  const context = vm.createContext({ Application: () => { throw new Error('Must not access Spotify'); } });
  vm.runInContext(source, context);
  for (const value of [undefined, '', '-1', '101', '1.5', 'NaN', 'Infinity', '50; quit()', ' 50']) {
    assert.equal(JSON.parse(context.run(['setVolume', value])).status, 'invalidAction');
  }
});

test('unavailable Spotify timing or volume does not hide track metadata', () => {
  const result = player({ position: NaN, duration: Infinity, volume: NaN }).run('status');
  assert.equal(result.track.name, 'A "quoted" song');
  assert.equal(result.position, null);
  assert.equal(result.track.duration, null);
  assert.equal(result.volume, null);
});

test('Spotify script rejects unknown commands before accessing the app', () => {
  const context = vm.createContext({ Application: () => { throw new Error('Must not access Spotify'); } });
  vm.runInContext(source, context);
  assert.equal(JSON.parse(context.run(['quit'])).status, 'invalidAction');
});

test('Spotify does not launch or send transport commands when it is closed', () => {
  const spotify = player({ running: false });
  assert.equal(spotify.run('next').status, 'notRunning');
  assert.deepEqual(spotify.commands, []);
});

test('Spotify executes exactly the requested transport command and handles no track', () => {
  for (const action of ['playpause', 'previous', 'next']) {
    const spotify = player({ state: 'stopped', track: false });
    const result = spotify.run(action);
    assert.deepEqual(spotify.commands, [action]);
    assert.equal(result.status, 'ready');
    assert.equal(result.track, null);
  }
});
