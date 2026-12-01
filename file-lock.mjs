import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class FileLockError extends Error {}

export class FileLock {
  constructor(file) { this.locks = `${file}.locks`; }
  async leases() {
    const entries = [];
    for (const name of await readdir(this.locks)) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
      const file = path.join(this.locks, name);
      try {
        const lease = JSON.parse(await readFile(file, 'utf8'));
        if (name !== `${lease.id}.json` || !Number.isSafeInteger(lease.pid) || lease.pid < 1
          || !Number.isSafeInteger(lease.ticket) || lease.ticket < 0 || typeof lease.choosing !== 'boolean') {
          throw new FileLockError('An unreadable save is holding the file lock.');
        }
        try { process.kill(lease.pid, 0); }
        catch (error) {
          if (error.code === 'ESRCH') {
            // UUID paths are never reused: cleanup cannot remove a newer owner's lease.
            await unlink(file).catch(() => {});
            continue;
          }
          if (error.code !== 'EPERM') throw error;
        }
        entries.push(lease);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return entries;
  }
  async acquire() {
    await mkdir(this.locks, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const file = path.join(this.locks, `${id}.json`);
    const temporary = `${file}.tmp`;
    const lease = { id, pid: process.pid, ticket: 0, choosing: true };
    const publish = async () => {
      await writeFile(temporary, JSON.stringify(lease), { mode: 0o600 });
      await rename(temporary, file);
    };
    try {
      // Bakery ordering: publish choosing before reading tickets, then order by
      // (ticket, UUID). A later writer cannot overtake a writer already saving.
      await publish();
      lease.ticket = Math.max(0, ...(await this.leases()).map(entry => entry.ticket)) + 1;
      lease.choosing = false;
      await publish();
      for (let attempt = 0; attempt < 60; attempt++) {
        const waiting = (await this.leases()).some(other => other.id !== id
          && (other.choosing || other.ticket < lease.ticket || (other.ticket === lease.ticket && other.id < id)));
        if (!waiting) return file;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new FileLockError('Another window is saving. Try again.');
    } catch (error) {
      await unlink(file).catch(() => {});
      throw error;
    } finally { await unlink(temporary).catch(() => {}); }
  }
}
