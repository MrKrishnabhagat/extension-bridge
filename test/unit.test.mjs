import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockReason, assertAllowed, isOwnPage, pageUrl, METHOD_LEVEL, storeId } from '../extension/policy.js';
import { encode, frameReader, lineReader } from '../src/framing.mjs';
import path from 'node:path';
import { findNode } from '../src/setup.mjs';
import { findChrome } from '../src/browser.mjs';
import { TOOLS } from '../src/tools.mjs';

const A = 'a'.repeat(32), B = 'b'.repeat(32);
test('protected extensions', () => {
  for (const name of ['1Password – Password Manager', 'MetaMask', 'Phantom Wallet', 'Google Authenticator', 'My Vault', 'Passkeys']) assert.ok(blockReason({ id: A, name }), name);
  for (const name of ['uBlock Origin', 'Grammarly', 'Compass', 'Passenger list', 'JSON Viewer', 'Hunter']) assert.equal(blockReason({ id: A, name }), null, name);
  assert.ok(blockReason({ id: 'nngceckbapebfimnlniiiahkandclblb', name: 'renamed' }));
  assert.ok(blockReason({ id: A, name: 'me' }, A));
});
test('access levels', () => {
  assert.throws(() => assertAllowed('open', 'off', 'x'), /not allowed/);
  assert.throws(() => assertAllowed('open', undefined, 'x'), /not allowed/);
  assert.throws(() => assertAllowed('click', 'read', 'x'), /read-only/);
  assert.throws(() => assertAllowed('evaluate', 'full', 'x'), /Unknown/);
  assert.doesNotThrow(() => assertAllowed('open', 'read', 'x'));
  for (const m of Object.keys(METHOD_LEVEL)) assert.doesNotThrow(() => assertAllowed(m, 'full', 'x'));
});
test('pages stay inside the extension', () => {
  assert.equal(pageUrl(A, 'a/b.html?x=1'), `chrome-extension://${A}/a/b.html?x=1`);
  for (const p of ['https://evil.test', `//${B}/x`, `chrome-extension://${B}/x`, 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd']) assert.throws(() => pageUrl(A, p), undefined, p);
  assert.ok(!isOwnPage(`https://${A}/`, A)); assert.ok(!isOwnPage(undefined, A));
});
test('framing survives any chunking', () => {
  const msgs = [{ a: 1 }, { b: 'é'.repeat(1000) }, {}];
  const all = Buffer.concat(msgs.map(encode));
  for (const step of [1, 3, 7, 4096]) { const got = []; const r = frameReader((m) => got.push(m)); for (let i = 0; i < all.length; i += step) r(all.subarray(i, i + step)); assert.deepEqual(got, msgs); }
  assert.throws(() => frameReader(() => {}, 10)(encode({ x: 'y'.repeat(50) })), /too large/);
});
test('line reader skips bad lines', () => {
  const got = []; let bad = 0; const r = lineReader((m) => got.push(m), () => bad++);
  r('{"a":'); r('1}\nnope\n\n{"b":2}\n'); assert.deepEqual(got, [{ a: 1 }, { b: 2 }]); assert.equal(bad, 1);
});
test('tool list is consistent', () => {
  assert.equal(new Set(TOOLS.map((t) => t.spec.name)).size, TOOLS.length);
  for (const { spec } of TOOLS) for (const r of spec.inputSchema.required) assert.ok(spec.inputSchema.properties[r], `${spec.name}.${r}`);
});
test('only Chrome Web Store links are accepted', () => {
  for (const v of [A, `https://chromewebstore.google.com/detail/some-name/${A}?hl=en`, `https://chromewebstore.google.com/detail/${A}`, `https://chrome.google.com/webstore/detail/x/${A}`]) assert.equal(storeId(v), A);
  for (const v of ['', 'z'.repeat(32), `https://evil.test/detail/${A}`, `https://chromewebstore.google.com.evil.test/detail/${A}`, `http://chromewebstore.google.com/detail/${A}`, 'https://chromewebstore.google.com/search/x']) assert.throws(() => storeId(v), undefined, v);
});
test('finds a real Node when running inside an Electron app', () => {
  assert.equal(findNode({ execPath: '/x/node', electron: undefined }).node, '/x/node');
  const dir = path.dirname(process.execPath);
  assert.deepEqual(findNode({ execPath: '/no/such/app', electron: '45', base: '/nowhere', PATH: `/nope${path.delimiter}${dir}` }), { node: path.join(dir, path.basename(process.execPath)) });
});
test('finds Chrome on each platform', () => {
  const only = (f) => (x) => x === f;
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.equal(findChrome({ env: {}, platform: 'darwin', base: '/Users/x', exists: only(mac) }), mac);
  assert.equal(findChrome({ env: { ProgramFiles: 'C:\\Program Files' }, platform: 'win32', exists: () => true }), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.throws(() => findChrome({ env: {}, platform: 'linux', exists: () => false }), /not found/);
});
