// Runs inside the target page in an isolated world, via Runtime.evaluate.
// Must be self-contained: it is sent as source text.
export function pageAgent() {
  if (globalThis.__extpilot) return;
  const refs = new Map(), ids = new WeakMap();
  let n = 0;
  const ROLES = /^(button|link|checkbox|radio|switch|tab|menuitem|menuitemcheckbox|menuitemradio|option|combobox|textbox|searchbox|slider|spinbutton|treeitem)$/;
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|META|LINK)$/;
  const clean = (s, max = 200) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max) + '…' : s; };
  const secret = (e) => e.tagName === 'INPUT' && (e.type === 'password' || /(^|\s)(cc-|one-time-code|current-password|new-password)/.test(e.autocomplete || ''));
  const visible = (e) => {
    const s = e.ownerDocument.defaultView.getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return false;
    if (s.display === 'contents') return true;
    const r = e.getBoundingClientRect();
    return (r.width > 0 && r.height > 0) || s.overflow === 'visible';
  };
  const role = (e) => {
    const r = e.getAttribute('role');
    if (r) return r.split(' ')[0];
    switch (e.tagName) {
      case 'A': return e.href ? 'link' : '';
      case 'BUTTON': case 'SUMMARY': return 'button';
      case 'SELECT': return 'combobox';
      case 'TEXTAREA': return 'textbox';
      case 'INPUT': return { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', reset: 'button', image: 'button', file: 'file', hidden: '' }[e.type] ?? 'textbox';
      case 'IMG': return e.alt ? 'img' : '';
    }
    return /^H[1-6]$/.test(e.tagName) ? 'heading' : e.isContentEditable && !e.parentElement?.isContentEditable ? 'textbox' : '';
  };
  const pointer = (e) => { const w = e.ownerDocument.defaultView; return w.getComputedStyle(e).cursor === 'pointer' && !(e.parentElement && w.getComputedStyle(e.parentElement).cursor === 'pointer'); };
  const interactive = (e, r) => ROLES.test(r) || r === 'file' || e.hasAttribute('onclick') || (e.hasAttribute('tabindex') && e.tabIndex >= 0) || pointer(e);
  const labelText = (l) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,script,style').forEach((q) => q.remove()); return c.textContent; };
  const name = (e) => {
    const by = e.getAttribute('aria-labelledby');
    const root = e.getRootNode();
    const labelled = by && by.split(/\s+/).map((i) => root.getElementById?.(i)?.textContent || '').join(' ');
    const button = e.tagName === 'INPUT' && /^(button|submit|reset)$/.test(e.type) ? e.value || e.type : '';
    const own = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || e.isContentEditable ? '' : e.innerText;
    return clean(labelled || e.getAttribute('aria-label') || [...(e.labels || [])].map(labelText).join(' ') || button || own || e.alt || e.placeholder || e.title || e.querySelector?.('img[alt],svg title')?.alt || e.name || e.id);
  };
  // Icon buttons often have no label at all. Their class names are usually the only clue.
  const hint = (e) => {
    const c = [e, ...e.querySelectorAll('*')].map((q) => q.getAttribute('class') || '').join(' ');
    return clean([...new Set(c.split(/\s+/))].join(' '), 140);
  };
  const ref = (e) => { let r = ids.get(e); if (!r) { r = 'e' + ++n; ids.set(e, r); refs.set(r, new WeakRef(e)); } return r; };
  const state = (e, r) => {
    let s = '';
    if (r === 'checkbox' || r === 'radio' || r === 'switch') s += (e.checked ?? e.getAttribute('aria-checked') === 'true') ? ' checked' : ' unchecked';
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') s += ' disabled';
    if (e.getAttribute('aria-expanded')) s += e.getAttribute('aria-expanded') === 'true' ? ' expanded' : ' collapsed';
    if (e.getAttribute('aria-selected') === 'true') s += ' selected';
    if (e.tagName === 'SELECT') s += ` value=${JSON.stringify(clean(e.selectedOptions[0]?.label))} options=${JSON.stringify([...e.options].slice(0, 30).map((o) => clean(o.label, 60)))}`;
    else if (secret(e)) s += e.value ? ' value=[hidden]' : ' secret';
    else if ((r === 'textbox' || r === 'searchbox' || r === 'slider' || r === 'spinbutton') && e.value) s += ` value=${JSON.stringify(clean(e.value, 300))}`;
    else if (r === 'textbox' && e.isContentEditable && e.innerText) s += ` value=${JSON.stringify(clean(e.innerText, 300))}`;
    return s;
  };
  const snapshot = (max) => {
    const out = []; let text = '';
    const flush = () => { const t = clean(text, 1000); if (t) out.push(t); text = ''; };
    const walk = (node) => {
      if (node.nodeType === 3) { text += node.data; return; }
      if (node.nodeType !== 1 || SKIP.test(node.tagName) || node.getAttribute('aria-hidden') === 'true' || !visible(node)) return;
      const r = role(node), act = interactive(node, r);
      if (act || r === 'heading' || r === 'img') {
        flush();
        const inner = act && node.querySelector('a[href],button,input,select,textarea');
        const label = name(node), h = act && !label && hint(node);
        out.push(`- ${r || 'clickable'} ${JSON.stringify(label)}${h ? ` hint=${JSON.stringify(h)}` : ''}${act ? ` [${ref(node)}]` : ''}${state(node, r)}`);
        if (!inner) return;
      }
      const block = !/^inline/.test(node.ownerDocument.defaultView.getComputedStyle(node).display);
      if (block) flush();
      if (node.tagName === 'IFRAME') {
        let d; try { d = node.contentDocument; } catch {}
        if (d?.body) walk(d.body); else out.push(`- iframe ${JSON.stringify(node.src)} (cross-origin, not readable)`);
      } else for (const c of (node.shadowRoot || (node.tagName === 'SLOT' && node.assignedNodes().length ? { childNodes: node.assignedNodes() } : node)).childNodes) walk(c);
      if (block) flush();
    };
    if (document.body) walk(document.body);
    flush();
    let s = out.join('\n');
    if (s.length > max) s = s.slice(0, max) + `\n… cut at ${max} characters. Call snapshot with a larger max_chars for the rest.`;
    return { title: document.title, url: location.href, content: s || '(nothing visible yet)' };
  };
  const get = (r) => {
    const e = refs.get(r)?.deref();
    if (!e || !e.isConnected) throw new Error(`Element ${r} is gone. Take a new snapshot.`);
    return e;
  };
  const locate = (r) => {
    const e = get(r);
    if (e.disabled) throw new Error(`Element ${r} is disabled.`);
    if (e.type === 'file') throw new Error('File pickers are not supported. Ask the user to choose the file.');
    e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const b = [...e.getClientRects()].find((q) => q.width && q.height);
    if (!b) return null;
    let x = b.x + b.width / 2, y = b.y + b.height / 2;
    let hit = e.getRootNode().elementFromPoint?.(x, y);
    const ok = !hit || e.contains(hit) || hit.contains(e) || [...(e.labels || [])].some((l) => l.contains(hit)) || !!hit.closest?.('label')?.contains(e);
    for (let w = e.ownerDocument.defaultView; w !== window && w.frameElement; w = w.parent) { const f = w.frameElement.getBoundingClientRect(); x += f.x + w.frameElement.clientLeft; y += f.y + w.frameElement.clientTop; }
    return ok ? { x, y } : null;
  };
  const focus = (r, clear) => {
    const e = get(r);
    if (secret(e)) throw new Error('This is a password, card or one-time-code field. Ask the user to fill it in themselves.');
    if (!/^(INPUT|TEXTAREA)$/.test(e.tagName) && !e.isContentEditable) throw new Error(`Element ${r} is not a text field.`);
    if (e.disabled || e.readOnly) throw new Error(`Element ${r} is not editable.`);
    e.scrollIntoView({ block: 'center', behavior: 'instant' }); e.focus();
    if (!clear) return;
    if (e.isContentEditable) e.ownerDocument.getSelection().selectAllChildren(e); else e.select();
  };
  // Date, colour and range inputs ignore typed text, so set them directly.
  const setValue = (r, v) => {
    const e = get(r);
    if (e.tagName !== 'INPUT' || !/^(date|time|datetime-local|month|week|color|range|number)$/.test(e.type)) return false;
    Object.getOwnPropertyDescriptor(e.ownerDocument.defaultView.HTMLInputElement.prototype, 'value').set.call(e, v);
    if (e.value === '' && v !== '') throw new Error(`"${v}" is not valid for a ${e.type} field.`);
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const select = (r, want) => {
    const e = get(r);
    if (e.tagName !== 'SELECT') throw new Error(`Element ${r} is not a dropdown. Click it instead.`);
    const o = [...e.options].find((q) => q.label.trim() === want || q.value === want);
    if (!o) throw new Error(`No option "${want}". Options: ${[...e.options].map((q) => q.label).join(', ')}`);
    e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const focusIsSecret = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return !!a && secret(a); };
  globalThis.__extpilot = { snapshot, locate, focus, setValue, select, focusIsSecret, domClick: (r) => get(r).click() };
}
