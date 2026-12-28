#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOST_NAME, WINDOWS_KEYS, home } from '../src/paths.mjs';
import { installHelper, launcher, targets } from '../src/setup.mjs';
import { Bridge } from '../src/client.mjs';

const win = process.platform === 'win32';

function install(custom) {
  const dir = home();
  const done = installHelper(custom);
  if (!done.length) { console.error('No supported browser found. Open Chrome once, then run this again.'); process.exitCode = 1; return; }
  console.log(`Helper installed for: ${done.join(', ')}

Next, in the browser:
  1. Open chrome://extensions, turn on Developer mode, click "Load unpacked", and choose:
     ${path.join(dir, 'extension')}${process.platform === 'darwin' ? '\n     (in the file picker, press Cmd+Shift+G and paste that path)' : ''}
  2. Open chrome://flags/#extensions-on-extension-urls, set it to Enabled, and relaunch.
  3. Click the extpilot icon and choose which extensions your agent may use.

Then connect your agent:
  claude mcp add extpilot -s user -- npx -y github:MrKrishnabhagat/extension-bridge`);
}

function uninstall(custom) {
  if (win) for (const key of Object.values(WINDOWS_KEYS)) { try { execFileSync('reg', ['delete', `${key}\\${HOST_NAME}`, '/f'], { stdio: 'ignore' }); } catch {} }
  else for (const [, f] of targets(custom)) fs.rmSync(f, { force: true });
  // Only the files install created, so a mistaken EXTPILOT_HOME can't cost anyone their data.
  for (const f of ['browser', 'browser.json', 'src', 'extension', 'run', 'host.sh', 'host.bat', `${HOST_NAME}.json`]) fs.rmSync(path.join(home(), f), { recursive: true, force: true });
  try { fs.rmdirSync(home()); } catch {}
  console.log('Helper removed. Also remove extpilot at chrome://extensions and set chrome://flags/#extensions-on-extension-urls back to Default.');
}

async function doctor() {
  const line = (ok, t, fix) => { console.log(`${ok ? 'ok  ' : 'FIX '} ${t}${ok || !fix ? '' : `\n     ${fix}`}`); if (!ok) process.exitCode = 1; };
  const again = 'Run: npx -y github:MrKrishnabhagat/extension-bridge install';
  line(+process.versions.node.split('.')[0] >= 18, `Node ${process.versions.node}`, 'Install Node 18 or newer.');
  line(fs.existsSync(launcher()), 'helper files', again);
  if (!win && fs.existsSync(launcher())) {
    const node = fs.readFileSync(launcher(), 'utf8').match(/ exec '([^']+)'/)?.[1];
    line(node && fs.existsSync(node), 'helper can find Node', `Node has moved. ${again}`);
  }
  if (!win) for (const [name, f] of targets()) line(fs.existsSync(f), `registered with ${name}`, again);
  const b = new Bridge(); b.client = 'doctor';
  try {
    const s = await b.request('status', {}, 5000);
    line(true, 'browser connected');
    line(s.chrome_flag === 'on', `Chrome setting: ${s.chrome_flag}`, s.chrome_flag === 'unknown' ? 'Allow one extension in the extpilot popup, which also runs the check.' : s.fix);
    line(s.allowed.length > 0, `allowed extensions: ${s.allowed.join(', ') || 'none'}`, 'Allow one in the extpilot popup.');
  } catch (e) { line(false, 'browser connected', e.message.replaceAll('\n', '\n     ')); }
  b.close();
}

const [cmd, ...rest] = process.argv.slice(2);
const custom = rest[0] === '--user-data-dir' ? rest[1] : undefined;
if (!cmd || cmd === 'serve') {
  // The desktop add-on has no install step of its own, so the server sets up the helper. A failure must not stop it.
  if (rest.includes('--setup')) { try { installHelper(); } catch (e) { console.error(`extpilot setup: ${e.message}`); } }
  await import('../src/server.mjs');
}
else if (cmd === 'install') install(custom);
else if (cmd === 'uninstall') uninstall(custom);
else if (cmd === 'doctor') await doctor();
else { console.log('Usage: extpilot [serve | install | uninstall | doctor] [--user-data-dir <folder>]'); process.exitCode = /^(-h|--help|help)$/.test(cmd) ? 0 : 1; }
