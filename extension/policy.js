// Pure access rules. No chrome.* calls here, so this file is unit-tested in Node.

export const LEVELS = ['off', 'read', 'full'];

// What each bridge method needs. A method missing from this map is refused.
export const METHOD_LEVEL = {
  open: 'read', snapshot: 'read', screenshot: 'read', wait_for: 'read', close_view: 'read',
  click: 'full', type_text: 'full', select_option: 'full', press_key: 'full', trigger: 'full', run_steps: 'full',
};

// Well-known extensions that hold secrets or money, or that are themselves agents.
const BLOCKED_IDS = {
  aeblfdkhhhdcdjpifhhbdiojplfjncoa: '1Password', nngceckbapebfimnlniiiahkandclblb: 'Bitwarden',
  hdokiejnpimakedhajhdlcegeplioahd: 'LastPass', fdjamakpfbbddfjaooikfcpapjohcfmg: 'Dashlane',
  bfogiafebfohielmmehodmfbbebbbpei: 'Keeper', eiaeiblijfjekdanodkjadfinkhbfgcd: 'NordPass',
  ghmbeldphafepmbegfdlkpapadhbakde: 'Proton Pass', pnlccmojcmeohlpggmfnbbiapkmbliob: 'RoboForm',
  kmcfomidfpdkfieipokbalgegidffkal: 'Enpass', bhghoamapcdpbohphigoooaddinpkbai: 'Authenticator',
  nkbihfbeogaeaoehlefnkodbefgpgknn: 'MetaMask', bfnaelmomeimhlpmgjnjophhpkkoljpa: 'Phantom',
  hnfanknocfeofbddgcijnmhnfnkdnaad: 'Coinbase Wallet', egjidjbpglichdcondbcbdnbeeppgdph: 'Trust Wallet',
  mcohilncbfahbmgdjkbpemcciiolgcge: 'OKX Wallet', acmacodkjbdgmoleebolmdjonilkdbch: 'Rabby',
  ibnejdfjmmkpcnlpebklmnkoeoihofec: 'TronLink', dmkamcknogkgcdfhhbddcghachkejeap: 'Keplr',
  fcoeoabgfenejglbffodgkkbkcdhcgfn: 'Claude in Chrome',
};
const BLOCKED_NAME = /pass(word|key|wd)|\bvault\b|authenticat|\b(2fa|totp|otp)\b|wallet|\bcrypto\b|metamask|keychain|bitwarden|keepass|seed phrase|remote desktop/i;

/** Reason an extension may never be controlled, or null. */
export function blockReason(ext, selfId) {
  if (ext.id === selfId) return 'this tool cannot control its own permissions';
  if (BLOCKED_IDS[ext.id]) return `${BLOCKED_IDS[ext.id]} is on the protected list`;
  if (BLOCKED_NAME.test(`${ext.name} ${ext.shortName || ''}`)) return 'looks like a password, wallet or sign-in extension';
  if (ext.type && ext.type !== 'extension') return 'not an extension';
  return null;
}

/** Throws unless `level` is enough for `method`. */
export function assertAllowed(method, level, name) {
  const need = METHOD_LEVEL[method];
  if (!need) throw new Error(`Unknown method: ${method}`);
  if (LEVELS.indexOf(level) >= LEVELS.indexOf(need)) return;
  throw new Error(!LEVELS.includes(level) || level === 'off'
    ? `"${name}" is not allowed yet. Call request_access, then ask the user to approve it in the Browser Extension Bridge popup.`
    : `"${name}" is read-only. "${method}" needs Full access. Call request_access with level "full", then ask the user to approve it.`);
}

/** True only for pages that belong to this exact extension. */
export function isOwnPage(url, extId) {
  try { const u = new URL(url); return u.protocol === 'chrome-extension:' && u.hostname === extId; } catch { return false; }
}

/** Resolves a path to a page inside the extension; throws if it points anywhere else. */
export function pageUrl(extId, path) {
  const base = `chrome-extension://${extId}/`;
  const url = new URL(path || '', base).href;
  if (!isOwnPage(url, extId)) throw new Error('That path is outside the extension.');
  return url;
}

export function explainError(message = '') {
  if (/different extension/i.test(message))
    return 'Chrome is blocking access to other extensions. The user must open chrome://flags/#extensions-on-extension-urls, set it to Enabled, and relaunch Chrome. Do not change this flag for them.';
  if (/No target with given id|not attached|Detached|No tab with|Target closed/i.test(message))
    return 'That view has closed. Real popups close when the browser loses focus. Open it again; mode "background" stays open.';
  return message;
}

/** Accepts a Chrome Web Store link or a bare id; returns the id. Any other site is refused. */
export function storeId(input) {
  const v = String(input || '').trim();
  if (/^[a-p]{32}$/.test(v)) return v;
  let u; try { u = new URL(v); } catch {}
  const id = u && u.protocol === 'https:' && (u.hostname === 'chromewebstore.google.com' || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore/'))) && u.pathname.split('/').find((x) => /^[a-p]{32}$/.test(x));
  if (!id) throw new Error('Give a Chrome Web Store link or a 32-letter extension id.');
  return id;
}
