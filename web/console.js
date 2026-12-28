// Browser Extension Bridge console — a normal web page Claude in Chrome (or a person) can drive.
// Talks to the Browser Extension Bridge extension via externally_connectable; the extension does the privileged work.
// Design goals: look like the real extension (live screenshot) AND be unambiguous for an agent
// (every control is its own button, labelled with exactly what it does).
const EXT_ID = 'effopghoaghpjondglgiakhbkalifipe';
const FLAG_URL = 'chrome://flags/#extensions-on-extension-urls';
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const initial = (s) => (s || '?').trim().charAt(0).toUpperCase();
function hintLabel(h){ const m = h.match(/icon--([a-z0-9-]+)/i) || h.match(/--([a-z0-9-]{3,})/i) || h.match(/\b([a-z]{4,})\b/i); return m ? ('icon: ' + m[1].replace(/-/g,' ')) : ''; }

function send(method, params = {}) {
  return new Promise((ok, no) => {
    if (!window.chrome?.runtime?.sendMessage) return no(new Error('not-installed'));
    chrome.runtime.sendMessage(EXT_ID, { method, params }, (r) => {
      const e = chrome.runtime.lastError;
      if (e) return no(new Error('not-installed'));
      r?.error ? no(new Error(r.error)) : ok(r.result);
    });
  });
}
function pill(kind, text) { $('#pill').className = 'pill ' + kind; $('#pillText').textContent = text; }

let view = null, viewName = '';

async function refreshHome() {
  $('#setup').replaceChildren(); $('#pick').hidden = false; $('#stage').hidden = true;
  let s;
  try { s = await send('status'); }
  catch { pill('warn', 'Extension not found'); return showSetup('install'); }
  if (s.chrome_flag === 'off') { pill('warn', 'Chrome setting off'); showSetup('flag'); }
  else pill('ok', `Connected · ${s.allowed.length} allowed`);
  const list = await send('list_extensions').catch(() => []);
  const usable = list.filter((e) => e.enabled && !e.blocked);
  if (!usable.some((e) => e.access !== 'off') && s.chrome_flag !== 'off') showSetup('approve');
  $('#exts').replaceChildren(...usable.map((e) => el('li', { className: 'card' },
    el('div', { className: 'avatar', textContent: initial(e.name) }),
    el('div', { className: 'n' }, el('b', { textContent: e.name }), el('span', { textContent: e.access === 'off' ? 'Not approved yet' : e.access === 'read' ? 'Read access' : 'Full access' })),
    e.access === 'off'
      ? el('span', { className: 'k muted small', textContent: 'approve in the toolbar popup →' })
      : el('button', { className: 'primary', textContent: 'Open', onclick: () => open(e) }))));
}

function showSetup(kind) {
  const box = el('div', { className: 'setup' });
  if (kind === 'install') box.append(el('h3', { textContent: 'Browser Extension Bridge isn’t installed in this Chrome profile' }),
    el('p', { className: 'small', textContent: 'Load it once: open chrome://extensions, turn on Developer mode, click “Load unpacked”, and choose the extension/ folder from the download. Then reload this page.' }));
  else if (kind === 'flag') box.append(el('h3', { textContent: 'One Chrome setting is off' }),
    el('ol', {}, el('li', {}, 'Open ', el('code', { textContent: FLAG_URL }), ' and set it to Enabled.'), el('li', { textContent: 'Relaunch Chrome, then reload this page.' })));
  else box.append(el('h3', { textContent: 'Approve an extension to begin' }),
    el('p', { className: 'small', textContent: 'Click the Browser Extension Bridge icon in Chrome’s toolbar and set an extension to Read or Full. It will appear below.' }));
  $('#setup').replaceChildren(box);
}

const parse = (line) => { const m = line.match(/^- (\S+) "(.*?)"(.*?)(?:\s*\[(e\d+)\])?$/); return m ? { role: m[1], name: m[2], extra: (m[3] || '').trim(), ref: m[4] || null } : null; };

