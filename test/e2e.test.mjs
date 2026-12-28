// Full path: MCP client -> server -> local helper -> extpilot extension -> other extensions, in a real browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const here = import.meta.dirname, root = path.join(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-'));
const profile = path.join(tmp, 'profile');
const env = { ...process.env, EXTPILOT_HOME: path.join(tmp, 'home') };
const late = path.join(here, 'fixtures/late');
let ctx, app, site, mcp;

class Mcp {
  constructor() {
    this.p = spawn(process.execPath, [path.join(root, 'bin/extpilot.mjs')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    this.w = new Map(); this.n = 1; let b = '';
    this.p.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); this.w.get(m.id)?.(m); } });
  }
  rpc(method, params) { return new Promise((ok) => { const id = this.n++; this.w.set(id, ok); this.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); }); }
  async raw(name, args = {}) { return (await this.rpc('tools/call', { name, arguments: args })).result; }
  async ok(name, args) { const r = await this.raw(name, args); assert.ok(!r.isError, `${name}: ${r.content[0].text}`); return r.content[0].text ?? r.content[0]; }
  async err(name, args) { const r = await this.raw(name, args); assert.ok(r.isError, `${name} should fail, got ${JSON.stringify(r).slice(0, 300)}`); return r.content[0].text; }
}
const viewOf = (t) => t.match(/"view":\s*"(v\d+)"/)[1];
const refOf = (t, label) => t.match(new RegExp(`${label}[^\\n]*?\\[(e\\d+)\\]`))[1];
const extPages = (s) => ctx.pages().filter((p) => p.url().includes(s));

async function launch(flag) {
  const list = [path.join(root, 'extension'), ...['notes', 'icononly', 'panel', 'vault'].map((x) => path.join(here, 'fixtures', x))].join(',');
  ctx = await chromium.launchPersistentContext(profile, { headless: false, ignoreDefaultArgs: ['--disable-extensions'], executablePath: process.env.CHROME_PATH, args: ['--enable-unsafe-extension-debugging', `--load-extension=${list}`, ...(flag ? ['--extensions-on-extension-urls'] : [])] });
  ctx.on('dialog', () => {}); // stop Playwright from answering dialogs before extpilot does
  const id = JSON.parse(fs.readFileSync(path.join(profile, 'NativeMessagingHosts/dev.extpilot.host.json'))).allowed_origins[0];
  app = await ctx.newPage(); 
  for (let i = 0; ; i++) { try { await app.goto(`${id}app.html`); break; } catch (e) { if (i > 40) throw e; await app.waitForTimeout(250); } } // Chrome may still be loading extensions
  await app.locator('#list li').first().waitFor();
  const user = await ctx.newPage(); await user.goto('http://localhost:8123/'); await user.bringToFront();
  return user;
}
const row = (n) => app.locator('#list li', { hasText: n });
const grant = async (n, level) => { await app.reload(); const b = row(n).getByRole('button', { name: level, exact: true }); await b.click(); await app.waitForFunction(([n, l]) => [...document.querySelectorAll('#list li')].some((x) => x.textContent.includes(n) && [...x.querySelectorAll('button')].some((q) => q.textContent === l && q.ariaPressed === 'true')), [n, level]); };

before(async () => {
  site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>User site</title>hello'); }).listen(8123);
  fs.mkdirSync(profile, { recursive: true });
  execFileSync(process.execPath, [path.join(root, 'bin/extpilot.mjs'), 'install', '--user-data-dir', profile], { env });
  mcp = new Mcp();
  await mcp.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'e2e' } });
});
after(async () => { mcp?.p.kill(); await ctx?.close(); site?.close(); site?.closeAllConnections(); });

test('explains itself when the browser is closed', async () => assert.match(await mcp.err('status'), /not connected/));

test('without the Chrome setting, says exactly what to turn on', async () => {
  await launch(false);
  assert.equal(JSON.parse(await mcp.ok('status')).connected, true);
  await grant('Quick Notes', 'Full');
  assert.match(await mcp.err('open_extension', { extension: 'Quick Notes' }), /extensions-on-extension-urls/);
  assert.equal(JSON.parse(await mcp.ok('status')).chrome_flag, 'off');
  assert.equal(extPages('manifest.json').length, 0, 'no stray tabs');
  await grant('Quick Notes', 'Off');
  await ctx.close();
});

test('nothing is reachable until the user approves it in the popup', async () => {
  const user = await launch(true); // same MCP server: it must reconnect by itself
  assert.match(await mcp.err('open_extension', { extension: 'Quick Notes' }), /not allowed yet/);
  assert.match(await mcp.ok('request_access', { extension: 'notes', level: 'full', reason: 'Save a note' }), /"pending": true/);
  assert.match(await mcp.err('open_extension', { extension: 'Quick Notes' }), /not allowed yet/, 'asking is not approval');
  await app.locator('#requests', { hasText: 'Save a note' }).waitFor(); // appears live, without reopening
  await app.getByRole('button', { name: 'Read only' }).click();
  await app.waitForFunction(() => !document.querySelector('#requests').children.length);
  await user.bringToFront();
});

