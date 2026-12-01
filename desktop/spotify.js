// Bundled JXA program. Only these fixed commands can reach Spotify; no user text
// is ever evaluated as script. Status does not launch Spotify or start playback.
function run(argv) {
  var action = argv[0];
  if (['status', 'playpause', 'previous', 'next', 'setVolume'].indexOf(action) === -1) {
    return JSON.stringify({ status: 'invalidAction' });
  }
  if (action === 'setVolume' && (typeof argv[1] !== 'string' || !/^\d{1,3}$/.test(argv[1]) || Number(argv[1]) > 100)) {
    return JSON.stringify({ status: 'invalidAction' });
  }
  function readNumber(read, scale) {
    try {
      var value = read();
      return typeof value === 'number' && isFinite(value) && value >= 0 ? value / (scale || 1) : null;
    } catch (_) { return null; }
  }
  try {
    var spotify = Application('com.spotify.client');
    if (!spotify.running()) return JSON.stringify({ status: 'notRunning' });
    if (action === 'playpause') spotify.playpause();
    if (action === 'previous') spotify.previousTrack();
    if (action === 'next') spotify.nextTrack();
    if (action === 'setVolume') spotify.soundVolume = Number(argv[1]);
    var playing = spotify.playerState() === 'playing';
    var position = readNumber(function () { return spotify.playerPosition(); });
    var volume = readNumber(function () { return spotify.soundVolume(); });
    var track = null;
    try {
      var current = spotify.currentTrack();
      var name = String(current.name() || '').slice(0, 1000);
      if (name) track = {
        name: name,
        artist: String(current.artist() || '').slice(0, 1000),
        album: String(current.album() || '').slice(0, 1000),
        id: String(current.id() || '').slice(0, 200),
        artwork: String(current.artworkUrl() || '').slice(0, 2048),
        // Spotify returns milliseconds here, despite its dictionary saying seconds.
        duration: readNumber(function () { return current.duration(); }, 1000),
      };
    } catch (_) { /* Spotify can have no active track while it is open. */ }
    return JSON.stringify({ status: 'ready', playing: playing, track: track, position: position, volume: volume });
  } catch (error) {
    return JSON.stringify({ status: error.errorNumber === -1743 ? 'denied' : 'error' });
  }
}
