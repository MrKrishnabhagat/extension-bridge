import { blockReason, assertAllowed, isOwnPage, pageUrl, explainError, storeId, LEVELS } from './policy.js';
import { pageAgent } from './page.js';

const HOST = 'dev.extpilot.host';
const MAX_VIEWS = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => {
  let t;
  return Promise.race([p, new Promise((_, j) => { t = setTimeout(() => j(new Error(`${what} timed out after ${ms / 1000}s`)), ms); })]).finally(() => clearTimeout(t));
};

/* ---------- saved state ---------- */

const DEFAULT_TRUSTED = ['https://insquad.in', 'http://insquad.in', 'https://mrkrishnabhagat.github.io'];
const isLocalhost = (o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');
const normOrigin = (v) => { try { const u = new URL(String(v).trim()); return u.protocol === 'https:' || (u.protocol === 'http:' && isLocalhost(u.origin)) ? u.origin : null; } catch { return null; } };
const load = async () => ({ access: {}, requests: {}, wanted: {}, log: [], paused: false, flag: 'unknown', trusted: DEFAULT_TRUSTED, allowLocalhost: true, ...(await chrome.storage.local.get(['access', 'requests', 'wanted', 'log', 'paused', 'flag', 'trusted', 'allowLocalhost'])) });
let writes = Promise.resolve(); // one writer at a time, so updates never overwrite each other
const update = (fn) => (writes = writes.catch(() => {}).then(async () => { const s = await load(); fn(s); await chrome.storage.local.set(s); return s; }));
const setFlag = (flag) => update((s) => { s.flag = flag; });

async function badge() {
  const { paused } = await load();
  const n = (await catalog()).filter((e) => e.requested && !e.blocked).length;
  await chrome.action.setBadgeText({ text: paused ? 'II' : n ? String(n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: n && !paused ? '#c2410c' : '#475569' });
}

/* ---------- link to the local helper ---------- */

let port = null, linkError = 'not connected yet';
function connect() {
  if (port) return;
  try { port = chrome.runtime.connectNative(HOST); } catch (e) { linkError = e.message; return; }
  const mine = port;
  mine.onMessage.addListener(async (m) => {
    if (m.type === 'ready') { linkError = null; return; }
    if (!m.id) return;
    let reply;
    try { reply = { id: m.id, result: await handle(m.method, m.params || {}, m.client) }; }
    catch (e) { reply = { id: m.id, error: explainError(e.message) }; }
    try { mine.postMessage(reply); } catch {}
  });
  mine.onDisconnect.addListener(() => { linkError = chrome.runtime.lastError?.message || 'helper stopped'; if (port === mine) port = null; });
  mine.postMessage({ type: 'hello', version: chrome.runtime.getManifest().version });
}
chrome.alarms.create('link', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(() => { connect(); badge(); setFlag('unknown'); }); // flags can change on relaunch
chrome.runtime.onInstalled.addListener(({ reason }) => { connect(); badge(); if (reason === 'install') chrome.runtime.openOptionsPage(); });
connect();

/* ---------- extensions ---------- */

async function catalog() {
  const { access, requests } = await load();
  return (await chrome.management.getAll()).filter((e) => e.type === 'extension').map((e) => {
    const blocked = blockReason(e, chrome.runtime.id);
    return {
      id: e.id, name: e.name, version: e.version, description: e.description, enabled: e.enabled,
      access: blocked ? 'blocked' : access[e.id] || 'off', blocked,
      requested: requests[e.id]?.level, reason: requests[e.id]?.reason,
      optionsUrl: e.optionsUrl || null, permissions: e.permissions, hostPermissions: e.hostPermissions,
      canDebug: e.enabled && e.id !== chrome.runtime.id && e.permissions.includes('debugger'),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

async function find(query) {
  const all = await catalog();
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('Give an extension name or id.');
  let hits = all.filter((e) => e.id === q);
  if (!hits.length) hits = all.filter((e) => e.name.toLowerCase() === q);
  if (!hits.length) hits = all.filter((e) => e.name.toLowerCase().includes(q));
  if (!hits.length) throw new Error(`No installed extension matches "${query}". Call list_extensions.`);
  if (hits.length > 1) throw new Error(`"${query}" matches several extensions: ${hits.map((h) => `${h.name} (${h.id})`).join(', ')}. Use the id.`);
  return hits[0];
}

/** Every action passes through here, every time, so a permission change applies at once. */
async function authorize(ext, method) {
  if (ext.blocked) throw new Error(`"${ext.name}" can never be controlled: ${ext.blocked}.`);
  if (!ext.enabled) throw new Error(`"${ext.name}" is turned off in Chrome.`);
  assertAllowed(method, ext.access, ext.name);
}

// An extension the agent suggested was installed: put its access request in the popup straight away.
chrome.management.onInstalled.addListener(async (e) => {
  await update((s) => {
    const w = s.wanted[e.id];
    delete s.wanted[e.id];
    if (w && Date.now() - w.at < 24 * 3600e3 && !blockReason(e, chrome.runtime.id)) s.requests[e.id] = { level: w.level, reason: w.reason, at: Date.now() };
  });
  await badge();
});
// A reinstalled extension starts from Off again.
chrome.management.onUninstalled.addListener(async (id) => { await update((s) => { delete s.access[id]; delete s.requests[id]; }); await badge(); });

/* ---------- views: extension pages we are attached to ---------- */

const views = new Map();
let nextView = 1;
const same = (a, b) => (a.tabId ? a.tabId === b.tabId : a.targetId === b.targetId);
const raw = (dbg, method, params = {}, ms = 10000) => withTimeout(chrome.debugger.sendCommand(dbg, method, params), ms, method);

async function attach(dbg) {
  try { await chrome.debugger.attach(dbg, '1.3'); }
  catch (e) {
    if (/different extension/i.test(e.message)) await setFlag('off');
    else if (/already attached/i.test(e.message)) return;
    throw e;
  }
  await setFlag('on');
}
const targetOf = async (dbg) => (await chrome.debugger.getTargets()).find((t) => (dbg.tabId ? t.tabId === dbg.tabId : t.id === dbg.targetId));

async function evaluate(dbg, expression, { contextId, ms } = {}) {
  const r = await raw(dbg, 'Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true, userGesture: true }, ms);
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text).split('\n')[0].replace(/^(Uncaught )?Error: /, ''));
  return r.result.value;
}

async function register(ext, dbg, mode) {
  const v = { id: `v${nextView++}`, extId: ext.id, name: ext.name, dbg, mode, dialogs: [], onDialog: 'dismiss' };
  views.set(v.id, v);
  await raw(dbg, 'Page.enable');
  await raw(dbg, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  return v;
}

/** Calls the page agent in an isolated world, so the page itself cannot see or tamper with it. */
async function agent(v, call, ms) {
  const { frameTree } = await raw(v.dbg, 'Page.getFrameTree');
  if (frameTree.frame.unreachableUrl) throw new Error(`Chrome could not load ${frameTree.frame.unreachableUrl}. Check that the page exists.`);
  if (!isOwnPage(frameTree.frame.url, v.extId)) throw new Error(`This view left "${v.name}" and went to another page. Browser Extension Bridge only works inside extension pages.`);
  const { executionContextId } = await raw(v.dbg, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'extpilot' });
  return evaluate(v.dbg, `(${pageAgent})(); globalThis.__extpilot.${call}`, { contextId: executionContextId, ms });
}

async function viewFor(id, method) {
  const v = views.get(id);
  if (!v) throw new Error(`No open view "${id}". Call open_extension or list_views.`);
  await authorize(await find(v.extId), method);
  const t = await targetOf(v.dbg);
  if (!t) { views.delete(id); throw new Error('Target closed'); }
  if (!isOwnPage(t.url, v.extId)) throw new Error(`This view left "${v.name}" and went to another page. Browser Extension Bridge only works inside extension pages.`);
  return v;
}

const forget = (dbg) => { for (const [id, v] of views) if (same(v.dbg, dbg)) views.delete(id); };
chrome.debugger.onDetach.addListener(forget);
chrome.debugger.onEvent.addListener((src, method, p) => {
  if (method !== 'Page.javascriptDialogOpening') return;
  const v = [...views.values()].find((x) => same(x.dbg, src));
  if (!v) return;
  const accept = p.type === 'alert' || v.onDialog === 'accept';
  v.dialogs.push(`${p.type} "${p.message}" was ${accept ? 'accepted' : 'dismissed'}`);
  chrome.debugger.sendCommand(src, 'Page.handleJavaScriptDialog', { accept }).catch(() => {});
});

async function closeView(v) {
  views.delete(v.id);
  if (v.mode === 'background') await chrome.tabs.remove(v.dbg.tabId).catch(() => {});
  else if (v.mode === 'visible') await evaluate(v.dbg, 'window.close()').catch(() => {});
  await chrome.debugger.detach(v.dbg).catch(() => {});
}

async function userTab() {
  // The agent may be focused on the Browser Extension Bridge console; the extension should still act on the user's real page.
  const real = (await chrome.tabs.query({ windowType: 'normal' }))
    .filter((t) => /^https?:/.test(t.url || '') && !consoleTabs.has(t.id))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (real[0]) return real[0];
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!w || w.type !== 'normal') throw new Error('No normal browser window is open.');
  const [tab] = await chrome.tabs.query({ active: true, windowId: w.id });
  if (!tab) throw new Error('No open web page to act on.');
  return tab;
}

/** A quiet tab on the extension's own manifest.json: gives us its chrome.* APIs without running its code. */
async function helperTab(ext, near) {
  const tab = await chrome.tabs.create({ url: `chrome-extension://${ext.id}/manifest.json`, active: false, windowId: near.windowId });
  const dbg = { tabId: tab.id };
  try {
    await waitLoaded(tab.id);
    await attach(dbg);
    return dbg;
  } catch (e) { await chrome.tabs.remove(tab.id).catch(() => {}); throw e; }
}
async function waitLoaded(tabId, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if ((await chrome.tabs.get(tabId)).status === 'complete') return;
}

const surfacesExpr = (tabId) => `(async()=>{const m=chrome.runtime.getManifest();const own=u=>u?u.replace(location.origin+'/',''):null;
  return {popup:own(chrome.action?await chrome.action.getPopup({tabId:${tabId}}).catch(()=>m.action?.default_popup):m.browser_action?.default_popup||m.page_action?.default_popup),
  options:m.options_ui?.page||m.options_page||null, side_panel:m.side_panel?.default_path||null, has_action:!!m.action, commands:Object.keys(m.commands||{})}})()`;

async function open({ extension, surface = 'popup', path, mode = 'background', max_chars }) {
  const ext = await find(extension);
  await authorize(ext, 'open');
  if (views.size >= MAX_VIEWS) throw new Error(`${MAX_VIEWS} views are already open. Close one with close_view.`);
  const near = await userTab();
  const helper = await helperTab(ext, near);
  let keep = false, note = '';
  try {
    const has = await evaluate(helper, surfacesExpr(near.id));
    const page = path || has[surface];
    if (!page) {
      const other = ['popup', 'options', 'side_panel'].filter((k) => has[k]);
      throw new Error(`"${ext.name}" has no ${surface.replace('_', ' ')}. ${other.length ? `It has: ${other.join(', ')}.` : ''}${surface === 'popup' && has.has_action ? ' Its icon runs an action instead: use trigger_extension.' : ''}`);
    }
    const url = pageUrl(ext.id, page);
    if (mode === 'visible' && !path && surface !== 'options') {
      const before = new Set((await chrome.debugger.getTargets()).map((t) => t.id));
      const call = surface === 'popup' ? `chrome.action.openPopup({windowId:${near.windowId}})` : `chrome.sidePanel.open({windowId:${near.windowId}})`;
      const err = await evaluate(helper, `${call}.then(()=>null,e=>e.message)`).catch((e) => e.message);
      let t;
      for (let i = 0; !err && !t && i < 30; i++) { await sleep(100); t = (await chrome.debugger.getTargets()).find((x) => !before.has(x.id) && !x.tabId && isOwnPage(x.url, ext.id)); }
      if (t) {
        const dbg = { targetId: t.id };
        await attach(dbg);
        return await look(await register(ext, dbg, 'visible'), max_chars);
      }
      note = `Could not show the real ${surface.replace('_', ' ')} (${err || 'it did not appear'}), so it was opened in a background tab.`;
    }
    // From inside the page: Chrome refuses tabs.update into another extension's private pages.
    await evaluate(helper, `void location.replace(${j(url)})`);
    await sleep(100); await waitLoaded(helper.tabId);
    if (surface === 'popup') await raw(helper, 'Emulation.setDeviceMetricsOverride', { width: 420, height: 640, deviceScaleFactor: 0, mobile: false }).catch(() => {});
    const v = await register(ext, helper, 'background');
    keep = true;
    return { ...(await look(v, max_chars)), ...(note && { note }) };
  } finally { if (!keep) await chrome.tabs.remove(helper.tabId).catch(() => {}); }
}

async function look(v, max = 8000, settle = 300) {
  await sleep(settle);
  const dialogs = v.dialogs.splice(0);
  const base = { view: v.id, extension: v.name, ...(dialogs.length && { dialogs }) };
  if (!(await targetOf(v.dbg))) { views.delete(v.id); return { ...base, closed: true, content: 'The page closed after this action.' }; }
  return { ...base, ...(await agent(v, `snapshot(${Math.min(Math.max(Number(max) || 8000, 500), 50000)})`)) };
}

async function trigger({ extension, command }) {
  const ext = await find(extension);
  await authorize(ext, 'trigger');
  const near = await userTab();
  const helper = await helperTab(ext, near);
  try {
    const has = await evaluate(helper, surfacesExpr(near.id));
    if (!command && has.popup) throw new Error(`"${ext.name}" opens a popup. Use open_extension.`);
    if (command && !has.commands.includes(command)) throw new Error(`No command "${command}". Commands: ${has.commands.join(', ') || 'none'}.`);
    const isWorker = (t) => t.type === 'worker' && isOwnPage(t.url, ext.id);
    let w = (await chrome.debugger.getTargets()).find(isWorker);
    if (!w) { // asleep: wake it
      await evaluate(helper, `navigator.serviceWorker.getRegistration('/').then(r=>{r?.active?.postMessage(null)})`);
      for (let i = 0; !w && i < 30; i++) { await sleep(100); w = (await chrome.debugger.getTargets()).find(isWorker); }
    }
    if (!w) throw new Error(`"${ext.name}" has no background worker to run this.`);
    const dbg = { targetId: w.id };
    await attach(dbg);
    try {
      const ev = command ? 'chrome.commands.onCommand' : 'chrome.action.onClicked';
      const r = await evaluate(dbg, `(async()=>{const e=${ev};if(!e?.hasListeners())return 'none';if(typeof e.dispatch!=='function')return 'unsupported';const t=await chrome.tabs.get(${near.id});e.dispatch(${command ? `${JSON.stringify(command)},t` : 't'});return 'ok'})()`);
      if (r === 'none') throw new Error(`"${ext.name}" does not react to ${command ? 'that command' : 'icon clicks'}.`);
      if (r !== 'ok') throw new Error('This Chrome version does not support triggering icon clicks.');
      await sleep(500); // let the handler start before we let go of the worker
    } finally { await chrome.debugger.detach(dbg).catch(() => {}); }
    return { done: true, extension: ext.name, tab: near.title, note: 'Triggered on the current tab. Extensions relying only on the "activeTab" permission may do nothing, because Chrome grants that only for a real click.' };
  } finally { await chrome.tabs.remove(helper.tabId).catch(() => {}); }
}

/* ---------- actions inside a view ---------- */

const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], Home: [36], End: [35], PageUp: [33], PageDown: [34], Space: [32, ' '] };
async function key(dbg, name) {
  const k = KEYS[name];
  if (!k) throw new Error(`Unsupported key "${name}". Use one of: ${Object.keys(KEYS).join(', ')}.`);
  const p = { key: name === 'Space' ? ' ' : name, code: name, windowsVirtualKeyCode: k[0] };
  await raw(dbg, 'Input.dispatchKeyEvent', { type: k[1] ? 'keyDown' : 'rawKeyDown', text: k[1], ...p });
  await raw(dbg, 'Input.dispatchKeyEvent', { type: 'keyUp', ...p });
}
const j = JSON.stringify;
const closedOk = (e) => { if (!/No target|not attached|Detached|closed|No tab/i.test(e.message)) throw e; };

const actions = {
  async click(v, { ref, on_dialog }) {
    v.onDialog = on_dialog === 'accept' ? 'accept' : 'dismiss';
    const at = await agent(v, `locate(${j(ref)})`);
    if (!at) return agent(v, `domClick(${j(ref)})`); // covered or sizeless: click it directly
    const m = { ...at, button: 'left', clickCount: 1 };
    // Hidden tabs answer a move only at their next slow frame (~750 ms), and nobody sees the hover there.
    if (v.mode !== 'background') await raw(v.dbg, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await raw(v.dbg, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...m });
    await raw(v.dbg, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...m }).catch(closedOk);
  },
  async type_text(v, { ref, text, clear = true, submit = false }) {
    await agent(v, `focus(${j(ref)}, ${!!clear})`);
    if (!(await agent(v, `setValue(${j(ref)}, ${j(String(text))})`))) {
      if (text === '' && clear) await key(v.dbg, 'Backspace');
      else await raw(v.dbg, 'Input.insertText', { text: String(text) });
    }
    if (submit) await key(v.dbg, 'Enter').catch(closedOk);
  },
  select_option: (v, { ref, option }) => agent(v, `select(${j(ref)}, ${j(String(option))})`),
  async press_key(v, { key: name }) {
    if (await agent(v, 'focusIsSecret()')) throw new Error('A password field is focused. Ask the user to do this step.');
    await key(v.dbg, name).catch(closedOk);
  },
};

const methods = {
  async status() {
    const s = await load();
    const all = await catalog();
    return {
      connected: true, version: chrome.runtime.getManifest().version, paused: s.paused,
      chrome_flag: s.flag, allowed: all.filter((e) => e.access === 'read' || e.access === 'full').map((e) => `${e.name} (${e.access})`),
      ...(s.flag === 'off' && { fix: explainError('different extension') }), open_views: views.size,
    };
  },
  list_extensions: async () => (await catalog()).map(({ id, name, enabled, access, blocked, optionsUrl, description }) => ({ id, name, enabled, access, ...(blocked && { blocked }), has_options: !!optionsUrl, description: (description || '').slice(0, 160) })),
  async request_access({ extension, level = 'full', reason = '' }) {
    const ext = await find(extension);
    if (ext.blocked) throw new Error(`"${ext.name}" can never be controlled: ${ext.blocked}.`);
    if (level !== 'read' && level !== 'full') throw new Error('level must be "read" or "full".');
    if (LEVELS.indexOf(ext.access) >= LEVELS.indexOf(level)) return { granted: true, access: ext.access };
    await update((s) => { s.requests[ext.id] = { level, reason: String(reason).slice(0, 200), at: Date.now() }; });
    await badge();
    return { granted: false, pending: true, next: `Ask the user to click the Browser Extension Bridge icon in the browser toolbar and approve "${ext.name}". Do not approve it for them.` };
  },
  async add_extension({ extension, level = 'full', reason = '', wait_seconds = 0 }) {
    const id = storeId(extension);
    if (level !== 'read' && level !== 'full') throw new Error('level must be "read" or "full".');
    const blocked = blockReason({ id, name: '' }, chrome.runtime.id);
    if (blocked) throw new Error(`Browser Extension Bridge can't work with that extension: ${blocked}.`);
    const got = async () => (await catalog()).find((e) => e.id === id);
    let ext = await got();
    if (!ext) {
      await update((s) => { s.wanted[id] = { level, reason: String(reason).slice(0, 200), at: Date.now() }; });
      const url = `https://chromewebstore.google.com/detail/${id}`;
      const [open] = await chrome.tabs.query({ url: `https://chromewebstore.google.com/detail/*${id}*` });
      if (open) await chrome.tabs.update(open.id, { active: true }); else await chrome.tabs.create({ url });
      for (const end = Date.now() + Math.min(Math.max(+wait_seconds || 0, 0), 45) * 1000; !ext && Date.now() < end; await sleep(500)) ext = await got();
    }
    if (!ext) return { installed: false, next: 'The Chrome Web Store page is open. Ask the user to review it and click "Add to Chrome", then approve access in the Browser Extension Bridge popup. Do not click install for them. Call add_extension again to check.' };
    if (ext.blocked) return { installed: true, name: ext.name, access: 'blocked', next: `Browser Extension Bridge can't control it: ${ext.blocked}.` };
    if (LEVELS.indexOf(ext.access) >= LEVELS.indexOf(level)) return { installed: true, id, name: ext.name, access: ext.access, next: 'Ready. Call open_extension.' };
    return { installed: true, id, name: ext.name, ...(await methods.request_access({ extension: id, level, reason })) };
  },
  async run_steps({ view, steps, max_chars }) {
    const v = await viewFor(view, 'run_steps');
    if (!Array.isArray(steps) || !steps.length || steps.length > 25) throw new Error('Give 1 to 25 steps.');
    for (const [i, s] of steps.entries()) if (!Object.hasOwn(actions, s?.action) && s?.action !== 'wait_for') throw new Error(`Step ${i + 1}: action must be one of ${Object.keys(actions).join(', ')}, wait_for. Nothing was run.`);
    const dialogs = [], end = Date.now() + 60000;
    for (const [i, { action, ...args }] of steps.entries()) {
      try {
        if (Date.now() > end) throw new Error('Out of time (60s for all steps).');
        // Through the normal method, so access is checked again at every step.
        const r = await methods[action]({ ...args, view, max_chars: 500, settle: 80 });
        dialogs.push(...(r.dialogs || []));
        if (r.closed && i < steps.length - 1) throw new Error('The page closed.');
      } catch (e) {
        throw new Error(`Stopped at step ${i + 1} of ${steps.length} (${action}): ${explainError(e.message)} ${i ? `Steps 1 to ${i} already ran, so don't repeat them.` : 'No earlier steps ran.'}${dialogs.length ? ` Dialogs: ${dialogs.join('; ')}.` : ''}`);
      }
    }
    const r = await look(v, max_chars);
    return { ...r, steps_run: steps.length, ...(dialogs.length && { dialogs: [...dialogs, ...(r.dialogs || [])] }) };
  },
  open, trigger,
  async list_views() {
    const all = await catalog();
    const ok = new Map(all.filter((e) => e.enabled && (e.access === 'read' || e.access === 'full')).map((e) => [e.id, e]));
    const out = [];
    for (const t of await chrome.debugger.getTargets()) {
      if (t.type !== 'page' && t.type !== 'other') continue;
      let host; try { const u = new URL(t.url); host = u.protocol === 'chrome-extension:' && u.hostname; } catch {}
      const ext = ok.get(host);
      if (!ext) continue;
      let v = [...views.values()].find((x) => (x.dbg.tabId ? x.dbg.tabId === t.tabId : x.dbg.targetId === t.id));
      if (!v) {
        if (views.size >= MAX_VIEWS) continue;
        const dbg = t.tabId ? { tabId: t.tabId } : { targetId: t.id };
        try { await attach(dbg); v = await register(ext, dbg, 'found'); } catch { continue; }
      }
      out.push({ view: v.id, extension: ext.name, title: t.title, url: t.url });
    }
    return out;
  },
  async snapshot({ view, max_chars }) { return look(await viewFor(view, 'snapshot'), max_chars, 0); },
  async screenshot({ view }) {
    const v = await viewFor(view, 'screenshot');
    const { data } = await raw(v.dbg, 'Page.captureScreenshot', { format: 'png' }, 15000);
    return { image: data };
  },
  async wait_for({ view, text, gone = false, timeout_seconds = 10 }) {
    if (!text) throw new Error('Give the text to wait for.');
    for (const end = Date.now() + Math.min(Math.max(+timeout_seconds || 10, 1), 30) * 1000; Date.now() < end; await sleep(250)) {
      const v = await viewFor(view, 'wait_for');
      const s = await agent(v, 'snapshot(200000)');
      if (s.content.includes(text) !== !!gone) return look(v, undefined, 0);
    }
    throw new Error(`Timed out waiting for "${text}"${gone ? ' to disappear' : ''}.`);
  },
  async close_view({ view }) { await closeView(await viewFor(view, 'close_view')); return { closed: true }; },
};
for (const [name, act] of Object.entries(actions)) methods[name] = async (p) => {
  const v = await viewFor(p.view, name);
  await act(v, p);
  return look(v, p.max_chars, p.settle);
};

const NAMES = { open: 'opened', trigger: 'triggered', click: 'clicked in', type_text: 'typed in', select_option: 'chose an option in', press_key: 'pressed a key in', snapshot: 'read', screenshot: 'took a screenshot of', wait_for: 'watched', run_steps: 'ran steps in', add_extension: 'suggested installing', close_view: 'closed' };
let queue = Promise.resolve();
function handle(method, params, client) {
  if (!Object.hasOwn(methods, method)) return Promise.reject(new Error(`Unknown method: ${method}`));
  const run = async () => {
    if (method !== 'status' && (await load()).paused) throw new Error('The user has paused Browser Extension Bridge. Ask them to press Resume in its popup.');
    const who = params.view ? views.get(params.view)?.name : params.extension;
    let error;
    try { return await methods[method](params); }
    catch (e) { error = explainError(e.message); throw e; }
    finally { if (NAMES[method]) update((s) => { s.log = [{ at: Date.now(), client, text: `${NAMES[method]} ${who || 'a closed view'}`, error }, ...s.log].slice(0, 100); }).catch(() => {}); }
  };
  // One action at a time: agents sharing the browser never interleave clicks.
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

/* ---------- messages from our own popup (never from the agent) ---------- */

const ui = {
  async state() { connect(); await sleep(150); const s = await load(); return { extensions: await catalog(), log: s.log, paused: s.paused, flag: s.flag, link: port && !linkError ? 'ok' : linkError, id: chrome.runtime.id, trusted: s.trusted, allowLocalhost: s.allowLocalhost !== false, manifestOrigins: chrome.runtime.getManifest().externally_connectable?.matches || [] }; },
  async set({ id, level }) {
    if (!LEVELS.includes(level)) throw new Error('bad level');
    const ext = await find(id);
    if (ext.blocked && level !== 'off') throw new Error('protected');
    const s = await update((x) => { x.access[id] = level; delete x.requests[id]; });
    if (level === 'off') for (const v of [...views.values()]) if (v.extId === id) await closeView(v);
    await badge();
    if (level !== 'off' && s.flag !== 'on' && ext.enabled) await ui.check();
  },
  async dismiss({ id }) { await update((s) => { delete s.requests[id]; }); await badge(); },
  async clearLog() { await update((s) => { s.log = []; }); },
  async trustAdd({ origin }) { const o = normOrigin(origin); if (!o) throw new Error('Enter a full address like https://you.github.io'); await update((s) => { s.trusted = [...new Set([...(s.trusted || DEFAULT_TRUSTED), o])]; }); },
  async trustRemove({ origin }) { await update((s) => { s.trusted = (s.trusted || DEFAULT_TRUSTED).filter((x) => x !== origin); }); },
  async setLocalhost({ on }) { await update((s) => { s.allowLocalhost = !!on; }); },
  async pause({ on }) { await update((s) => { s.paused = !!on; }); if (on) for (const v of [...views.values()]) await closeView(v); await badge(); },
  async check() {
    const ext = (await catalog()).find((e) => e.enabled && (e.access === 'read' || e.access === 'full'));
    if (!ext) return;
    try { const h = await helperTab(ext, await userTab()); await chrome.tabs.remove(h.tabId); } catch {}
  },
};
// The web console (a normal page Claude in Chrome can open) talks to us from an allowed origin.
// Same handle() as the local helper, so approvals, the blocklist and pause all still apply.
const consoleTabs = new Set();
// Two gates: the manifest's externally_connectable decides which origins Chrome will even deliver from,
// and this user-controlled "trusted" list (managed in the popup) decides which of those the user accepts.
chrome.runtime.onMessageExternal.addListener((m, sender, reply) => {
  (async () => {
    let origin; try { origin = new URL(sender.url).origin; } catch {}
    const s = await load();
    const allowed = !!origin && ((s.allowLocalhost !== false && isLocalhost(origin)) || (s.trusted || DEFAULT_TRUSTED).includes(origin));
    if (!allowed || !m || typeof m.method !== 'string') { reply({ error: `Browser Extension Bridge: the page at ${origin || 'this address'} is not in your trusted list. Add it under “Trusted console pages” in the extension popup.` }); return; }
    if (sender.tab?.id != null) consoleTabs.add(sender.tab.id);
    try { reply({ result: await handle(m.method, m.params || {}, 'web console') }); }
    catch (e) { reply({ error: explainError(e.message) }); }
  })();
  return true;
});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('app.html')) || !Object.hasOwn(ui, m.type)) return;
  ui[m.type](m).then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, error: e.message }));
  return true;
});
