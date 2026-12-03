import net from 'node:net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { classify, updateRecord } from './state.mjs';
import { readCodexCatalog } from './codex-catalog.mjs';
import { ClaudeMonitor } from './claude.mjs';
import { LeadsStore, serveLeads } from './leads.mjs';
import { NotesStore, serveNotes } from './notes.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
let port = Number(process.env.PORT || 4317);
const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const socketPath = process.env.CODEX_IPC_SOCKET || path.join(codexHome, 'ipc/ipc.sock');
const records = new Map();
const subscriptions = new Map();
const browsers = new Set();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
let socket, clientId, connected = false, stopping = false;
let catalogLaunch;
let connectionMessage = 'Connecting to the desktop app…';
let pendingPublish;
let totalUpdates = 0;
const claude = new ClaudeMonitor(publish);
const notes = new NotesStore(process.env.CENTER_NOTES_FILE || path.join(os.homedir(), 'Library/Application Support/Center/notes.json'));

const leads = new LeadsStore(process.env.CENTER_LEADS_FILE || path.join(os.homedir(), 'Library/Application Support/Center/leads.json'));

function snapshot() {
  const codexAvailable = connected || Boolean(catalogLaunch);
  return {
    connected: codexAvailable || claude.connected,
    connectionMessage: `${catalogLaunch ? 'Codex local catalog' : connected ? 'Codex connected' : 'Codex reconnecting'} · ${claude.message}`,
    sources: { codex: { connected: codexAvailable, message: connectionMessage }, claude: { connected: claude.connected, message: claude.message } },
    totalUpdates: totalUpdates + claude.updates, now: Date.now(),
    threads: [...[...records].map(([key, record]) => ({
      key, id: record.meta.id, hostId: record.hostId, provider: 'codex', targetKind: 'desktop', actionLabel: 'Open Codex desktop',
      title: record.meta.title || 'Untitled chat',
      project: record.meta.cwd ? path.basename(record.meta.cwd) : 'Codex',
      status: codexAvailable && !record.unavailable ? classify(record.meta, record.ready) : 'unknown',
      receivedAt: record.receivedAt,
      activeFlags: record.meta.threadRuntimeStatus?.activeFlags || [],
      url: `codex://threads/${record.meta.id}${record.hostId === 'local' ? '' : '?hostId=' + encodeURIComponent(record.hostId)}`,
    })), ...claude.threads()].sort((a, b) => {
      const rank = { attention: 0, error: 1, ready: 2, working: 3, unknown: 4, paused: 5, idle: 6 };
      return rank[a.status] - rank[b.status] || a.provider.localeCompare(b.provider) || a.title.localeCompare(b.title);
    }),
  };
}

function publish() {
  if (pendingPublish) return;
  pendingPublish = setTimeout(() => {
    pendingPublish = null;
    const event = `data: ${JSON.stringify(snapshot())}\n\n`;
    for (const response of browsers) response.write(event);
  }, 100);
}

function send(message) {
  if (!socket || socket.destroyed) return;
  const body = Buffer.from(JSON.stringify(message));
  const frame = Buffer.alloc(4 + body.length);
  frame.writeUInt32LE(body.length); body.copy(frame, 4); socket.write(frame);
}

function follow(id, hostId = 'local', force = false) {
  if (!clientId || !uuid.test(id)) return;
  const key = `${hostId}:${id}`;
  if (!force && subscriptions.has(key)) return;
  subscriptions.set(key, { id, hostId });
  // Subscribe only. Never claim ownership or send turn/approval/message requests.
  send({ type: 'broadcast', method: 'thread-stream-following-changed', version: 1, sourceClientId: clientId,
    params: { conversationId: id, hostId, following: true } });
}

