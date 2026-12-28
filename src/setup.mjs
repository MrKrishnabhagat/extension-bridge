// Puts the local helper in place and registers it with installed browsers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOST_NAME, WINDOWS_KEYS, browsers, home } from './paths.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
export const launcher = () => path.join(home(), win ? 'host.bat' : 'host.sh');
const extensionId = () => {
  const { key } = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
  return createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
};
/** Folders to register in: installed browsers, plus any custom profile folder given. */
export function targets(custom) {
  const found = Object.entries(browsers()).filter(([, d]) => fs.existsSync(d));
  if (custom) found.push(['Custom profile', path.resolve(custom)]);
  return found.map(([name, d]) => [name, path.join(d, 'NativeMessagingHosts', `${HOST_NAME}.json`)]);
}

const works = (node, env) => { try { return +execFileSync(node, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } }).split('.')[0] >= 18; } catch { return false; } };
/**
 * The browser starts the helper later, on its own, so it needs a Node that keeps working.
 * Inside a desktop app our own process may be Electron: prefer a real Node, else run Electron as Node.
 */
export function findNode({ execPath = process.execPath, electron = process.versions.electron, base = os.homedir(), PATH = process.env.PATH || '' } = {}) {
  if (!electron) return { node: execPath };
  const exe = win ? 'node.exe' : 'node';
  const nvm = path.join(base, '.nvm/versions/node');
  let versions = []; try { versions = fs.readdirSync(nvm).sort((x, y) => y.localeCompare(x, undefined, { numeric: true })).map((v) => path.join(nvm, v, 'bin')); } catch {}
  const dirs = [...PATH.split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', path.join(base, '.homebrew/bin'), path.join(base, '.volta/bin'), path.join(base, '.local/bin'), ...versions, '/usr/bin'];
  for (const d of new Set(dirs)) { const f = path.join(d, exe); if (path.isAbsolute(f) && fs.existsSync(f) && works(f)) return { node: f }; }
  if (works(execPath, { ELECTRON_RUN_AS_NODE: '1' })) return { node: execPath, asNode: true };
  throw new Error('Node.js 18 or newer was not found. Install it from https://nodejs.org, then restart this app.');
}

/** Installs or repairs the helper. Prints nothing: the MCP server also calls this, and its stdout is the protocol. */
export function installHelper(custom) {
  const dir = home();
  const { node, asNode } = findNode();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Copied, not linked: the browser may not read folders such as Desktop on macOS, and npx caches get cleaned.
  for (const d of ['src', 'extension']) fs.cpSync(path.join(root, d), path.join(dir, d), { recursive: true });
  const host = path.join(dir, 'src', 'host.mjs');
  if (win) fs.writeFileSync(launcher(), `@echo off\r\n${asNode ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : ''}"${node}" "${host}" %*\r\n`);
  else {
    const q = (x) => `'${x.replaceAll("'", "'\\''")}'`;
    fs.writeFileSync(launcher(), `#!/bin/sh\nEXTPILOT_HOME=${q(dir)}${asNode ? ' ELECTRON_RUN_AS_NODE=1' : ''} exec ${q(node)} ${q(host)} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(launcher(), 0o755);
  }
  const manifest = JSON.stringify({ name: HOST_NAME, description: 'extpilot local helper', path: launcher(), type: 'stdio', allowed_origins: [`chrome-extension://${extensionId()}/`] }, null, 2);
  const done = [];
  if (win) {
    const f = path.join(dir, `${HOST_NAME}.json`);
    fs.writeFileSync(f, manifest);
    for (const [name, key] of Object.entries(WINDOWS_KEYS)) { execFileSync('reg', ['add', `${key}\\${HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', f, '/f'], { stdio: 'ignore' }); done.push(name); }
  } else for (const [name, f] of targets(custom)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, manifest); done.push(name); }
  return done;
}
