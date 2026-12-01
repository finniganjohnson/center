const board = document.querySelector('#board');
const notice = document.querySelector('#notice');
const includeIdle = document.querySelector('#includeIdle');
const descriptions = {
  working: ['Working', 'Agent is running · Open chat'],
  attention: ['Needs your input', 'Input or approval requested · Open chat'],
  ready: ['Ready to review', 'Turn ended · Open chat to review'],
  idle: ['Idle', 'No active turn · Open chat'],
  paused: ['Paused', 'Saved background job · Attach to inspect'],
  error: ['Error', 'Something needs a look · Open chat'],
  unknown: ['Status unavailable', 'Waiting for live state · Open chat'],
};
let lastState, lastSignature;
const cards = new Map();
let visibleSessionKeys = [];
let focusedSessionKey;

const home = document.querySelector('#home');
const agents = document.querySelector('#agents');
const colorPage = document.querySelector('#colorPage');
const footer = document.querySelector('footer');
const shortcutDialog = document.querySelector('#shortcutDialog');
const pageSymbols = [...home.querySelectorAll('[data-page]')];
const pageNames = ['blue', 'red', 'orange', 'yellow', 'green'];
let selectedPage = 'blue';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let finishPageTransition;
let homeOpened = false;
try { homeOpened = sessionStorage.getItem('center-home-opened') === 'true'; } catch { /* Use this page's lifetime when storage is unavailable. */ }

function pageRoute() {
  const hash = window.location.hash.slice(1);
  if (hash === 'agents') return { view: 'agents', page: 'blue' };
  const destination = hash.startsWith('page/') ? hash.slice(5) : '';
  if (pageNames.includes(destination) && destination !== 'blue') return { view: 'color', page: destination };
  return { view: 'home', page: pageNames.includes(hash) ? hash : 'blue' };
}

function homeRoute(page = selectedPage) {
  return page === 'blue' ? '#home' : `#${page}`;
}

function sessionNavigationAvailable() {
  return pageRoute().view === 'agents' && !agents.inert && !shortcutDialog.open;
}

function notesNavigationAvailable() {
  return pageRoute().view === 'color' && pageRoute().page === 'red'
    && !colorPage.inert && !document.body.inert && !document.querySelector('dialog[open]');
}

function focusSession(key, moveFocus = false) {
  if (!visibleSessionKeys.includes(key)) return;
  focusedSessionKey = key;
  for (const [cardKey, card] of cards) {
    card.dataset.focused = String(cardKey === key);
  }
  if (moveFocus && sessionNavigationAvailable()) {
    const card = cards.get(key);
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }
}

function cycleSession(direction) {
  if (!sessionNavigationAvailable() || !visibleSessionKeys.length) return;
  const current = visibleSessionKeys.indexOf(focusedSessionKey);
  const index = current < 0 ? (direction > 0 ? 0 : visibleSessionKeys.length - 1)
    : (current + direction + visibleSessionKeys.length) % visibleSessionKeys.length;
  focusSession(visibleSessionKeys[index], true);
}

function focusPageContent(element) {
  if (element === agents && focusedSessionKey && cards.has(focusedSessionKey)) focusSession(focusedSessionKey, true);
  else element.focus({ preventScroll: true });
}