function onMessage(message) {
  if (message.type === 'client-discovery-request') {
    send({ type: 'client-discovery-response', requestId: message.requestId, response: { canHandle: false } });
    return;
  }
  if (message.type === 'response' && message.method === 'initialize' && message.resultType === 'success') {
    for (const [key, record] of records) if (record.catalog) records.delete(key);
    catalogLaunch = null;
    clientId = message.result.clientId; connected = true;
    connectionMessage = 'Connected to Codex on this Mac';
    for (const { id, hostId } of subscriptions.values()) follow(id, hostId, true);
    for (const id of (process.env.CALL_LIGHT_THREADS || '').split(',').filter(Boolean)) follow(id);
    publish(); return;
  }
  if (message.type !== 'broadcast' || message.sourceClientId === clientId) return;
  const params = message.params || {};
  const hostId = params.hostId || 'local';
  const id = params.conversationId;
  const key = `${hostId}:${id}`;
  if (message.method === 'client-status-changed' && params.status === 'disconnected') {
    for (const record of records.values()) if (record.owner === params.clientId) record.unavailable = true;
    publish(); return;
  }
  if (['thread-stream-following-changed', 'thread-stream-following-status-requested'].includes(message.method)) {
    follow(id, hostId); return;
  }
  if (message.method === 'thread-archived') {
    records.delete(key); subscriptions.delete(key); publish(); return;
  }
  if (message.method !== 'thread-stream-state-changed' || !uuid.test(id)) return;
  if (message.version !== 13) {
    connectionMessage = 'Desktop protocol changed; this prototype needs an update';
    const record = records.get(key); if (record) record.unavailable = true;
    publish(); return;
  }
  try {
    const record = updateRecord(records.get(key), params.change, message.sourceClientId);
    if (!record) {
      const old = records.get(key); if (old) old.unavailable = true;
      follow(id, hostId, true); publish(); return;
    }
    record.meta.id = id; record.hostId = hostId;
    records.set(key, record); totalUpdates++; publish();
  } catch {
    const old = records.get(key); if (old) old.unavailable = true;
    follow(id, hostId, true); publish();
  }
}

async function refreshCatalog() {
  const { launch, sessions } = await readCodexCatalog(codexHome);
  if (stopping) return;
  const next = new Map();
  for (const { id, title, cwd, active } of sessions) {
    if (!uuid.test(id)) continue;
    const key = `local:${id}`;
    const previous = catalogLaunch === launch ? records.get(key) : null;
    const ready = !active && (previous?.ready || previous?.meta.threadRuntimeStatus.type === 'active');
    next.set(key, { catalog: true, hostId: 'local', receivedAt: Date.now(), ready: Boolean(ready),
      meta: { id, title, cwd, threadRuntimeStatus: { type: active ? 'active' : 'idle' } } });
  }
  records.clear();
  for (const [key, record] of next) records.set(key, record);
  catalogLaunch = launch;
  connectionMessage = 'Reading local Codex session activity';
  totalUpdates++;
}

