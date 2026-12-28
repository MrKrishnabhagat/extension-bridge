# Contributing

```sh
npm install && npx playwright install chromium
npm test            # rules, framing, tool definitions
npm run test:e2e    # full path in a real browser (on Linux without a display: xvfb-run -a)
npm run build:addon   # dist/extension-bridge.mcpb for the Claude desktop app
```

There are no runtime dependencies and no build step. Please keep it that way.

| Folder | What it is |
|---|---|
| `extension/` | The bridge extension. `policy.js` holds every access rule, `page.js` runs inside extension pages. |
| `src/host.mjs` | Local helper started by the browser |
| `src/server.mjs`, `src/tools.mjs` | MCP server and tool definitions |
| `skills/`, `.claude-plugin/` | Claude Code plugin |

A useful first contribution is a compatibility report: name an extension, say what worked, and open an issue. A change to `policy.js` needs a test.