function render(r) {
  view = r.view; viewName = r.extension;
  $('#stageName').textContent = r.extension;
  $('#stageAvatar').textContent = initial(r.extension);
  const out = [];
  for (const line of (r.content || '').split('\n')) {
    const c = parse(line);
    if (!c) { out.push(el('div', { className: 'txt', textContent: line.replace(/^- /, '') })); continue; }
    if (!c.ref) { out.push(el('div', { className: c.role === 'heading' ? 'heading' : 'txt', textContent: `${c.name || c.role}${c.extra ? ' · ' + c.extra : ''}` })); continue; }
    const hint = c.extra.startsWith('hint=') ? c.extra : '';
    const extra = hint ? '' : c.extra;
    const label = c.name || hintLabel(hint) || c.role;
    if (/textbox|searchbox|combobox/.test(c.role)) {
      const inp = el('input', { placeholder: label || 'type…', 'aria-label': 'Value for ' + label });
      out.push(el('div', { className: 'ctl' }, el('button', { textContent: 'Enter in “' + label + '”', onclick: () => act('type_text', { ref: c.ref, text: inp.value, submit: true }) }), inp, extra ? el('span', { className: 'k', textContent: extra }) : ''));
    } else out.push(el('div', { className: 'ctl' }, el('button', { textContent: label, onclick: () => act('click', { ref: c.ref }) }), extra ? el('span', { className: 'k', textContent: extra }) : ''));
  }
  $('#controls').replaceChildren(...(out.length ? out : [el('div', { className: 'txt', textContent: '(nothing to show yet — try Refresh)' })]));
  applyFilter();
  loadShot();
}

async function loadShot() {
  try {
    const { image } = await send('screenshot', { view });
    if (image && image.length > 1500) { $('#shot').src = 'data:image/png;base64,' + image; $('#shot').hidden = false; $('#shotCap').textContent = 'Live view of ' + viewName; return; }
    throw 0;
  } catch { $('#shot').hidden = true; $('#shotCap').textContent = 'Preview unavailable — use the controls →'; }
}

async function open(e) {
  $('#pick').hidden = true; $('#stage').hidden = false;
  $('#controls').replaceChildren(el('div', { className: 'txt', textContent: 'Opening ' + e.name + '…' }));
  $('#shot').hidden = true; $('#shotCap').textContent = 'loading preview…';
  try { render(await send('open', { extension: e.id })); }
  catch (err) { $('#controls').replaceChildren(el('div', { className: 'err', textContent: friendly(err.message) })); }
}
async function act(method, params) {
  try { $('#controls').style.opacity = .5; render(await send(method, { ...params, view })); }
  catch (e) { $('#controls').append(el('div', { className: 'err', textContent: friendly(e.message) })); }
  finally { $('#controls').style.opacity = 1; }
}
function friendly(m) { return m === 'not-installed' ? 'Lost contact with the Browser Extension Bridge extension. Check it’s enabled at chrome://extensions, then reload.' : m; }

function applyFilter() {
  const q = ($('#ctlFilter')?.value || '').trim().toLowerCase();
  let shown = 0, total = 0;
  for (const row of $('#controls').querySelectorAll('.ctl')) {
    total++;
    const hit = !q || row.textContent.toLowerCase().includes(q);
    row.style.display = hit ? '' : 'none';
    if (hit) shown++;
  }
  // headings/plain text hide while filtering
  for (const t of $('#controls').querySelectorAll('.heading,.txt')) t.style.display = q ? 'none' : '';
  const c = $('#ctlCount'); if (c) c.textContent = total ? (q ? `${shown} of ${total}` : `${total} controls`) : '';
}
if ($('#ctlFilter')) $('#ctlFilter').oninput = applyFilter;
$('#back').onclick = () => { if (view) send('close_view', { view }).catch(() => {}); view = null; refreshHome(); };
$('#refresh').onclick = () => view && act('snapshot', {});
refreshHome();
