# Security

## The setting you turn on

Browser Extension Bridge needs `chrome://flags/#extensions-on-extension-urls`. Chrome normally stops extensions from reaching each other, and this setting lifts that rule **for every extension you have**, not only Browser Extension Bridge. Any other extension with the `debugger` permission could then reach your other extensions, including password managers.

- The Browser Extension Bridge popup lists your extensions that have this permission. Remove any you don't trust.
- The developer browser (`open_browser`) avoids this: it has its own profile, and turns the setting on only there. Don't install a password manager or wallet in it. While it runs, a private debugging pipe, not a network port, connects it to Browser Extension Bridge's local helper process.
- Set the flag back to Default when you stop using Browser Extension Bridge.

## What Browser Extension Bridge enforces

- Every extension is off until you allow it in the popup. The agent can ask, but has no tool to approve.
- The agent can suggest an extension only by opening its Chrome Web Store page. You install it, and it still starts as Off.
- Access is checked again on every action, so revoking or pausing applies at once.
- Known password managers, crypto wallets, authenticators, Claude in Chrome and Browser Extension Bridge itself can't be allowed. Unknown ones are caught by name, which is a safety net and not a guarantee.
- It acts only on pages inside the allowed extension. If a page leaves the extension, actions stop.
- It won't type into password, card or one-time-code fields, and hides their values in text snapshots. Screenshots show whatever is on the page.
- There is no tool for running arbitrary code.
- The browser talks to a local helper over native messaging. The helper listens on a private socket that needs a random token readable only by your user account. No network port is opened, and Browser Extension Bridge has no telemetry.

## The web console

The console page (for Claude in Chrome) can message the extension only from the origins listed in `externally_connectable` — by default `localhost` and your GitHub Pages site. Any page on those origins can ask Browser Extension Bridge to act, so host the console somewhere only you control, and keep the list tight. The extension still enforces every approval and the protected-extension blocklist on these messages, exactly as it does for the helper.

## What it can't protect against

- Other software running as your user account.
- Misleading text in an extension page (prompt injection). Page text is marked as untrusted, but read what your agent plans to do.
- What your AI provider does with page text and screenshots your agent reads.

## Report a problem

Please use GitHub's private "Report a vulnerability" button on the Security tab, not a public issue.

## Trusted console pages (you control this)

The extension only accepts commands from pages you trust. Open the extension popup → **Trusted console pages**:

- By default it trusts the author's hosted console and `http://localhost`.
- **Remove the author's page** and **add your own** (e.g. your fork's `https://you.github.io`) to trust only yourself.
- Toggle `localhost` off if you don't self-host the console locally.

This is a second gate on top of Chrome's `externally_connectable` allow-list, so an arbitrary website can never reach your extensions. If you fork and host the console on a new public origin, also add that origin to `externally_connectable` in `extension/manifest.json`, since Chrome only delivers messages from origins listed there.
