// Builds dist/extension-bridge.mcpb, the one-click add-on for the Claude desktop app.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const out = 'dist/bundle';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const d of ['bin', 'src', 'extension', 'package.json', 'LICENSE']) fs.cpSync(d, `${out}/${d}`, { recursive: true });
fs.copyFileSync('desktop-manifest.json', `${out}/manifest.json`);
fs.copyFileSync('.claude-plugin/icon.png', `${out}/icon.png`);
execFileSync('npx', ['-y', '@anthropic-ai/mcpb', 'pack', out, 'dist/extension-bridge.mcpb'], { stdio: 'inherit', shell: process.platform === 'win32' });
