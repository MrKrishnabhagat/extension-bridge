// Finds the running helper and sends it requests.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { lineReader } from './framing.mjs';
import { runDir } from './paths.mjs';

export const NOT_CONNECTED = `The browser is not connected to Browser Extension Bridge. Easiest fix: call open_browser, which opens a separate developer browser with everything set up.
To use the user's everyday Chrome instead, ask them to check that:
1. The browser is open.
2. The Browser Extension Bridge extension is loaded and turned on at chrome://extensions.
3. The local helper is installed. The Claude desktop add-on does this when it starts; otherwise run: npx -y github:MrKrishnabhagat/extension-bridge install
After fixing any of these, click the Browser Extension Bridge icon once to reconnect.
Clicking the Browser Extension Bridge icon in the toolbar shows which step is missing.`;

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function instances() {
  let files = [];
  try { files = fs.readdirSync(runDir()).filter((f) => f.endsWith('.json')); } catch {}
  return files.flatMap((f) => {
    const p = path.join(runDir(), f);
    try {
      const i = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (isAlive(i.pid)) return [i];
      fs.unlinkSync(p); if (process.platform !== 'win32') fs.rmSync(i.socket, { force: true });
    } catch {}
    return [];
  }).sort((a, b) => b.started - a.started);
}

export class Bridge {
  #socket = null; #opening = null; #waiting = new Map(); #next = 1;
  client = 'agent';

  async #connect() {
    if (this.#socket && !this.#socket.destroyed) return;
    this.#opening ??= (async () => {
      for (const i of instances()) { const s = await this.#try(i).catch(() => null); if (s) { this.#socket = s; return; } }
      throw new Error(NOT_CONNECTED);
    })().finally(() => { this.#opening = null; });
    return this.#opening;
  }
  #try(i) {
    return new Promise((ok, no) => {
      const s = net.connect(i.socket);
      s.setEncoding('utf8');
      const t = setTimeout(() => s.destroy(new Error('timeout')), 3000);
      s.once('connect', () => s.write(JSON.stringify({ token: i.token, client: this.client }) + '\n'));
      s.on('data', lineReader((m) => {
        if (m.ready) { clearTimeout(t); return ok(s); }
        const w = this.#waiting.get(m.id);
        if (!w) return;
        this.#waiting.delete(m.id); clearTimeout(w.t);
        m.error ? w.no(new Error(m.error)) : w.ok(m.result);
      }));
      s.on('error', () => {});
      s.on('close', () => {
        clearTimeout(t); no(new Error('closed'));
        if (this.#socket !== s) return;
        this.#socket = null;
        for (const w of this.#waiting.values()) { clearTimeout(w.t); w.no(new Error('The browser disconnected during this action. Check its result before trying again.')); }
        this.#waiting.clear();
      });
    });
  }
  async request(method, params, ms = 60000) {
    await this.#connect();
    return new Promise((ok, no) => {
      const id = this.#next++;
      const t = setTimeout(() => { this.#waiting.delete(id); no(new Error(`No answer from the browser after ${ms / 1000}s. The action may still have happened, so check before repeating it.`)); }, ms);
      this.#waiting.set(id, { ok, no, t });
      this.#socket.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  close() { this.#socket?.destroy(); }
}
