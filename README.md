# kg-hosted-validator

The single-file static web app behind **[validator.kineticgain.com](https://validator.kineticgain.com/)**. Paste any Kinetic Gain Protocol Suite JSON document and get a procurement-grade validation report. Everything runs in the browser — no upload, no server, no signup.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)

## What it does

1. You paste a JSON document into the textarea.
2. The page detects which Suite spec it belongs to via the top-level version field (`aeo_version`, `clinical_ai_card_version`, `aup_version`, …).
3. It validates the document against the bundled JSON Schema 2020-12 document for that spec.
4. The result panel shows pass/fail, the detected spec, the count of schema errors, and a per-error path + message list.

All twelve spec schemas are **precompiled at build time** into standalone, eval-free Ajv validator functions (bundled into `assets/validators.js`). Nothing is compiled in the browser, so the page runs under a strict Content-Security-Policy with **no `'unsafe-eval'`**.

## Architecture

- **`index.html`:** markup, CSS, the example bundle, and the UI JS. Loads Monaco (editor) from `cdn.jsdelivr.net` and the precompiled validators from `/assets/validators.js` (same-origin).
- **Precompiled validators, no runtime eval:** `build.mjs` compiles the 12 schemas via Ajv's standalone code generator (`code: { source: true, esm: true }` + `standaloneCode`), then esbuild bundles them with `ajv-formats` and `jsonc-parser` into `assets/validators.js` (a plain-JS IIFE exposing `window.__KG_VALIDATORS`). Because the validators are plain functions with no `new Function`/`eval`, they run under `script-src 'self'` with no `'unsafe-eval'` — the whole reason for the build step.
- **Build step:** `npm ci && npm run build` regenerates `assets/validators.js` + `index.html` from the sibling spec repos and `template.html`.

## Local development

```bash
npm ci
npm run build
# Serve over plain HTTP so same-origin /assets/* resolve
python -m http.server 8765 --bind 127.0.0.1
# Then open http://127.0.0.1:8765/
```

To exercise the strict-CSP behavior locally, serve with the production CSP header (e.g. a tiny static server that sets `Content-Security-Policy`), since `.htaccess` is Apache-only.

## Rebuilding after a spec changes

`build.mjs` reads each spec's schema + one canonical example from the sibling spec repos (`../<spec-repo>/…`), normalizes every `$schema` to JSON Schema 2020-12, compiles the standalone validators, and substitutes the example bundle into `template.html`. Just run:

```bash
npm run build
```

The build fails loudly if any input is missing or if the generated bundle ever contains `eval`/`new Function` (which would break under the strict CSP).

## Deploy

The single `index.html` file deploys cleanly to any static host. The production target is **`validator.kineticgain.com`** on Hostinger via FTP, matching the rest of the Kinetic Gain Suite property fleet.

## License

MIT. The schemas this validator ships with are also MIT (from their respective spec repos under [github.com/mizcausevic-dev](https://github.com/mizcausevic-dev)). The same dual-license stance as the rest of the Suite: specs and consumer SDKs are MIT, reference implementations like `mcp-kinetic-gain` are AGPL-3.0.

## Related

- **Suite hub:** [suite.kineticgain.com](https://suite.kineticgain.com/)
- **MCP server + CLI:** [`mcp-kinetic-gain`](https://github.com/mizcausevic-dev/mcp-kinetic-gain) — same validation logic, but as an installable npm package with both a stdio MCP server and a `validate` CLI subcommand
- **GitHub Action:** [`kg-validate-action`](https://github.com/mizcausevic-dev/kg-validate-action) — drop-in CI workflow for vendor repos
- **Apex:** [kineticgain.com](https://kineticgain.com/)