function connect() {
  let buffer = Buffer.alloc(0);
  socket = net.createConnection(socketPath);
  socket.on('connect', () => send({ type: 'request', requestId: randomUUID(), method: 'initialize', version: 0,
    params: { clientType: 'call-light-prototype' } }));
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const size = buffer.readUInt32LE(0);
      if (!size || size > 64 * 1024 * 1024) { socket.destroy(); return; }
      if (buffer.length < size + 4) return;
      const body = buffer.subarray(4, size + 4); buffer = buffer.subarray(size + 4);
      try { onMessage(JSON.parse(body)); } catch { socket.destroy(); return; }
    }
  });
  socket.on('error', () => {});
  socket.on('close', async () => {
    connected = false; clientId = null;
    if (stopping) return;
    connectionMessage = 'Desktop connection lost. Reconnecting…';
    try {
      if (!process.env.CODEX_IPC_SOCKET) await refreshCatalog();
    } catch {
      catalogLaunch = null;
    }
    if (!catalogLaunch) for (const record of records.values()) record.unavailable = true;
    if (!stopping) { publish(); setTimeout(connect, 2000); }
  });
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const files = new Set(['index.html', 'app.js', 'leads.js', 'leads.css', 'spotify.js', 'notes.js', 'notes-model.js', 'notes-text.js', 'notes-menu.js', 'icons/briefcase.svg', 'icons/trash.svg', 'icons/folder.svg', 'icons/folder-plus.svg', 'icons/file-lines.svg', 'icons/magnifying-glass.svg', 'icons/plus.svg', 'icons/chevron-right.svg', 'icons/box-archive.svg', 'icons/list-check.svg', 'icons/pen.svg', 'theme.js', 'style.css', 'icons/open.svg', 'icons/expand.svg', 'icons/appearance.svg', 'icons/spotify.svg', 'icons/play.svg', 'icons/pause.svg', 'icons/backward-step.svg', 'icons/forward-step.svg', 'icons/volume-high.svg', 'icons/volume-low.svg', 'icons/volume-xmark.svg', 'brand/center-mark.png', 'brand/center-mark.svg', 'brand/center-icon.png', 'brand/brand.css']);
const server = http.createServer(async (request, response) => {
  // No LAN listener, CORS, arbitrary file serving, shell strings, or remote origins.
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) {
    response.writeHead(403).end(); return;
  }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://i.scdn.co; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  if (url.pathname === '/api/leads' || url.pathname.startsWith('/api/leads/')) {
    await serveLeads(request, response, leads, url.pathname, [`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    return;
  }
  if (url.pathname === '/api/notes') {
    await serveNotes(request, response, notes, [`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/state') {
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(snapshot())); return;
  }
  if (request.method === 'GET' && url.pathname === '/events') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    response.write(`data: ${JSON.stringify(snapshot())}\n\n`); browsers.add(response);
    request.on('close', () => browsers.delete(response)); return;
  }
  if (request.method === 'POST' && url.pathname === '/api/browser') {
    if (![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(request.headers.origin)) {
      response.writeHead(403).end(); return;
    }
    execFile('/usr/bin/open', [`http://127.0.0.1:${port}/`], error => {
      response.writeHead(error ? 500 : 204).end();
    }); return;
  }
  if (request.method === 'POST' && url.pathname === '/api/open') {
    if (![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(request.headers.origin)) {
      response.writeHead(403).end(); return;
    }
    const key = url.searchParams.get('key');
    if (key?.startsWith('claude:')) {
      const target = claude.getTarget(key);
      if (!target) { response.writeHead(404).end(); return; }
      if (target.kind !== 'desktop') {
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(target)); return;
      }
      execFile('/usr/bin/open', [target.url], error => {
        if (error) { response.writeHead(500).end('Could not open Claude desktop'); return; }
        claude.acknowledge(key); response.writeHead(204).end();
      }); return;
    }
    const record = records.get(key);
    if (!record || !uuid.test(record.meta.id)) { response.writeHead(404).end(); return; }
    const target = `codex://threads/${record.meta.id}${record.hostId === 'local' ? '' : '?hostId=' + encodeURIComponent(record.hostId)}`;
    execFile('/usr/bin/open', [target], error => {
      if (error) { response.writeHead(500).end('Could not open desktop chat'); return; }
      const current = records.get(key); if (current) current.ready = false;
      publish(); response.writeHead(204).end();
    }); return;
  }
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (request.method !== 'GET' || !files.has(file)) { response.writeHead(404).end(); return; }
  try { response.setHeader('Content-Type', types[path.extname(file)]); response.end(await readFile(path.join(root, 'public', file))); }
  catch { response.writeHead(500).end('Could not load app'); }
});
const heartbeat = setInterval(() => { for (const response of browsers) response.write(': heartbeat\n\n'); }, 15000);
server.listen(port, '127.0.0.1', () => {
  port = server.address().port;
  const url = `http://127.0.0.1:${port}`;
  console.log(process.env.CALL_LIGHT_DESKTOP === '1'
    ? `CALL_LIGHT_READY ${JSON.stringify({ url })}` : `Center: ${url}`);
  connect(); claude.start();
});
server.on('error', error => { console.error(error.message); process.exit(1); });
function shutdown() {
  if (stopping) return;
  stopping = true; claude.stop(); clearInterval(heartbeat); clearTimeout(pendingPublish); socket?.destroy();
  for (const response of browsers) response.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
if (process.env.CALL_LIGHT_DESKTOP === '1') {
  // Parent death closes its end of this pipe, so even a crashed app leaves no daemon.
  process.stdin.resume();
  process.stdin.on('end', shutdown);
  process.stdin.on('error', shutdown);
}
