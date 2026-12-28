import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = path.join(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xc-'));
const env = { ...process.env, EXTPILOT_HOME: path.join(tmp, 'home') };
const dr = '/home/claude/real/dr';
let ctx, srv;
after(async () => { await ctx?.close(); srv?.close(); srv?.closeAllConnections(); });

test('Claude in Chrome drives the real Dark Reader through the web console only', async () => {
  // Serve the console at http://localhost:8787 (an allowed origin)
  const web = path.join(root, 'web');
  srv = http.createServer((q, r) => { if (q.url === '/site') { r.setHeader('content-type','text/html'); return r.end('<title>Site</title><body style="background:#fff">hi</body>'); } const f = path.join(web, q.url === '/' ? 'console.html' : q.url.slice(1)); try { r.setHeader('content-type', q.url.endsWith('.css') ? 'text/css' : q.url.endsWith('.js') ? 'text/javascript' : 'text/html'); r.end(fs.readFileSync(f)); } catch { r.statusCode = 404; r.end(); } }).listen(8787);
  const profile = path.join(tmp, 'profile'); fs.mkdirSync(profile, { recursive: true });
  execFileSync(process.execPath, [path.join(root, 'bin/extpilot.mjs'), 'install', '--user-data-dir', profile], { env });
  const list = [path.join(root, 'extension'), dr].join();
  ctx = await chromium.launchPersistentContext(profile, { headless: false, ignoreDefaultArgs: ['--disable-extensions'], executablePath: process.env.CHROME_PATH, args: [`--load-extension=${list}`, '--extensions-on-extension-urls'] });
  await new Promise((r) => setTimeout(r, 2500));
  const id = JSON.parse(fs.readFileSync(path.join(profile, 'NativeMessagingHosts/dev.extpilot.host.json'))).allowed_origins[0];
  // user approves Dark Reader in the popup
  const popup = await ctx.newPage(); await popup.goto(`${id}app.html`);
  await popup.locator('#list li', { hasText: 'Dark Reader' }).getByRole('button', { name: 'Full', exact: true }).click();
  await popup.waitForTimeout(800);
  // a real website is open, in dark mode off
  const site = await ctx.newPage(); await site.goto('http://localhost:8787/site'); await site.bringToFront();
  const bg = () => site.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const before = await bg(); // Dark Reader defaults on, so the real test is that a toggle reaches THIS tab, not the console

  // ===== From here, the "agent" ONLY navigates to an http page and clicks DOM — exactly what Claude in Chrome can do =====
  const agent = await ctx.newPage();
  await agent.goto('http://localhost:8787/');                        // navigate (http, allowed)
  await agent.getByText('Connected', { exact: false }).waitFor();    // read_page
  assert.match(await agent.locator('#pillText').innerText(), /Connected|allowed|Ready/);
  await agent.locator('#exts li', { hasText: 'Dark Reader' }).getByRole('button', { name: /Open/ }).click();  // click
  await agent.getByRole('button', { name: 'Off', exact: true }).waitFor(); // every control is now its own labelled button
  const text = await agent.locator('#controls').innerText();
  assert.match(text, /On/); assert.match(text, /Brightness/);        // the agent can read the extension's controls
  await agent.getByRole("button", { name: "Off", exact: true }).click();             // click "Off" — no coordinates, no ambiguity
  await site.waitForTimeout(900);
  const after = await bg();
  assert.notEqual(after, before, 'toggling in the console changed the real site tab');
  assert.equal(after, 'rgb(255, 255, 255)', 'the user\'s site — not the console — responded to the console-driven toggle');
});
