import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const exec = promisify(execFile);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const desktopId = /^local_[A-Za-z0-9-]{1,64}$/;

export function claudeStatus(session, ready = false) {
  const status = session.status || session.state;
  if (['busy', 'running'].includes(status)) return 'working';
  // Background inventory includes persisted blocked jobs long after their last run.
  // That state alone does not establish a current user-input request.
  if (session.kind === 'background' && status === 'blocked') return 'paused';
  if (['waiting', 'blocked'].includes(status)) return 'attention';
  if (['failed', 'error'].includes(status)) return 'error';
  if (status === 'idle') return ready ? 'ready' : 'idle';
  return 'unknown';
}

export function claudeTarget(session, metadata) {
  if (metadata?.sessionId === session.sessionId && metadata.entrypoint === 'claude-desktop' && desktopId.test(metadata.hostSessionId)) {
    return { kind: 'desktop', url: `claude://code/continue?session=${encodeURIComponent(metadata.hostSessionId)}`, label: 'Open Claude desktop' };
  }
  if (session.kind === 'background') return { kind: 'copy', text: `claude attach ${session.sessionId}`, label: 'Copy terminal attach command' };
  return { kind: 'details', text: `This Claude session is running outside Claude desktop. Return to its editor or terminal. Session ID: ${session.sessionId}`, label: 'Show session details' };
}

export class ClaudeMonitor {
  records = new Map(); connected = false; updates = 0; stopped = false;
  abort = new AbortController();
  message = 'Connecting to Claude Code…';
  constructor(onChange) { this.onChange = onChange; }
  start() { this.poll(); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.abort.abort(); }
  acknowledge(key) { const record = this.records.get(key); if (record) record.ready = false; this.onChange(); }
  getTarget(key) { return this.records.get(key)?.target; }
  async poll() {
    try {
      const { stdout } = await exec(process.env.CLAUDE_BIN || path.join(os.homedir(), '.local/bin/claude'), ['agents', '--json'], { timeout: 5000, maxBuffer: 2 * 1024 * 1024, signal: this.abort.signal });
      const sessions = JSON.parse(stdout);
      if (!Array.isArray(sessions)) throw new Error('Unexpected Claude response');
      const next = new Map();
      await Promise.all(sessions.filter(session => uuid.test(session.sessionId)).map(async session => {
        let metadata;
        if (Number.isSafeInteger(session.pid) && session.pid > 0) {
          try { metadata = JSON.parse(await readFile(path.join(os.homedir(), '.claude/sessions', `${session.pid}.json`), 'utf8')); } catch {}
        }
        const key = `claude:${session.sessionId}`;
        const previous = this.records.get(key);
        const rawStatus = session.status || session.state;
        const ready = rawStatus === 'idle' && (previous?.ready || ['busy', 'running', 'waiting', 'blocked'].includes(previous?.rawStatus));
        next.set(key, { key, id: session.sessionId, provider: 'claude', kind: session.kind, title: session.name || 'Claude session',
          project: path.basename(session.cwd || 'Claude'), rawStatus, ready: Boolean(ready),
          receivedAt: Date.now(), target: claudeTarget(session, metadata),
        });
      }));
      this.records = next; this.connected = true; this.updates++;
      this.message = `Claude connected · ${next.size} available sessions`;
    } catch {
      this.connected = false; this.message = 'Claude unavailable · retrying';
    }
    if (this.stopped) return;
    this.onChange(); this.timer = setTimeout(() => this.poll(), 2000);
  }
  threads() {
    return [...this.records.values()].map(record => ({
      key: record.key, id: record.id, provider: 'claude', title: record.title, project: record.project,
      status: this.connected ? claudeStatus({ status: record.rawStatus, kind: record.kind }, record.ready) : 'unknown',
      receivedAt: record.receivedAt, targetKind: record.target.kind, actionLabel: record.target.label,
    }));
  }
}
