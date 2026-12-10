# Security Policy

## Design & Threat Model

`agy-plugin-updater` runs locally via Antigravity's official MCP Apps and Plugin APIs:

1. **No silent restarts or model-initiated restarts**:
   - `open_plugin_updater` and `check_plugin_updates` are strictly read-only.
   - `start_plugin_update` uses `_meta.ui.visibility: ["app"]`, making it invisible to the LLM in Antigravity App UI hosts and callable only via explicit button click + inline confirmation inside the UI panel.
2. **No direct mutation of Antigravity state files**:
   - `~/.gemini/config/config.json` is read strictly read-only to discover installed plugin sources.
   - All Marketplace plugin updates delegate exclusively to the official `agy.exe plugin install` / `agy.exe plugin disable` commands.
   - `agy-fast` updates delegate to its own `scripts/install.mjs update` (which validates commit SHAs and release checksums).
   - Custom `.git` plugins only fast-forward (`git pull --ff-only`) when the working tree is clean.
3. **Input & path validation**:
   - Plugin and marketplace identifiers are validated against `^[a-zA-Z0-9._-]+$` and path-resolved strictly inside `~/.gemini/config/plugins/`.
   - Commands are invoked with argument arrays (`execFile` / PowerShell `&`), never string-concatenated shell eval.
4. **Proxy & log hygiene**:
   - Any userinfo (`user:password@`) in proxy or Git remote URLs is redacted before writing to `last-run.log` or displaying in UI output.
   - No telemetry, analytics, or network requests beyond official `agy.exe`, `agy-fast` updater, and configured Git remotes.
5. **Reproducible builds**:
   - `dist/mcp-server.mjs` and `dist/app.html` are built directly from `src/` via `npm run build` (`scripts/build.mjs`), verified in CI.

## Reporting a Vulnerability

Please report security issues privately to the repository maintainers via GitHub Security Advisories rather than opening a public issue with exploit details.
