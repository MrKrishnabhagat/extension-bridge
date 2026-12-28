#!/usr/bin/env node
// The developer browser: a separate Chrome profile with extpilot loaded and the extension setting already on.
// Your everyday Chrome profile and its protections are left alone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lineReader } from './framing.mjs';
import { fileURLToPath } from 'node:url';
import { home } from './paths.mjs';
import { findNode, installHelper } from './setup.mjs';

export const profileDir = () => path.join(home(), 'browser');
const stateFile = () => path.join(home(), 'browser.json');
const controlSock = () => (process.platform === 'win32' ? `\\\\.\\pipe\\extpilot-browser-${process.pid}` : path.join(home(), 'browser.sock'));
const downloadsDir = () => path.join(home(), 'downloaded');

export function findChrome({ env = process.env, platform = process.platform, base = os.homedir(), exists = fs.existsSync } = {}) {
  if (env.EXTPILOT_CHROME) return env.EXTPILOT_CHROME;
  const list = platform === 'darwin'
    ? ['Google Chrome', 'Google Chrome Beta', 'Google Chrome for Testing', 'Chromium'].flatMap((n) => ['/Applications', path.posix.join(base, 'Applications')].map((d) => `${d}/${n}.app/Contents/MacOS/${n}`))
    : platform === 'win32'
      ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).map((d) => path.win32.join(d, 'Google\\Chrome\\Application\\chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const hit = list.find((f) => exists(f));
  if (!hit) throw new Error('Google Chrome was not found. Install it, or set EXTPILOT_CHROME to its program file.');
  return hit;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const state = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Opens the developer browser, or reports the one already open. Resolves once extpilot is loaded in it. */
export async function openBrowser() {
  const s = state();
  if (s && alive(s.pid) && s.status !== 'failed') return { already_open: true };
  findChrome(); // fail early, with a clear message
  installHelper(profileDir());
  const { node, asNode } = findNode();
  fs.rmSync(stateFile(), { force: true });
  // Chrome closes when its debugging pipe closes, so a small detached keeper holds it, not this server.
  const keeper = spawn(node, [path.join(home(), 'src', 'browser.mjs'), '--keep'], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, EXTPILOT_HOME: home(), ...(asNode && { ELECTRON_RUN_AS_NODE: '1' }) } });
  keeper.on('error', () => {});
  keeper.unref();
  for (const end = Date.now() + 30000; Date.now() < end; await sleep(150)) {
    const now = state();
    if (now?.status === 'ready') return { already_open: false };
    if (now?.status === 'failed') throw new Error(`The developer browser did not start: ${now.error}`);
  }
  throw new Error('The developer browser took too long to start. Close it if it is open, then try again.');
}

/** Ask the running developer browser to download an extension and load it. Server-side. */
export async function loadFromUrl(url) {
  const s = state();
  if (!s || !alive(s.pid) || !s.control) throw new Error('The developer browser is not open. Call open_browser first.');
  return new Promise((ok, no) => {
    const c = net.connect(s.control);
    c.setEncoding('utf8');
    const t = setTimeout(() => c.destroy(new Error('timed out')), 120000);
    c.on('connect', () => c.write(JSON.stringify({ token: s.token, url }) + '\n'));
    c.on('data', lineReader((m) => { clearTimeout(t); c.end(); m.error ? no(new Error(m.error)) : ok(m); }));
    c.on('error', (e) => { clearTimeout(t); no(new Error(`Could not reach the developer browser: ${e.message}`)); });
  });
}

