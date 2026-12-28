#!/usr/bin/env node
// Started by the browser. Relays between the extension (stdio) and MCP servers (a private local socket).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { encode, frameReader, lineReader } from './framing.mjs';
import { runDir, socketPath } from './paths.mjs';

const MAX_TO_BROWSER = 1024 * 1024; // the browser drops the connection above this
fs.mkdirSync(runDir(), { recursive: true, mode: 0o700 });
fs.chmodSync(runDir(), 0o700);
const info = path.join(runDir(), `${process.pid}.json`);
const sock = socketPath(process.pid);
const token = randomBytes(32).toString('hex');
const waiting = new Map();
let next = 1;

const toBrowser = (m) => process.stdout.write(encode(m));
const goodToken = (t) => typeof t === 'string' && t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token));

const server = net.createServer((c) => {
  c.setEncoding('utf8');
  let client = null;
  const send = (m) => { if (!c.destroyed) c.write(JSON.stringify(m) + '\n'); };
  const timer = setTimeout(() => client || c.destroy(), 3000);
  c.on('data', lineReader((m) => {
    if (!client) {
      if (!goodToken(m.token)) return c.destroy();
      clearTimeout(timer); client = String(m.client || 'agent').slice(0, 40);
      return send({ ready: true });
    }
    const id = next++;
    const out = { id, method: m.method, params: m.params, client };
    if (Buffer.byteLength(JSON.stringify(out)) > MAX_TO_BROWSER) return send({ id: m.id, error: 'That request is too large (1 MB limit).' });
    waiting.set(id, (r) => send({ ...r, id: m.id }));
    c.once('close', () => waiting.delete(id));
    toBrowser(out);
  }, () => c.destroy()));
  c.setMaxListeners(0);
  c.on('error', () => {});
  c.on('close', () => clearTimeout(timer));
});

const quit = () => { for (const f of [info, sock]) { try { fs.unlinkSync(f); } catch {} } process.exit(0); };
server.on('error', quit);
try { if (process.platform !== 'win32') fs.unlinkSync(sock); } catch {}
server.listen(sock, () => {
  if (process.platform !== 'win32') fs.chmodSync(sock, 0o600);
  fs.writeFileSync(info, JSON.stringify({ pid: process.pid, socket: sock, token, started: Date.now() }), { mode: 0o600 });
  toBrowser({ type: 'ready' });
});

const read = frameReader((m) => { const cb = waiting.get(m.id); if (cb) { waiting.delete(m.id); cb(m); } });
process.stdin.on('data', (d) => { try { read(d); } catch { quit(); } });
process.stdin.on('end', quit);
process.stdout.on('error', quit);
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, quit);