function selectPage(page) {
  const changed = selectedPage !== page;
  if (changed) home.classList.remove('home-enter');
  selectedPage = page;
  document.body.dataset.page = page;
  pageSymbols.forEach(symbol => {
    const selected = symbol.dataset.page === page;
    symbol.querySelector('.home-mark').dataset.selected = String(selected);
    const link = symbol.querySelector('.home-dot');
    if (selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (changed) document.querySelector('#pageStatus').textContent = `${page[0].toUpperCase() + page.slice(1)} page selected`;
}

function alignHomeGrid() {
  if (home.hidden) return;
  const symbol = home.querySelector('.home-symbol').getBoundingClientRect();
  const body = document.body.getBoundingClientRect();
  document.body.style.setProperty('--home-grid-x', `${symbol.left + symbol.width / 2 - body.left}px`);
  document.body.style.setProperty('--home-grid-y', `${symbol.top + symbol.height / 2 - body.top}px`);
}

function setPage(view) {
  home.hidden = view !== 'home';
  agents.hidden = view !== 'agents';
  colorPage.hidden = view !== 'color';
  footer.hidden = view !== 'agents';
  document.body.dataset.view = view;
  window.centerNotesSetVisible?.(view === 'color' && colorPage.dataset.page === 'red');
  if (view === 'home') alignHomeGrid();
}

function preparePageTransition(entering, contentView) {
  // Measure Home in its final layout, then restore the outgoing page before paint.
  const measureHiddenHome = home.hidden;
  const previousScroll = { left: window.scrollX, top: window.scrollY };
  if (measureHiddenHome) { setPage('home'); window.scrollTo(0, 0); }
  const symbol = pageSymbols.find(element => element.dataset.page === selectedPage);
  const dot = symbol.querySelector('.home-dot').getBoundingClientRect();
  const gridAnchor = home.querySelector('.home-content').getBoundingClientRect();
  const mark = symbol.querySelector('.home-mark');
  const markBounds = mark.getBoundingClientRect();
  const markColor = getComputedStyle(mark.querySelector('.home-center')).fill;
  const markParent = mark.parentNode;
  const markNextSibling = mark.nextSibling;
  // Preserve the rings' current shape if the opening ripple is still playing.
  const rings = [...mark.querySelectorAll('.home-ring, .home-ripple')].map(ring => ({
    ring, originalTransform: ring.style.transform, currentTransform: getComputedStyle(ring).transform,
  }));
  if (measureHiddenHome) { setPage(contentView); window.scrollTo(previousScroll.left, previousScroll.top); }
  if (!dot.width || !dot.height) return;

  const overlay = document.createElement('div');
  overlay.className = 'page-transition';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.inert = true;
  const backdrop = document.createElement('div');
  backdrop.className = 'page-transition-backdrop';
  // The fixed transition uses viewport coordinates, even when Home was scrolled.
  backdrop.style.setProperty('--home-grid-x', `${gridAnchor.left + gridAnchor.width / 2}px`);
  backdrop.style.setProperty('--home-grid-y', `${gridAnchor.top + gridAnchor.height / 2}px`);
  rings.forEach(({ ring, currentTransform }) => { ring.style.transform = currentTransform; });
  overlay.append(backdrop);
  let movingMark = mark;
  if (entering) {
    movingMark = document.createElement('div');
    movingMark.className = 'page-transition-mark';
    movingMark.style.setProperty('--page-color', markColor);
    Object.assign(movingMark.style, { left: `${markBounds.left}px`, top: `${markBounds.top}px`, width: `${markBounds.width}px`, height: `${markBounds.height}px` });
    // Move the original SVG: its dot and both rings zoom together as one mark.
    movingMark.append(mark);
    overlay.append(movingMark);
  }
  document.body.append(overlay);

  // Reach the furthest viewport corner, even when the dot is off center.
  const x = dot.left + dot.width / 2;
  const y = dot.top + dot.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const scale = (radius * 2 + 4) / dot.width;

  return () => {
    const content = contentView === 'agents' ? agents : colorPage;
    content.inert = true;
    if (!entering) {
      // Home keeps the same viewport layout and SVG nodes throughout the return.
      home.classList.add('home-returning');
      home.hidden = false;
      home.inert = true;
    }
    // Give the return its own easing so it moves immediately, rather than
    // reversing the entry's slow, nearly invisible finish.
    const markFrames = entering ? [
      { transform: 'scale(1)', opacity: 1, offset: 0 },
      { transform: `scale(${scale})`, opacity: .22, offset: .78 },
      { transform: `scale(${scale * 1.04})`, opacity: 0, offset: 1 },
    ] : [
      { transform: `scale(${scale})`, opacity: 0 },
      { transform: 'scale(1)', opacity: 1 },
    ];
    const animations = [
      backdrop.animate(entering ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], {
        duration: 300, easing: 'ease-out', fill: 'both',
      }),
      movingMark.animate(markFrames, {
        duration: entering ? 900 : 550,
        easing: entering ? 'cubic-bezier(.22, .65, .25, 1)' : 'cubic-bezier(.16, .8, .24, 1)', fill: 'both',
      }),
      ...[content, ...(contentView === 'agents' ? [footer] : [])].map(element => element.animate(entering ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], {
        duration: entering ? 720 : 260, delay: entering ? 180 : 0,
        easing: entering ? 'ease-in-out' : 'ease-out', fill: 'both',
      })),
    ];
    const finish = () => {
      if (finishPageTransition !== finish) return;
      finishPageTransition = undefined;
      animations.forEach(animation => animation.cancel());
      if (entering) markParent.insertBefore(mark, markNextSibling);
      else {
        home.classList.remove('home-returning');
        home.inert = false;
      }
      rings.forEach(({ ring, originalTransform }) => { ring.style.transform = originalTransform; });
      overlay.remove();
      content.inert = false;
      const view = entering ? contentView : 'home';
      setPage(view);
      if (pageRoute().view === view) {
        if (!entering) window.scrollTo(0, 0);
        if (!shortcutDialog.open) focusPageContent(entering ? content : home);
      }
    };
    finishPageTransition = finish;
    Promise.allSettled(animations.map(animation => animation.finished)).then(finish);
  };
}

function showPage(moveFocus = false) {
  const interrupted = Boolean(finishPageTransition);
  finishPageTransition?.();
  const { view, page } = pageRoute();
  const previousView = document.body.dataset.view;
  const entering = view !== 'home';
  const contentView = entering ? view : previousView;
  selectPage(page);
  if (view === 'color') {
    colorPage.dataset.page = page;
    const isSpotify = page === 'green';
    const isNotes = page === 'red';
    const isJobs = page === 'orange';
    colorPage.querySelector('.color-page-content').hidden = isSpotify || isNotes || isJobs;
    document.querySelector('#leadsPage').hidden = !isJobs;
    document.querySelector('#spotifyPage').hidden = !isSpotify;
    document.querySelector('#notesPage').hidden = !isNotes;
    const title = isSpotify ? 'Spotify' : isNotes ? 'Notes' : isJobs ? 'Job search' : `${page[0].toUpperCase() + page.slice(1)} page`;
    document.querySelector('#colorPageTitle').textContent = title;
    colorPage.setAttribute('aria-label', title);
    colorPage.querySelector('.home-link').href = homeRoute(page);
  }
  const changingPage = entering !== home.hidden;
  const startTransition = changingPage && moveFocus && !interrupted && !reducedMotion.matches && typeof home.animate === 'function'
    ? preparePageTransition(entering, contentView) : undefined;
  // Keep the destination content beneath the mark in either direction.
  setPage(startTransition ? contentView : view);
  // Follow the destination immediately, not the temporary views used to measure
  // and animate Home. The player returns alongside the page, without a second beat.
  window.centerLeadsSetVisible?.(view === 'color' && page === 'orange');
  window.centerSpotifySetVisible?.(view === 'color' && page === 'green');
  home.classList.toggle('home-enter', !entering && !homeOpened && !startTransition);
  if (!entering && !homeOpened) {
    homeOpened = true;
    try { sessionStorage.setItem('center-home-opened', 'true'); } catch { /* Returning home still stays quiet. */ }
  }
  if (moveFocus) {
    if (startTransition) {
      if (entering) window.scrollTo(0, 0);
      startTransition();
    } else {
      window.scrollTo(0, 0);
      if (!shortcutDialog.open) focusPageContent(view === 'agents' ? agents : view === 'color' ? colorPage : home);
    }
  }
}
window.addEventListener('hashchange', () => showPage(true));
function toggleShortcuts() {
  if (shortcutDialog.open) shortcutDialog.close();
  else {
    document.querySelector('#enterShortcutLabel').textContent = pageRoute().view === 'agents' ? 'Open the focused session' : 'Open the selected page';
    shortcutDialog.showModal();
  }
}
function isTyping(element) {
  if (!(element instanceof Element)) return false;
  if (element.isContentEditable || element.closest('textarea, select, [role="textbox"]')) return true;
  const input = element.closest('input');
  return input && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden'].includes(input.type);
}
// Native menu equivalents and browser key events share the same behavior.
window.centerRunShortcut = command => {
  const modal = document.querySelector('dialog[open]');
  if (command === 'help') { if (!modal || modal === shortcutDialog) toggleShortcuts(); return; }
  if (document.body.inert || modal && !(command === 'quickOpen' && modal.id === 'notesQuickOpen')) return;
  if (command === 'newNote' || command === 'quickOpen') {
    if (window.location.hash !== '#page/red') history.pushState(null, '', '#page/red');
    showPage();
    if (command === 'newNote') window.centerNotesCreate?.();
    else window.centerNotesQuickOpen?.();
    return;
  }
  if (command === 'checklist') { window.centerNotesStartChecklist?.(); return; }
  if (pageRoute().view === 'color' && pageRoute().page === 'red'
    && (command === 'nextSession' || command === 'previousSession' || /^[1-9]$/.test(command))) {
    if (notesNavigationAvailable()) window.centerNotesNavigate?.(command);
    return;
  }
  if (isTyping(document.activeElement)) return;
  if (command === 'home') {
    if (pageRoute().view !== 'home') window.location.hash = homeRoute();
    return;
  }
  if (pageRoute().view === 'agents') {
    if (command === 'nextSession') cycleSession(1);
    else if (command === 'previousSession') cycleSession(-1);
    else if (/^[1-9]$/.test(command) && sessionNavigationAvailable()) focusSession(visibleSessionKeys[Number(command) - 1], true);
    return;
  }
  const page = pageNames[Number(command) - 1];
  if (/^[1-5]$/.test(command) && page) window.location.hash = homeRoute(page);
};
document.querySelector('#shortcuts').addEventListener('click', toggleShortcuts);
document.querySelector('#closeShortcuts').addEventListener('click', () => shortcutDialog.close());
window.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.isComposing) return;
  if (event.metaKey && !event.ctrlKey && !event.altKey) {
    const command = !event.shiftKey && event.key.toLowerCase() === 'n' ? 'newNote'
      : !event.shiftKey && event.key.toLowerCase() === 'p' ? 'quickOpen'
      : event.shiftKey && event.key.toLowerCase() === 'l' ? 'checklist' : null;
    if (command) { event.preventDefault(); window.centerRunShortcut(command); return; }
  }
  if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    // Dismiss only the top layer. A second press can then return Home.
    const modal = document.querySelector('dialog[open]');
    if (modal) {
      event.preventDefault();
      modal.close();
    } else if (pageRoute().view !== 'home') {
      event.preventDefault();
      window.location.hash = homeRoute();
    }
    return;
  }
  if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === '/' || /^[1-9]$/.test(event.key))) {
    event.preventDefault();
    window.centerRunShortcut(event.key === '/' ? 'help' : event.key);
    return;
  }
  if (event.ctrlKey && event.key === 'Tab' && !event.metaKey && !event.altKey
    && (notesNavigationAvailable() || sessionNavigationAvailable() && !isTyping(event.target))) {
    event.preventDefault();
    window.centerRunShortcut(event.shiftKey ? 'previousSession' : 'nextSession');
    return;
  }
  // Keep the modal isolated; leave typing and other system shortcuts alone.
  if (shortcutDialog.open || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (isTyping(event.target)) return;
  if (event.key === 'Enter' && sessionNavigationAvailable()) {
    const control = event.target instanceof Element ? event.target.closest('a, button, input, select, [role="button"]') : null;
    if (control && !control.matches('.card')) return;
    const card = cards.get(focusedSessionKey);
    if (card) { event.preventDefault(); card.click(); }
    return;
  }
  if (event.key === 'Enter' && pageRoute().view === 'home' && !finishPageTransition) {
    const control = event.target instanceof Element ? event.target.closest('a, button, input, select, [role="button"]') : null;
    if (control && !control.matches('.home-dot')) return;
    event.preventDefault();
    const page = control?.closest('[data-page]')?.dataset.page || pageRoute().page;
    window.location.hash = page === 'blue' ? '#agents' : `#page/${page}`;
    return;
  }
});
window.addEventListener('resize', () => { finishPageTransition?.(); alignHomeGrid(); });
// WebKit can finish laying out the native window after the initial page setup.
const homeGridObserver = new ResizeObserver(alignHomeGrid);
homeGridObserver.observe(home);
reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) finishPageTransition?.(); });
showPage();

