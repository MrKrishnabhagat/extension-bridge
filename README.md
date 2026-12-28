<p align="center"><img src="docs/landing.png" width="760" alt="Browser Extension Bridge"></p>

<h1 align="center">Browser Extension Bridge <sub>beta</sub></h1>

<p align="center"><b>Let your AI use the browser extensions you already have.</b><br>
Claude (or any MCP client) can open your Chrome extensions, read them, click and type — and add new ones from the Web Store. You approve each one.</p>

<p align="center">
<img alt="license MIT" src="https://img.shields.io/badge/license-MIT-2f9e44">
<img alt="Chrome 139+" src="https://img.shields.io/badge/Chrome-139%2B-125a4a">
<img alt="dependencies none" src="https://img.shields.io/badge/runtime%20deps-none-125a4a">
<img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-1f8f74">
<a href="https://github.com/MrKrishnabhagat/extension-bridge/actions/workflows/test.yml"><img alt="tests" src="https://github.com/MrKrishnabhagat/extension-bridge/actions/workflows/test.yml/badge.svg"></a>
</p>

---

Browser agents can click around websites, but not your extensions — Chrome blocks one extension from touching another. Browser Extension Bridge is the missing piece: a tiny extension that lets your AI drive the others, safely and with your approval.

> *"Open my Proton VPN and switch to the United States."*
> *"Run my accessibility checker on these five pages and list the failures."*
> *"I need this site's tech stack — find a good extension for it, then use it."*

<p align="center"><img src="docs/demo.gif" width="820" alt="Driving Dark Reader and uBlock through the console"></p>

🎬 **[Watch the 30-second tutorial](docs/tutorial.mp4)**

## Why it's useful

- **Real extensions.** Anything you've installed, with your sign-ins.
- **Unambiguous for the agent.** Every extension control becomes a clearly-labelled button — the AI clicks "Connect to United States", never a guessed coordinate.
- **It can add missing ones.** The AI finds an extension and opens its Web Store page; you click "Add to Chrome".
- **You're in control.** Every extension is off until you approve it (Read or Full). Pause anytime. Password managers, wallets and authenticators are always blocked.
- **Small & private.** No telemetry, no runtime dependencies, no build step.

## Setup (once, ~2 minutes)

1. **Install the extension.** Download this repo → open `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the `extension/` folder.
2. **Turn on one Chrome setting.** Open `chrome://flags/#extensions-on-extension-urls` → **Enabled** → **Relaunch**.
3. **Approve what you want used.** Click the toolbar icon → set an extension to **Read** or **Full**.

> [!IMPORTANT]
> Step 2 lowers extension isolation for that Chrome profile. Read [SECURITY.md](SECURITY.md); the safest setup is a separate Chrome profile with no password manager or wallet.

<p align="center"><img src="docs/popup.png" width="420" alt="The approval popup"></p>

## Use it

### A · Claude in Chrome — just a URL (recommended)

Claude in Chrome can't open `chrome-extension://` pages, so it drives a normal web page instead — **the console**:

👉 **https://mrkrishnabhagat.github.io/extension-bridge/console.html**

Tell Claude in Chrome:

> *"Open https://mrkrishnabhagat.github.io/extension-bridge/console.html, then open Proton VPN and connect to the United States."*

No terminal, no local server. (Prefer to self-host? Enable Pages on your fork — a workflow is included — or serve `web/` on `localhost`, then add your origin under **Trusted console pages** in the popup.)

<p align="center"><img src="docs/console.png" width="760" alt="The console: a live view of the real extension, with each control as a labelled button"></p>

### B · Claude Code / Cursor / MCP clients

```
/plugin marketplace add MrKrishnabhagat/extension-bridge
/plugin install extension-bridge@extension-bridge
```

Other clients (Node 18+; run `npx -y github:MrKrishnabhagat/extension-bridge install` once to register the local helper):

```json
{ "mcpServers": { "extension-bridge": { "command": "npx", "args": ["-y", "github:MrKrishnabhagat/extension-bridge"] } } }
```

Then ask: *"Which browser extensions do I have?"* · Troubleshoot with `npx -y github:MrKrishnabhagat/extension-bridge doctor`.

### C · Claude desktop app — one-click add-on

Download `extension-bridge.mcpb` from [Releases](https://github.com/MrKrishnabhagat/extension-bridge/releases), open it with the Claude desktop app, then ask *"Open the Browser Extension Bridge browser."* for a ready-made window with everything set up.

## How it works

```
A) Claude in Chrome ──drives──▶ hosted console ──chrome.runtime──▶ Browser Extension Bridge ──▶ your extension
B) Claude Code / MCP ──▶ server ──local socket──▶ helper ──native messaging──▶ Browser Extension Bridge ──▶ your extension
```

Chrome has a setting that lets extensions work on `chrome-extension://` pages. With it on, Browser Extension Bridge attaches Chrome's debugger to an extension you approved, reads it, and sends real mouse and keyboard input — always to your real current tab, not the console tab.

## Security

- **Approve-first.** Every extension is off until you set it to Read or Full in the popup. The agent can request access but can't grant it.
- **Hard blocklist.** Password managers, wallets, authenticators and the bridge itself can never be controlled.
- **Trusted pages, your call.** Only web pages you trust may drive your extensions — manage them under **Trusted console pages** in the popup; remove the author's page and add your own to trust only yourself.
- **No password fields.** It refuses password, card and one-time-code fields, and hides their values.
- **No arbitrary code, no telemetry.** The only elevated setting is the Chrome flag above — stated plainly, your call.

Full details and the trust model: [SECURITY.md](SECURITY.md).

## Tools (MCP)

| Tool | What it does |
|---|---|
| `open_browser` | Open the ready-made developer browser |
| `list_extensions`, `request_access`, `status` | See what's installed, ask for access, check setup |
| `add_extension` | Suggest a new extension and open its Web Store page |
| `open_extension`, `trigger_extension` | Open a popup/options/side panel, or press an icon-only extension |
| `snapshot`, `screenshot`, `wait_for` | Read the page |
| `click`, `type_text`, `select_option`, `press_key`, `run_steps` | Act (up to 25 steps in one call) |
| `list_views`, `close_view` | Manage open pages |

## Tried with

| Extension | Version | What worked |
|---|---|---|
| Proton VPN | browser extension | Connect to a country, disconnect (verified by exit IP) |
| Dark Reader | 4.9.138 | Open, on/off, sepia |
| uBlock Origin Lite | 2026.x | Read popup and dashboard, switch tabs |

Tried another one? Please open a [compatibility report](../../issues/new?template=compatibility_report.md).

## Limits

- Claude in Chrome can't open extension pages itself — the console exists to bridge that.
- Extensions relying only on Chrome's `activeTab` permission may not see the current page (Chrome grants it only for a real click).
- File pickers, closed shadow roots and cross-origin frames inside a popup aren't supported.
- Chrome shows a "started debugging this browser" bar while it's working.
- The Chrome flag is experimental; Google could change it.

## Contributing

PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). No runtime dependencies, no build step for the core.

```sh
npm install && npx playwright install chromium
npm test          # policy, framing, tools
npm run test:e2e  # full path in a real browser (Linux headless: xvfb-run -a)
```

## License

[MIT](LICENSE). Browser Extension Bridge is an independent project and isn't affiliated with Google or Anthropic.
