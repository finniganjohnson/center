(() => {
  const bridge = window.webkit?.messageHandlers?.spotify;
  const section = document.querySelector('#spotifyPage');
  const artwork = document.querySelector('#spotifyArtwork');
  const placeholder = document.querySelector('#spotifyArtworkPlaceholder');
  const status = document.querySelector('#spotifyStatus');
  const title = document.querySelector('#spotifyTrack');
  const artist = document.querySelector('#spotifyArtist');
  const album = document.querySelector('#spotifyAlbum');
  const message = document.querySelector('#spotifyMessage');
  const connect = document.querySelector('#spotifyConnect');
  const open = document.querySelector('#spotifyOpen');
  const controls = document.querySelector('#spotifyControls');
  const play = document.querySelector('#spotifyPlay');
  const previous = document.querySelector('#spotifyPrevious');
  const next = document.querySelector('#spotifyNext');
  const timeline = document.querySelector('#spotifyTimeline');
  const progress = document.querySelector('#spotifyProgress');
  const elapsed = document.querySelector('#spotifyElapsed');
  const duration = document.querySelector('#spotifyDuration');
  const volumeButton = document.querySelector('#spotifyVolume');
  const volumeSlider = document.querySelector('#spotifyVolumeSlider');
  const volumeValue = document.querySelector('#spotifyVolumeValue');
  const mini = document.querySelector('#spotifyMini');
  const miniArtwork = document.querySelector('#spotifyMiniArtwork');
  const miniPlaceholder = document.querySelector('#spotifyMiniArtworkPlaceholder');
  const miniTrack = document.querySelector('#spotifyMiniTrack');
  const miniArtist = document.querySelector('#spotifyMiniArtist');
  const miniPlay = document.querySelector('#spotifyMiniPlay');
  const miniPrevious = document.querySelector('#spotifyMiniPrevious');
  const miniNext = document.querySelector('#spotifyMiniNext');
  const miniTimeline = document.querySelector('#spotifyMiniTimeline');
  const miniProgress = document.querySelector('#spotifyMiniProgress');
  const miniElapsed = document.querySelector('#spotifyMiniElapsed');
  const miniDuration = document.querySelector('#spotifyMiniDuration');
  const miniVolume = document.querySelector('#spotifyMiniVolume');
  const miniVolumeSlider = document.querySelector('#spotifyMiniVolumeSlider');
  let active = false, inFlight = false, pendingAction, timer, lastState;
  let actionPending = false;
  let progressTimer, observedAt = 0;
  let lastAudibleVolume = 50;
  const playbackQueue = [];
  let playbackInFlight = false, playbackRevision = 0, quickReads = 0;
  let expectedPlaying;
  let volumeInFlight = false, pendingVolume, volumeTimer, volumeUrgent = false;
  let lastVolumeSentAt = -Infinity, expectedVolume;

  function timeLabel(seconds) {
    if (!Number.isFinite(seconds)) return '–:––';
    const whole = Math.max(0, Math.floor(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  }

  function renderProgress() {
    clearTimeout(progressTimer);
    const total = lastState?.track?.duration;
    const available = lastState?.status === 'ready' && Number.isFinite(total) && total > 0;
    timeline.hidden = miniTimeline.hidden = !available;
    if (!available) return;
    // Interpolate between native reads; stop extrapolating if a read stalls.
    const extra = lastState.playing ? Math.min(3, Math.max(0, performance.now() - observedAt) / 1000) : 0;
    const position = Number.isFinite(lastState.position) ? Math.min(total, Math.max(0, lastState.position + extra)) : null;
    for (const bar of [progress, miniProgress]) {
      bar.max = total;
      bar.value = position ?? 0;
      bar.setAttribute('aria-valuetext', `${timeLabel(position)} of ${timeLabel(total)}`);
    }
    elapsed.textContent = miniElapsed.textContent = timeLabel(position);
    duration.textContent = miniDuration.textContent = timeLabel(total);
    if (!document.hidden && lastState.playing) progressTimer = setTimeout(renderProgress, 250);
  }

  function renderVolume(value) {
    const percent = Math.round(Math.max(0, Math.min(100, value)));
    if (percent > 0) lastAudibleVolume = percent;
    for (const slider of [volumeSlider, miniVolumeSlider]) {
      slider.value = String(percent);
      slider.setAttribute('aria-valuetext', `${percent}%`);
    }
    volumeValue.textContent = `${percent}%`;
    volumeButton.setAttribute('aria-label', percent === 0 ? 'Unmute Spotify' : 'Mute Spotify');
    miniVolume.setAttribute('aria-label', percent === 0 ? 'Unmute Spotify' : 'Mute Spotify');
    for (const button of [volumeButton, miniVolume]) {
      button.querySelector('img').src = `/icons/volume-${percent === 0 ? 'xmark' : percent < 50 ? 'low' : 'high'}.svg`;
    }
  }

  function safeArtwork(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'i.scdn.co' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  function render(state) {
    lastState = state;
    const ready = state.status === 'ready';
    const track = ready ? state.track : null;
    const image = safeArtwork(track?.artwork);
    for (const cover of [artwork, miniArtwork]) {
      if (image && cover.getAttribute('src') !== image) cover.src = image;
      if (!image) cover.removeAttribute('src');
      cover.hidden = !image;
    }
    placeholder.hidden = miniPlaceholder.hidden = Boolean(image);
    artwork.alt = track?.album ? `${track.album} album artwork` : 'Album artwork';
    section.dataset.connected = String(ready);
    album.hidden = !track?.album;
    album.textContent = track?.album || '';
    controls.hidden = !ready;
    renderProgress();
    const hasVolume = ready && Number.isFinite(state.volume) && state.volume >= 0 && state.volume <= 100;
    volumeButton.disabled = volumeSlider.disabled = miniVolume.disabled = miniVolumeSlider.disabled = !hasVolume;
    if (hasVolume) renderVolume(state.volume);
    open.hidden = !bridge;
    open.disabled = actionPending || state.status === 'notInstalled';
    connect.hidden = !bridge || ready || state.status === 'notInstalled';
    connect.disabled = actionPending;
    connect.textContent = state.status === 'notRunning' ? 'Open Spotify' : state.status === 'denied' || state.status === 'error' ? 'Try again' : 'Connect Spotify';
    previous.disabled = next.disabled = miniPrevious.disabled = miniNext.disabled = !track;
    play.disabled = miniPlay.disabled = !ready;
    for (const button of [play, miniPlay]) {
      button.setAttribute('aria-label', state.playing ? 'Pause Spotify' : 'Play Spotify');
      button.querySelector('img').src = state.playing ? '/icons/pause.svg' : '/icons/play.svg';
    }
    message.textContent = '';
    if (ready) {
      status.textContent = state.playing ? 'Now playing' : track ? 'Paused' : 'Ready to play';
      title.textContent = track?.name || 'Find your next listen.';
      artist.textContent = track?.artist || 'Choose something in Spotify, then make yourself at home.';
      miniTrack.textContent = track?.name || 'Spotify';
      miniArtist.textContent = track?.artist || 'Choose something in Spotify';
      return;
    }
    status.textContent = 'Spotify';
    const copy = {
      unsupported: ['Your music, on your Mac.', 'Open the Center Mac app to connect Spotify and control playback.'],
      needsConnection: ['Bring your music in.', 'Connect Spotify to see what’s playing and keep the controls close.'],
      notRunning: ['Spotify is taking a break.', 'Open Spotify on this Mac to pick up where you left off.'],
      notInstalled: ['Make room for music.', 'Install the Spotify Mac app, then come back to connect it.'],
      denied: ['Allow access to Spotify.', 'Enable Center → Spotify in System Settings → Privacy & Security → Automation, then try again.'],
      error: ['Spotify is out of reach.', 'Check that Spotify is responding, then try again.'],
    };
    const [heading, detail] = copy[state.status] || copy.needsConnection;
    title.textContent = heading;
    artist.textContent = detail;
    miniTrack.textContent = { unsupported: 'Spotify for Mac', needsConnection: 'Connect Spotify',
      notRunning: 'Open Spotify', notInstalled: 'Spotify is not installed', denied: 'Allow Spotify access',
      error: 'Spotify is unavailable' }[state.status] || 'Spotify';
    miniArtist.textContent = 'Open the player to connect';
  }

  artwork.addEventListener('error', () => { artwork.hidden = true; placeholder.hidden = false; });
  miniArtwork.addEventListener('error', () => { miniArtwork.hidden = true; miniPlaceholder.hidden = false; });

  function controlsPending() {
    return playbackInFlight || volumeInFlight || pendingVolume !== undefined;
  }

  function refreshAfterCommands() {
    if (controlsPending()) return;
    // Spotify may acknowledge before its reported state settles. Read twice,
    // without ever automatically retrying a playback or volume command.
    quickReads = lastState.status === 'ready' ? 2 : 0;
    clearTimeout(timer);
    timer = setTimeout(() => request(), quickReads ? 50 : 5000);
  }

  function enqueueVolume(value, continuous = false) {
    const target = Number(value);
    if (lastState?.status !== 'ready' || volumeSlider.disabled ||
        !Number.isInteger(target) || target < 0 || target > 100) return;
    if (target !== lastState.volume) {
      playbackRevision++;
      clearTimeout(timer);
      pendingVolume = target;
      expectedVolume = target;
      lastState = { ...lastState, volume: target };
      render(lastState);
    }
    if (!continuous && pendingVolume !== undefined) volumeUrgent = true;
    sendVolume();
  }

  async function sendVolume() {
    if (volumeInFlight || pendingVolume === undefined) return;
    clearTimeout(volumeTimer);
    const delay = volumeUrgent ? 0 : Math.max(0, 50 - (performance.now() - lastVolumeSentAt));
    if (delay > 0) { volumeTimer = setTimeout(sendVolume, delay); return; }
    const value = pendingVolume;
    pendingVolume = undefined;
    volumeUrgent = false;
    volumeInFlight = true;
    lastVolumeSentAt = performance.now();
    try {
      const reply = await bridge.postMessage({ action: 'setVolume', value: String(value) });
      if (reply?.status !== 'commandSent') {
        pendingVolume = undefined;
        expectedVolume = undefined;
        lastState = reply || { status: 'error' };
      }
    } catch {
      pendingVolume = undefined;
      expectedVolume = undefined;
      lastState = { status: 'error' };
    } finally {
      volumeInFlight = false;
      render(lastState);
      if (pendingVolume !== undefined) sendVolume();
      else refreshAfterCommands();
    }
  }

  function enqueuePlayback(action) {
    if (lastState?.status !== 'ready') return;
    playbackRevision++;
    clearTimeout(timer);
    playbackQueue.push(action);
    if (action === 'playpause') {
      // Freeze progress at the displayed position when pausing. Each click toggles
      // the latest intent, even if the previous command has not replied yet.
      const extra = lastState.playing ? Math.min(3, Math.max(0, performance.now() - observedAt) / 1000) : 0;
      lastState = { ...lastState, playing: !lastState.playing,
        position: Number.isFinite(lastState.position) ? lastState.position + extra : lastState.position };
      expectedPlaying = lastState.playing;
      observedAt = performance.now();
      render(lastState);
    }
    sendPlayback();
  }

  async function sendPlayback() {
    if (playbackInFlight || !playbackQueue.length) return;
    playbackInFlight = true;
    const action = playbackQueue.shift();
    try {
      const reply = await bridge.postMessage({ action });
      if (reply?.status !== 'commandSent') {
        playbackQueue.length = 0;
        quickReads = 0;
        expectedPlaying = undefined;
        lastState = reply || { status: 'error' };
      }
    } catch {
      playbackQueue.length = 0;
      quickReads = 0;
      expectedPlaying = undefined;
      lastState = { status: 'error' };
    } finally {
      playbackInFlight = false;
      render(lastState);
      if (playbackQueue.length) sendPlayback();
      else refreshAfterCommands();
    }
  }

  async function request(action = 'status', value) {
    if (!bridge) return;
    if (['playpause', 'previous', 'next'].includes(action)) { enqueuePlayback(action); return; }
    if (action === 'setVolume') { enqueueVolume(value); return; }
    // Status reads never block controls, and only one read may be in flight.
    if (action === 'status' && controlsPending()) return;
    if (inFlight) {
      if (action !== 'status') { pendingAction = { action, value }; actionPending = true; render(lastState); }
      return;
    }
    clearTimeout(timer);
    inFlight = true;
    const revision = playbackRevision;
    const playbackWasPending = controlsPending();
    actionPending = action !== 'status';
    if (actionPending) render(lastState);
    if (action === 'connect') message.textContent = 'Connecting to Spotify…';
    try {
      const state = await bridge.postMessage(value === undefined ? { action } : { action, value });
      if (state?.status === 'opened') pendingAction = { action: 'status' };
      else if (state?.status !== 'busy' && revision === playbackRevision && !playbackWasPending && !controlsPending()) {
        // A command acknowledgement can precede Spotify's state update. Keep
        // pause/play intent through one stale snapshot, then trust the follow-up.
        const settling = state?.status === 'ready' && quickReads > 1 && (
          expectedPlaying !== undefined && state.playing !== expectedPlaying ||
          expectedVolume !== undefined && state.volume !== expectedVolume);
        if (!settling) {
          lastState = state || { status: 'error' };
          observedAt = performance.now();
          expectedPlaying = undefined;
          expectedVolume = undefined;
        }
        if (quickReads > 0) quickReads--;
      }
    } catch {
      if (revision === playbackRevision && !playbackWasPending && !controlsPending()) lastState = { status: 'error' };
    }
    finally {
      inFlight = false;
      actionPending = false;
      // Keep hidden content and artwork warm so entering green needs no first read.
      render(lastState);
      if (pendingAction) {
        const queued = pendingAction;
        pendingAction = undefined;
        request(queued.action, queued.value);
      } else if (!controlsPending()) {
        pendingAction = undefined;
        clearTimeout(timer);
        timer = setTimeout(() => request(), lastState.status === 'ready' ? quickReads ? 250 : 1500 : 5000);
      }
    }
  }

  connect.addEventListener('click', () => request(lastState.status === 'notRunning' ? 'open' : 'connect'));
  open.addEventListener('click', () => request('open'));
  play.addEventListener('click', () => request('playpause'));
  previous.addEventListener('click', () => request('previous'));
  next.addEventListener('click', () => request('next'));
  miniPlay.addEventListener('click', () => request('playpause'));
  miniPrevious.addEventListener('click', () => request('previous'));
  miniNext.addEventListener('click', () => request('next'));
  for (const slider of [volumeSlider, miniVolumeSlider]) {
    slider.addEventListener('input', () => enqueueVolume(slider.value, true));
    slider.addEventListener('change', () => request('setVolume', slider.value));
  }
  for (const button of [volumeButton, miniVolume]) button.addEventListener('click', () => {
    const value = Number(miniVolumeSlider.value) === 0 ? lastAudibleVolume : 0;
    request('setVolume', String(value));
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
        bridge && active && !document.hidden && lastState.status === 'ready' && !volumeButton.disabled &&
        !section.closest('[inert]') && !document.querySelector('#shortcutDialog').open) {
      event.preventDefault();
      // Use the displayed draft so rapid presses accumulate while a native read
      // or volume change is pending. The existing queue keeps only the latest value.
      const current = Number(volumeSlider.value);
      const value = Math.max(0, Math.min(100, current + (event.key === 'ArrowUp' ? 5 : -5)));
      if (value !== current) {
        request('setVolume', String(value));
      }
      return;
    }
  });
  window.centerSpotifySetVisible = visible => {
    if (active === visible) return;
    active = visible;
    // Keep the bar rendered for its slide; offscreen controls must not take focus.
    mini.inert = active;
    mini.setAttribute('aria-hidden', String(active));
    clearTimeout(progressTimer);
    render(lastState);
    if (active && !document.hidden) request();
  };
  document.addEventListener('visibilitychange', () => {
    clearTimeout(progressTimer);
    if (!document.hidden) { render(lastState); request(); }
  });
  render({ status: bridge ? 'needsConnection' : 'unsupported' });
  request();
})();
