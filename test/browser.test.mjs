// The zero-setup path: nothing installed, one tool call, a working browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = path.join(import.meta.dirname, '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'xb-'));
const env = { ...process.env, HOME: home, EXTPILOT_HOME: path.join(home, 'xp'), EXTPILOT_CHROME: process.env.CHROME_PATH || chromium.executablePath(), EXTPILOT_CHROME_ARGS: `--no-sandbox --remote-debugging-port=9377 --load-extension=${path.join(root, 'test/fixtures/notes')}` };
const servers = [];
function client() {
  const p = spawn(process.execPath, [path.join(root, 'bin/extpilot.mjs')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  servers.push(p);
  const w = new Map(); let n = 1, b = '';
  p.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); w.get(m.id)?.(m); } });
  const call = async (name, args = {}) => { const id = n++; const r = await new Promise((ok) => { w.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n'); }); return (r.result.isError ? 'ERR ' : '') + r.result.content[0].text; };
  return { call, p };
}
const stateFile = path.join(env.EXTPILOT_HOME, 'browser.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function closeAll() { const b = await chromium.connectOverCDP('http://127.0.0.1:9377'); const s = await b.newBrowserCDPSession(); await s.send('Browser.close').catch(() => {}); for (let i = 0; i < 50 && fs.existsSync(stateFile); i++) await sleep(100); }
after(async () => { for (const p of servers) p.kill(); if (fs.existsSync(stateFile)) await closeAll().catch(() => {}); });

test('one call opens a ready browser, and it survives the server closing', async () => {
  const a = client();
  assert.match(await a.call('status'), /call open_browser/);
  assert.match(await a.call('open_browser'), /"already_open": false[\s\S]*"connected": true/);
  assert.match(await a.call('open_extension', { extension: 'Quick Notes' }), /not allowed yet/, 'setup does not skip approval');
  const b = await chromium.connectOverCDP('http://127.0.0.1:9377');
  const id = JSON.parse(fs.readFileSync(path.join(env.EXTPILOT_HOME, 'browser/NativeMessagingHosts/dev.extpilot.host.json'))).allowed_origins[0];
  const app = await b.contexts()[0].newPage(); await app.goto(`${id}app.html`);
  await app.locator('#list li', { hasText: 'Quick Notes' }).getByRole('button', { name: 'Full', exact: true }).click();
  await sleep(800);
  assert.match(await a.call('open_extension', { extension: 'Quick Notes' }), /heading "Quick Notes"/);
  a.p.kill(); await sleep(500);
  const c = client();
  assert.match(await c.call('open_browser'), /"already_open": true/);
  assert.match(await c.call('status'), /Quick Notes \(full\)/);
  await closeAll();
  assert.ok(!fs.existsSync(stateFile), 'keeper cleans up');
  assert.match(await c.call('status'), /call open_browser/);
  assert.match(await c.call('open_browser'), /Quick Notes \(full\)/, 'approvals are remembered');
});
