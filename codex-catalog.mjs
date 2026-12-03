import { execFile } from 'node:child_process';
import { lstat, readlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// Codex's desktop catalog contains titles and workspace paths alongside the set
// of active turns. Both parts come from one read-only SQLite snapshot.
export async function readCodexCatalog(codexHome) {
  const profile = path.join(os.homedir(), 'Library/Application Support/Codex');
  const lock = path.join(profile, 'SingletonLock');
  const [owner, stat] = await Promise.all([readlink(lock), lstat(lock)]);
  const pid = Number(owner.slice(owner.lastIndexOf('-') + 1));
  if (!Number.isSafeInteger(pid) || pid <= 0 || owner !== `${os.hostname()}-${pid}`) {
    throw new Error('Codex desktop profile is unavailable');
  }
  process.kill(pid, 0); // Check that the process owning the profile still exists.
  const started = Math.floor(stat.birthtimeMs);
  const query = `WITH active AS (
    SELECT DISTINCT thread_id FROM active_chat_turns
    WHERE profile = '${profile.replaceAll("'", "''")}' AND observed_at_ms >= ${started}
  ), recent AS (
    SELECT thread_id FROM local_thread_catalog
    WHERE host_id = 'local' AND missing_candidate = 0
    ORDER BY source_recency_at DESC LIMIT 50
  )
  SELECT c.thread_id AS id, c.display_title AS title, c.cwd, a.thread_id IS NOT NULL AS active
  FROM local_thread_catalog c LEFT JOIN active a ON a.thread_id = c.thread_id
  WHERE c.host_id = 'local' AND c.missing_candidate = 0
    AND (a.thread_id IS NOT NULL OR c.thread_id IN recent)`;
  const { stdout } = await exec('/usr/bin/sqlite3', ['-readonly', '-json', path.join(codexHome, 'sqlite/codex.db'), query],
    { timeout: 2000, maxBuffer: 2 * 1024 * 1024 });
  return { launch: `${owner}:${started}`, sessions: JSON.parse(stdout || '[]') };
}
