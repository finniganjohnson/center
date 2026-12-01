import { randomUUID } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { FileLock, FileLockError } from './file-lock.mjs';

const limits = { company: 160, role: 200, contact: 240, nextStep: 500, notes: 8000, lastCallDate: 10, lastMessageDate: 10, lastMessageTime: 5, replyStatus: 14, status: 6 };
const defaults = { role: '', contact: '', nextStep: '', notes: '', lastCallDate: '', lastMessageDate: '', lastMessageTime: '', replyStatus: 'unreplied', status: 'open' };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

class LeadError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) {
    throw new LeadError(400, 'Send a JSON object with at least one lead field.');
  }
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(limits, key)) throw new LeadError(400, `Unknown field: ${key}`);
    if (typeof value !== 'string' || value.length > limits[key]) throw new LeadError(400, `Invalid ${key}.`);
    result[key] = value.trim();
  }
  if (result.company === '') throw new LeadError(400, 'Enter a company name.');
  if (result.status !== undefined && !['open', 'closed'].includes(result.status)) throw new LeadError(400, 'Status must be open or closed.');
  if (result.replyStatus !== undefined && !['unreplied', 'inConversation'].includes(result.replyStatus)) {
    throw new LeadError(400, 'Choose a valid reply status.');
  }
  if (result.lastMessageTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(result.lastMessageTime)) {
    throw new LeadError(400, 'Use HH:MM for the last message time.');
  }
  for (const key of ['lastCallDate', 'lastMessageDate']) {
    const value = result[key];
    if (!value) continue;
    const date = new Date(value + 'T00:00:00Z');
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new LeadError(400, `Use a valid YYYY-MM-DD date for ${key}.`);
    }
  }
  return result;
}

export class LeadsStore {
  constructor(file) { this.file = file; this.lock = new FileLock(file); }
  async list() {
    let data;
    try { data = await readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const board = JSON.parse(data);
    if (board.version !== 1 || !Array.isArray(board.leads)) throw new Error('Unsupported leads file.');
    return board.leads.map(lead => ({ ...defaults, ...lead }));
  }

  async change(method, id, input, expected) {
    const patch = method === 'DELETE' ? {} : fields(input);
    if (method === 'POST' && !patch.company) throw new LeadError(400, 'Enter a company name.');
    const lease = await this.lock.acquire();
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      const leads = await this.list();
      const index = leads.findIndex(lead => lead.id === id);
      const current = leads[index];
      const now = new Date().toISOString();
      let lead;
      if (patch.lastMessageDate === '' && patch.lastMessageTime === undefined) patch.lastMessageTime = '';
      if (patch.lastMessageTime && !(patch.lastMessageDate ?? current?.lastMessageDate)) {
        throw new LeadError(400, 'Set a last message date when recording a time.');
      }
      if (method === 'POST') {
        if (current) throw new LeadError(409, 'A lead already exists with that ID.');
        lead = { id, ...defaults, ...patch, version: 1, createdAt: now, updatedAt: now };
        leads.unshift(lead);
      } else {
        if (!current) throw new LeadError(404, 'Lead not found.');
        if (expected !== undefined && expected !== `"${current.version}"`) {
          throw new LeadError(412, 'This lead changed. Reopen it to review the latest version.');
        }
        if (method === 'DELETE') leads.splice(index, 1);
        else {
          lead = { ...current, ...patch, version: current.version + 1, updatedAt: now };
          leads[index] = lead;
        }
      }
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ version: 1, leads })); await file.sync(); }
      finally { await file.close(); }
      await rename(temporary, this.file);
      return lead;
    } finally {
      await unlink(temporary).catch(() => {});
      await unlink(lease);
    }
  }
}

async function readInput(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new LeadError(415, 'Send application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) throw new LeadError(413, 'Lead data exceeds 64 KiB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new LeadError(400, 'Invalid JSON.'); }
}

export async function serveLeads(request, response, store, pathname, origins) {
  const reply = (status, data) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  };
  try {
    if ((request.headers.origin !== undefined && !origins.includes(request.headers.origin)) || request.headers['sec-fetch-site'] === 'cross-site') {
      throw new LeadError(403, 'Use the local Center API.');
    }
    const id = pathname.slice('/api/leads/'.length);
    if (pathname !== '/api/leads' && !uuid.test(id)) throw new LeadError(404, 'Unknown lead route.');
    const method = request.method;
    if (method === 'GET') {
      const leads = await store.list();
      if (!id) return reply(200, { leads });
      const lead = leads.find(item => item.id === id.toLowerCase());
      if (!lead) throw new LeadError(404, 'Lead not found.');
      response.setHeader('ETag', `"${lead.version}"`);
      return reply(200, lead);
    }
    const allowed = id ? ['PATCH', 'DELETE'] : ['POST'];
    if (!allowed.includes(method)) {
      response.setHeader('Allow', ['GET', ...allowed].join(', '));
      throw new LeadError(405, 'Method not allowed.');
    }
    const input = method === 'DELETE' ? undefined : await readInput(request);
    let target = id.toLowerCase();
    if (method === 'POST') {
      target = input?.id ?? randomUUID();
      if (typeof target !== 'string' || !uuid.test(target)) throw new LeadError(400, 'Use a UUID for id.');
      target = target.toLowerCase();
      if (input && typeof input === 'object') delete input.id;
    }
    const lead = await store.change(method, target, input, request.headers['if-match']);
    if (method === 'DELETE') return reply(204);
    if (method === 'POST') response.setHeader('Location', `/api/leads/${lead.id}`);
    response.setHeader('ETag', `"${lead.version}"`);
    reply(method === 'POST' ? 201 : 200, lead);
  } catch (error) {
    if (error instanceof LeadError) return reply(error.status, { error: error.message });
    if (error instanceof FileLockError) return reply(503, { error: error.message });
    reply(500, { error: 'Could not access your saved leads.' });
  }
}