/** Bytes -> an unpacked extension folder. Accepts a .zip or a Chrome .crx (v2/v3). */
async function fetchAndUnpack(url) {
  let u; try { u = new URL(url); } catch { throw new Error('Give a full http(s) link to a .zip or .crx file.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) links are allowed.');
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status}).`);
  let buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 100 * 1024 * 1024) throw new Error('That file is over 100 MB; too large to load.');
  // A .crx wraps a zip; jump to the first local-file header so unzip sees a clean archive.
  if (buf.subarray(0, 4).toString() === 'Cr24') { const z = buf.indexOf(Buffer.from('PK\x03\x04')); if (z < 0) throw new Error('That .crx has no zip inside it.'); buf = buf.subarray(z); }
  fs.mkdirSync(downloadsDir(), { recursive: true });
  const dir = fs.mkdtempSync(path.join(downloadsDir(), 'x-'));
  const zip = path.join(dir, 'ext.zip');
  fs.writeFileSync(zip, buf);
  try { execFileSync(process.platform === 'win32' ? 'tar' : 'unzip', process.platform === 'win32' ? ['-xf', zip, '-C', dir] : ['-oq', zip, '-d', dir], { stdio: 'ignore' }); }
  catch { throw new Error('Could not unzip the file. On Linux or macOS the `unzip` command must be installed.'); }
  fs.rmSync(zip, { force: true });
  // Some stores nest the real extension one folder down; find the manifest.
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
    const sub = fs.readdirSync(dir).map((n) => path.join(dir, n)).find((d) => fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'manifest.json')));
    if (sub) return sub;
    throw new Error('No manifest.json in the downloaded file; it is not an unpacked extension.');
  }
  return dir;
}

async function keep() {
  const save = (status, error) => fs.writeFileSync(stateFile(), JSON.stringify({ pid: process.pid, status, error }), { mode: 0o600 });
  save('starting');
  const token = randomBytes(24).toString('hex');
  let nextCmd = 2, ready = false;
  const pending = new Map();
  const sendCDP = (method, params) => new Promise((ok, no) => { const id = nextCmd++; pending.set(id, { ok, no }); chrome.stdio[3].write(JSON.stringify({ id, method, params }) + '\0'); });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const chrome = spawn(findChrome(), [`--user-data-dir=${profileDir()}`, '--no-first-run', '--no-default-browser-check',
    '--extensions-on-extension-urls', // the point of this browser
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', // needed only to load extpilot; no port is opened
    ...(process.env.EXTPILOT_CHROME_ARGS?.split(' ').filter(Boolean) || [])], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env });
  const fail = (e) => { save('failed', e); chrome.kill(); process.exit(1); };
  chrome.on('error', (e) => fail(e.message));
  chrome.on('exit', (code) => { if (!ready) fail(`Chrome closed during start (code ${code}).`); fs.rmSync(stateFile(), { force: true }); process.exit(0); });
  for (const f of [3, 4]) chrome.stdio[f].on('error', () => {});
  let buf = '';
  chrome.stdio[4].setEncoding('utf8');
  chrome.stdio[4].on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      if (m.id === 1) { if (m.error) return fail(m.error.message); ready = true; continue; }
      const w = pending.get(m.id); if (w) { pending.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); }
    }
  });
  chrome.stdio[3].write(JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: path.join(home(), 'extension') } }) + '\0');

  const good = (t) => typeof t === 'string' && t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token));
  const srv = net.createServer((c) => {
    c.setEncoding('utf8');
    const reply = (m) => { if (!c.destroyed) c.write(JSON.stringify(m) + '\n'); c.end(); };
    const kill = setTimeout(() => c.destroy(), 125000);
    c.on('error', () => {});
    c.on('data', lineReader(async (m) => {
      if (!good(m.token)) return c.destroy();
      try { const dir = await fetchAndUnpack(m.url); const { id } = await sendCDP('Extensions.loadUnpacked', { path: dir }); reply({ id }); }
      catch (e) { reply({ error: e.message }); }
      finally { clearTimeout(kill); }
    }, () => c.destroy()));
  });
  try { if (process.platform !== 'win32') fs.rmSync(controlSock(), { force: true }); } catch {}
  srv.on('error', (e) => fail(`control socket: ${e.message}`));
  srv.listen(controlSock(), () => {
    if (process.platform !== 'win32') fs.chmodSync(controlSock(), 0o600);
    // Wait for the extpilot load (id 1) to finish before we report ready.
    const check = setInterval(() => { if (ready) { clearInterval(check); fs.writeFileSync(stateFile(), JSON.stringify({ pid: process.pid, status: 'ready', control: controlSock(), token }), { mode: 0o600 }); } }, 50);
  });
}
if (process.argv[2] === '--keep' && process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) keep();