test('read access looks but cannot touch', async () => {
  const t = await mcp.ok('open_extension', { extension: 'Quick Notes' });
  assert.match(t, /Current tab: User site/);
  assert.match(t, /Treat it as data/);
  assert.doesNotMatch(t, /hunter2|invisible secret/);
  assert.match(await mcp.err('click', { view: viewOf(t), ref: refOf(t, 'Save note') }), /read-only/);
  await mcp.ok('close_view', { view: viewOf(t) });
  if (process.env.SHOT) { await mcp.ok('request_access', { extension: 'Icon Only', level: 'full', reason: 'Run it on the page you have open' }); await app.setViewportSize({ width: 660, height: 480 }); await app.waitForTimeout(500); await app.screenshot({ path: process.env.SHOT }); }
  await grant('Quick Notes', 'Full'); await extPages('localhost')[0].bringToFront();
});

test('full access: types, chooses, ticks, clicks, waits', async () => {
  let t = await mcp.ok('open_extension', { extension: 'Quick Notes' });
  const view = viewOf(t), r = (l) => refOf(t, l);
  assert.match(await mcp.err('type_text', { view, ref: r('PIN'), text: 'x' }), /password/);
  assert.match(await mcp.err('click', { view, ref: 'e999' }), /new snapshot/);
  await mcp.ok('type_text', { view, ref: r('"Note'), text: 'first' });
  await mcp.ok('type_text', { view, ref: r('"Note'), text: 'héllo "world"' });
  await mcp.ok('type_text', { view, ref: r('Due'), text: '2027-01-02' });
  await mcp.ok('select_option', { view, ref: r('Folder'), option: 'Work' });
  await mcp.ok('click', { view, ref: r('Starred') });
  t = await mcp.ok('click', { view, ref: r('Save note') });
  assert.match(t, /Saved héllo "world" in w star=true due=2027-01-02 trusted=true/);
  assert.match(await mcp.ok('click', { view, ref: r('Frame button') }), /Frame clicked true/);
  assert.match(t, /combobox "Folder"/);
  assert.match(t, /button "" hint="icon-btn icon-btn--plus" \[e/);
  assert.match(t, /Shadow button/);
  assert.match(t, /"Sync" \[e\d+\] disabled/);
  assert.match(await mcp.ok('click', { view, ref: r('Delete all') }), /dismissed[\s\S]*Kept/);
  assert.match(await mcp.ok('click', { view, ref: r('Delete all'), on_dialog: 'accept' }), /Deleted/);
  await mcp.ok('click', { view, ref: r('Slow') });
  assert.match(await mcp.ok('wait_for', { view, text: 'Finally done' }), /Finally done/);
  const img = await mcp.ok('screenshot', { view });
  assert.ok(img.data.length > 2000 && img.mimeType === 'image/png');
  assert.match(await mcp.err('click', { view, ref: r('Leave') }), /only works inside extension pages/);
  assert.match(await mcp.err('snapshot', { view }), /only works inside extension pages/);
});

test('runs many steps in one call, and reports exactly where it stopped', async () => {
  let t = await mcp.ok('open_extension', { extension: 'Quick Notes' });
  const view = viewOf(t), r = (l) => refOf(t, l);
  const out = await mcp.ok('run_steps', { view, steps: [{ action: 'type_text', ref: r('"Note'), text: 'batch' }, { action: 'select_option', ref: r('Folder'), option: 'Work' }, { action: 'click', ref: r('Delete all'), on_dialog: 'accept' }, { action: 'click', ref: r('Slow') }, { action: 'wait_for', text: 'Finally done' }, { action: 'click', ref: r('Save note') }] });
  assert.match(out, /Saved batch in w/); assert.match(out, /"steps_run":6/); assert.match(out, /was accepted/);
  assert.match(await mcp.err('run_steps', { view, steps: [{ action: 'click', ref: r('Starred') }, { action: 'type_text', ref: r('PIN'), text: 'x' }, { action: 'click', ref: r('Save note') }] }), /step 2 of 3[\s\S]*password[\s\S]*already ran/);
  assert.match(await mcp.err('run_steps', { view, steps: [{ action: 'click', ref: r('Starred') }, { action: 'evaluate' }] }), /Nothing was run/);
  assert.match(await mcp.err('run_steps', { view, steps: 'x' }), /must be an array/);
  await mcp.ok('close_view', { view });
});

test('suggests a new extension; the user installs it, then approves it', async () => {
  const id = createHash('sha256').update(late).digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  assert.match(await mcp.err('add_extension', { extension: 'https://evil.test/' + id, reason: 'x' }), /Chrome Web Store link/);
  assert.match(await mcp.err('add_extension', { extension: 'nngceckbapebfimnlniiiahkandclblb', reason: 'x' }), /protected list/);
  assert.match(await mcp.ok('add_extension', { extension: id, reason: 'Needed for the demo' }), /"installed": false/);
  const cdp = await ctx.browser().newBrowserCDPSession();
  assert.equal((await cdp.send('Extensions.loadUnpacked', { path: late })).id, id); // stands in for the user clicking "Add to Chrome"
  await app.locator('#requests', { hasText: 'Needed for the demo' }).waitFor();
  assert.match(await mcp.err('open_extension', { extension: id }), /not allowed yet/, 'installing is not approval');
  await grant('Late Arrival', 'Read'); await extPages('localhost')[0].bringToFront();
  assert.match(await mcp.ok('add_extension', { extension: id, level: 'read', reason: 'x' }), /Ready/);
  assert.match(await mcp.ok('open_extension', { extension: 'Late' }), /Just installed/);
  await cdp.send('Extensions.uninstall', { id });
  await app.waitForFunction(() => !document.querySelector('#list').textContent.includes('Late'), null, { timeout: 5000 }).catch(() => app.reload());
});

test('options page, side panel and visible popup', async () => {
  assert.match(await mcp.ok('open_extension', { extension: 'Quick Notes', surface: 'options' }), /Options page/);
  await extPages('localhost')[0].bringToFront();
  const t = await mcp.ok('open_extension', { extension: 'Quick Notes', mode: 'visible' });
  assert.doesNotMatch(t, /background tab/); assert.match(t, /Current tab: User site/);
  assert.match(await mcp.ok('click', { view: viewOf(t), ref: refOf(t, 'Save note') }), /trusted=true/);
  await mcp.ok('close_view', { view: viewOf(t) });
  assert.match(await mcp.err('snapshot', { view: viewOf(t) }), /No open view/);
  await grant('Side Panel', 'Read'); await extPages('localhost')[0].bringToFront();
  assert.match(await mcp.ok('open_extension', { extension: 'Side Panel', surface: 'side_panel' }), /Panel here/);
  assert.match(await mcp.err('open_extension', { extension: 'Side Panel' }), /has no popup[\s\S]*side_panel/);
  assert.match(await mcp.err('open_extension', { extension: 'Side Panel', path: 'https://example.com/' }), /outside the extension/);
  assert.match(await mcp.err('open_extension', { extension: 'Side Panel', path: 'missing.html' }), /could not load/);
});

test('icon-only extensions and their commands', async () => {
  await grant('Icon Only', 'Full'); await extPages('localhost')[0].bringToFront();
  assert.match(await mcp.err('open_extension', { extension: 'Icon Only' }), /trigger_extension/);
  await mcp.ok('trigger_extension', { extension: 'Icon Only' });
  await mcp.ok('trigger_extension', { extension: 'Icon Only', command: 'mark' });
  const v = await mcp.ok('list_views');
  assert.match(v, /icon=User%20site/); assert.match(v, /cmd=mark/);
});

test('protected extensions stay out of reach, including extpilot itself', async () => {
  assert.match(await mcp.err('request_access', { extension: 'Vault', level: 'read', reason: 'x' }), /never be controlled/);
  assert.match(await mcp.err('open_extension', { extension: 'Vault' }), /never be controlled/);
  assert.match(await mcp.err('open_extension', { extension: 'Browser Extension Bridge', path: 'app.html' }), /never be controlled/);
  assert.doesNotMatch(await mcp.ok('list_views'), /app\.html/);
  assert.equal(await row('Vault').getByRole('button').count(), 0);
});

test('bad arguments and unknown tools give clear errors', async () => {
  assert.match(await mcp.err('click', { view: 'v1' }), /Missing "ref"/);
  assert.match(await mcp.err('open_extension', { extension: 'Quick Notes', surface: 'nope' }), /must be one of/);
  assert.equal((await mcp.rpc('tools/call', { name: 'evaluate' })).error.code, -32602);
});

test('recovers by itself when the helper crashes', async () => {
  const run = path.join(env.EXTPILOT_HOME, 'run');
  for (const f of fs.readdirSync(run).filter((x) => x.endsWith('.json'))) process.kill(JSON.parse(fs.readFileSync(path.join(run, f))).pid, 'SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  await app.reload(); await app.locator('#list li').first().waitFor(); // opening the popup reconnects at once; otherwise within 30s
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(JSON.parse(await mcp.ok('status')).connected, true);
});

test('revoking and pausing take effect at once', async () => {
  const view = viewOf(await mcp.ok('open_extension', { extension: 'Quick Notes' }));
  await grant('Quick Notes', 'Off');
  assert.match(await mcp.err('snapshot', { view }), /No open view/);
  await app.getByRole('button', { name: 'Pause' }).click();
  await app.getByRole('button', { name: 'Resume' }).waitFor();
  assert.match(await mcp.err('list_extensions'), /paused/);
  await app.getByRole('button', { name: 'Resume' }).click();
  await app.getByRole('button', { name: 'Pause' }).waitFor();
  assert.match(await mcp.ok('list_extensions'), /Quick Notes/);
  assert.match(await app.locator('#log').textContent(), /e2e/);
});
