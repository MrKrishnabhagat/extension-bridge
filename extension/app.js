const $ = (s) => document.querySelector(s);
const send = async (type, extra) => { const r = await chrome.runtime.sendMessage({ type, ...extra }); if (!r?.ok) throw new Error(r?.error || 'Browser Extension Bridge is restarting. Try again.'); return r.r; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (text, onclick, main) => el('button', { textContent: text, onclick, className: main ? 'main' : '' });
const act = (type, extra) => async () => { try { await send(type, extra); } catch (e) { alert(e.message); } await render(); };
const FLAG = 'chrome://flags/#extensions-on-extension-urls';
let state;
if (innerWidth > 480 || (await chrome.tabs.getCurrent())) document.body.className = 'page';

function setup() {
  const box = $('#setup'); box.replaceChildren();
  const linked = state.link === 'ok';
  const canCheck = state.extensions.some((e) => e.enabled && (e.access === 'read' || e.access === 'full'));
  // The one real requirement: the Chrome setting.
  if (state.flag === 'off' || (state.flag === 'unknown' && canCheck)) box.append(el('div', { className: 'card warn' }, el('h3', { textContent: state.flag === 'off' ? 'Turn on one Chrome setting' : 'Confirm one Chrome setting' }),
    el('p', { textContent: 'Chrome blocks extensions from reaching each other. Set “Extensions on chrome-extension:// URLs” to Enabled, then relaunch. It applies to every extension in this profile, so keep only ones you trust here.' }),
    el('div', { className: 'row' }, button('Open Chrome flags', () => chrome.tabs.create({ url: FLAG }), true), ...(canCheck ? [button('Check again', act('check'))] : [])),
    canCheck ? '' : el('p', { className: 'sub', textContent: 'Already on? Approve any extension below and it will re-check.' })));
  // The local helper is optional — only for Claude Code / the desktop app. Claude in Chrome doesn't need it. Keep it calm.
  if (!linked) box.append(el('details', { className: 'note' },
    el('summary', { textContent: 'Using Claude Code or the Claude desktop app? Connect the helper (optional)' }),
    el('p', {}, 'For Claude in Chrome you don’t need this. For the MCP tools, run once: ', el('code', { textContent: 'npx -y github:MrKrishnabhagat/extension-bridge install' }))));
}
function requests() {
  const box = $('#requests'); box.replaceChildren();
  for (const e of state.extensions.filter((x) => x.requested && !x.blocked)) box.append(el('div', { className: 'card' },
    el('h3', { textContent: `Your agent wants ${e.requested === 'full' ? 'full' : 'read'} access to ${e.name}` }),
    el('p', { className: 'sub', textContent: e.reason ? `It says: “${e.reason}”` : 'No reason given.' }),
    el('div', { className: 'row' }, button(`Allow ${e.requested}`, act('set', { id: e.id, level: e.requested }), true), e.requested === 'full' ? button('Read only', act('set', { id: e.id, level: 'read' })) : '', button('Deny', act('dismiss', { id: e.id })))));
}
function list() {
  const q = $('#q').value.toLowerCase();
  const items = state.extensions.filter((e) => e.id !== state.id && e.name.toLowerCase().includes(q)).sort((a, b) => !!a.blocked - !!b.blocked);
  $('#list').replaceChildren(...(items.length ? items : [null]).map((e) => {
    if (!e) return el('li', { className: 'dim' }, el('span', { className: 'name', textContent: q ? 'Nothing matches.' : 'No other extensions yet.' }), q ? '' : button('Open Chrome Web Store', () => chrome.tabs.create({ url: 'https://chromewebstore.google.com/' }), true));
    const li = el('li', { className: e.blocked || !e.enabled ? 'dim' : '' }, el('span', { className: 'name', textContent: e.name, title: e.name }));
    if (e.blocked) { li.append(el('span', { className: 'sub', textContent: 'Protected', title: e.blocked })); return li; }
    if (!e.enabled) { li.append(el('span', { className: 'sub', textContent: 'Disabled' })); return li; }
    const seg = el('div', { className: 'seg', role: 'group', ariaLabel: `Access to ${e.name}` });
    for (const l of ['off', 'read', 'full']) { const b = button(l[0].toUpperCase() + l.slice(1), act('set', { id: e.id, level: l })); b.ariaPressed = String(e.access === l); seg.append(b); }
    li.append(seg); return li;
  }));
}
function rest() {
  const p = $('#pause'); p.textContent = state.paused ? 'Resume' : 'Pause'; p.className = state.paused ? 'main' : ''; p.onclick = act('pause', { on: !state.paused });
  $('#log').replaceChildren(...(state.log.length ? state.log : [{ text: 'Nothing yet.' }]).map((l) => el('li', {}, l.at ? `${new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}  ${l.client || 'agent'} ${l.text}` : l.text, l.error ? el('div', { className: 'err', textContent: l.error }) : '')));
  const risky = state.extensions.filter((e) => e.canDebug);
  $('#risk').replaceChildren(el('summary', { textContent: `Other extensions with debugger access (${risky.length})` }), el('p', { className: 'hint', textContent: 'While the Chrome setting is on, these could also reach your other extensions. Remove any you don’t trust.' }), el('ul', {}, ...risky.map((e) => el('li', { textContent: e.name }))));
}
function trust() {
  const box = $('#trustBox'); box.replaceChildren();
  const t = state.trusted || [];
  box.append(el('summary', { textContent: `Trusted console pages (${t.length + (state.allowLocalhost ? 1 : 0)})` }),
    el('p', { className: 'hint', textContent: 'Only these web pages may drive your extensions. Remove the author’s page and add your own to trust only yourself.' }));
  const ul = el('ul', { className: 'trust' });
  for (const o of t) ul.append(el('li', { className: 'trow' }, el('span', { className: 'name', textContent: o, title: o }), button('Remove', act('trustRemove', { origin: o }))));
  ul.append(el('li', { className: 'trow' }, el('span', { className: 'name', textContent: 'http://localhost (local testing)' }), button(state.allowLocalhost ? 'Allowed ✓' : 'Blocked', act('setLocalhost', { on: !state.allowLocalhost }), state.allowLocalhost)));
  box.append(ul);
  const input = el('input', { type: 'url', placeholder: 'https://you.github.io', ariaLabel: 'Add a trusted page origin' });
  box.append(el('div', { className: 'row' }, input, button('Add', async () => { try { await send('trustAdd', { origin: input.value }); } catch (e) { alert(e.message); } await render(); }, true)));
  box.append(el('p', { className: 'hint', textContent: 'Chrome only delivers from origins in the extension’s manifest. To trust a brand-new public site, also add it to externally_connectable in extension/manifest.json.' }));
}
async function render() { try { state = await send('state'); } catch (e) { $('#setup').textContent = e.message; return; } setup(); requests(); list(); trust(); rest(); }
$('#q').oninput = () => state && list();
$('#clearLog').onclick = act('clearLog');
render();
let soon;
chrome.storage.onChanged.addListener((c) => { if (c.requests || c.access || c.flag || c.paused || c.log || c.trusted || c.allowLocalhost) { clearTimeout(soon); soon = setTimeout(render, 150); } });
