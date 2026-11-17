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
  if (!visible.length) {
    board.replaceChildren(); cards.clear();
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.textContent = state.connected ? 'All quiet. Start a Codex or Claude session, or include inactive sessions above.' : 'Open Codex or Claude Code to see your sessions here.';
    board.append(empty); return;
  }
  board.querySelector('.empty')?.remove();
  const keys = new Set(visible.map(t => t.key));
  for (const [key, card] of cards) if (!keys.has(key)) { card.remove(); cards.delete(key); }
  visible.forEach((thread, index) => {
    let card = cards.get(thread.key);
    if (!card) {
      card = document.createElement('button'); card.type = 'button'; card.dataset.key = thread.key;
      // All dynamic text uses textContent; this markup is constant.
      card.innerHTML = '<div class="card-top"><span class="light" aria-hidden="true"></span><span class="status"></span><span class="index"></span></div><h3 class="title"></h3><div class="project"></div><div class="card-bottom"><span></span><img src="/icons/open.svg" alt=""></div>';
      card.addEventListener('click', async () => {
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
    card.setAttribute('aria-label', `${thread.title}. ${label}. ${thread.actionLabel}.`);
    card.querySelector('.status').textContent = label;
    card.querySelector('.index').textContent = thread.provider === 'claude' ? 'Claude' : 'Codex';
    card.querySelector('.title').textContent = thread.title;
    card.querySelector('.project').textContent = thread.project;
    card.querySelector('.card-bottom span').textContent = thread.targetKind === 'desktop' || thread.status === 'paused' ? `${description.split(' · ')[0]} · ${thread.actionLabel}` : thread.actionLabel;
  });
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