function render(state) {
  lastState = state;
  const inactive = thread => ['idle', 'paused'].includes(thread.status);
  const visible = state.threads.filter(thread => includeIdle.checked || !inactive(thread));
  document.querySelector('#idleLabel').textContent = `Include inactive (${state.threads.filter(inactive).length})`;
  const attention = state.threads.filter(t => ['attention', 'ready', 'error'].includes(t.status)).length;
  document.querySelector('#attentionCount').textContent = state.connected ? attention.toString() : '—';
  document.querySelector('#attentionLabel').textContent = !state.connected ? 'Connection unavailable' : attention ? `${attention === 1 ? 'session' : 'sessions'} to look at` : 'All quiet for now';
  document.querySelector('#connection').textContent = state.connectionMessage;
  document.querySelector('#liveDot').classList.toggle('online', state.connected);
  document.querySelector('#feed').textContent = state.connected ? 'Updating live' : 'Reconnecting · states unavailable';
  document.querySelector('#threadCount').textContent = `${visible.length} of ${state.threads.length}`;
  document.title = `${attention ? `(${attention}) ` : ''}Center`;
  const signature = JSON.stringify(visible.map(({ key, title, project, status, actionLabel }) => ({ key, title, project, status, actionLabel })));
  if (signature === lastSignature) return;
  lastSignature = signature;
  const previousFocusIndex = visibleSessionKeys.indexOf(focusedSessionKey);
  const restoreCardFocus = board.contains(document.activeElement) || document.activeElement === agents;
  visibleSessionKeys = visible.map(thread => thread.key);
  if (!visibleSessionKeys.includes(focusedSessionKey)) {
    focusedSessionKey = visibleSessionKeys[Math.min(Math.max(previousFocusIndex, 0), visibleSessionKeys.length - 1)];
  }
  if (!visible.length) {
    board.replaceChildren(); cards.clear();
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.textContent = state.connected ? 'All quiet. Start a Codex or Claude session, or include inactive sessions above.' : 'Open Codex or Claude Code to see your sessions here.';
    board.append(empty);
    if (restoreCardFocus && sessionNavigationAvailable()) agents.focus({ preventScroll: true });
    return;
  }
  board.querySelector('.empty')?.remove();
  const keys = new Set(visible.map(t => t.key));
  for (const [key, card] of cards) if (!keys.has(key)) { card.remove(); cards.delete(key); }
  visible.forEach((thread, index) => {
    let card = cards.get(thread.key);
    if (!card) {
      card = document.createElement('button'); card.type = 'button'; card.dataset.key = thread.key;
      // All dynamic text uses textContent; this markup is constant.
      card.innerHTML = '<div class="card-top"><span class="light" aria-hidden="true"></span><span class="status"></span><span class="index"></span><span class="session-index" aria-hidden="true"></span></div><h3 class="title"></h3><div class="project"></div><div class="card-bottom"><span></span><img src="/icons/open.svg" alt=""></div>';
      card.addEventListener('focus', () => focusSession(card.dataset.key));
      card.addEventListener('click', async () => {
        focusSession(card.dataset.key);
        notice.textContent = '';
        try {
          const result = await fetch(`/api/open?key=${encodeURIComponent(card.dataset.key)}`, { method: 'POST' });
          if (!result.ok) throw new Error();
          if (result.status === 204) notice.textContent = 'Opened in the desktop app.';
          else {
            const action = await result.json();
            if (action.kind === 'copy') {
              try { await navigator.clipboard.writeText(action.text); notice.textContent = `Copied: ${action.text}`; }
              catch { notice.textContent = `Run in a terminal: ${action.text}`; }
            } else notice.textContent = action.text;
          }
        } catch { notice.textContent = 'Could not open the chat. Check that the local server and desktop app are running.'; }
      });
      cards.set(thread.key, card); board.append(card);
    }
    if (board.children[index] !== card) board.insertBefore(card, board.children[index] || null);
    const [label, description] = descriptions[thread.status] || descriptions.unknown;
    card.className = `card ${thread.status}`;
    card.setAttribute('aria-label', `Session ${index + 1} of ${visible.length}. ${thread.title}. ${label}. ${thread.actionLabel}.`);
    card.dataset.focused = String(thread.key === focusedSessionKey);
    if (index < 9) card.setAttribute('aria-keyshortcuts', `Meta+${index + 1}`);
    else card.removeAttribute('aria-keyshortcuts');
    card.querySelector('.session-index').textContent = String(index + 1);
    card.querySelector('.status').textContent = label;
    card.querySelector('.index').textContent = thread.provider === 'claude' ? 'Claude' : 'Codex';
    card.querySelector('.title').textContent = thread.title;
    card.querySelector('.project').textContent = thread.project;
    card.querySelector('.card-bottom span').textContent = thread.targetKind === 'desktop' || thread.status === 'paused' ? `${description.split(' · ')[0]} · ${thread.actionLabel}` : thread.actionLabel;
  });
  if (restoreCardFocus && sessionNavigationAvailable()) cards.get(focusedSessionKey)?.focus({ preventScroll: true });
}
includeIdle.addEventListener('change', () => { lastSignature = null; if (lastState) render(lastState); });

const events = new EventSource('/events');
events.onmessage = event => render(JSON.parse(event.data));
events.onerror = () => render({ ...(lastState || { threads: [], totalUpdates: 0 }), connected: false,
  connectionMessage: 'Local server disconnected. Reconnecting…',
  threads: (lastState?.threads || []).map(t => ({ ...t, status: 'unknown' })),
});
document.querySelector('#fullscreen').addEventListener('click', async () => {
  if (window.webkit?.messageHandlers?.callLight) {
    window.webkit.messageHandlers.callLight.postMessage({ action: 'fullscreen' });
    return;
  }
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
  catch {
    try {
      const result = await fetch('/api/browser', { method: 'POST' });
      if (!result.ok) throw new Error();
      notice.textContent = 'Opened in your browser. Use its full screen command if needed.';
    } catch { notice.textContent = `Open ${window.location.origin} in your browser for the big-screen view.`; }
  }
});
document.querySelector('#appearance').addEventListener('click', () => window.centerToggleTheme());
