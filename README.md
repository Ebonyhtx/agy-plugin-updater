# agy-plugin-updater

[简体中文](README.zh-CN.md) · English

An open-source **Google Antigravity MCP App** plugin that adds a non-intrusive **Plugin Updater** panel to Antigravity's left sidebar (`Plugins`) and side panel (`+` / `Overview > Plugins`), allowing Windows users to check plugin updates and cleanly restart Antigravity to update everything only when explicitly clicked.

## Why This Exists

On Windows, Antigravity Desktop (`Antigravity.exe` and `language_server.exe`) holds directory handles inside `~/.gemini/config/plugins/` while running, which often causes built-in auto-updates and manual `agy plugin install` calls to fail with `Access is denied`. In addition, running `agy.exe` from a standalone PowerShell window fails with `Error: unknown marketplace` when your proxy is configured in Windows Internet Settings instead of shell environment variables.

`agy-plugin-updater` solves both cleanly:
- **Never interrupts your work**: Opening the panel or clicking **Refresh Check** is strictly read-only. Nothing closes or restarts unless you click **Restart & Update** and confirm in the inline bar.
- **Model-isolated restart action**: The `start_plugin_update` tool declares `visibility: ["app"]`, so the AI model cannot call it—only a button click inside the UI panel triggers it.
- **Detached outside Antigravity's Job Object**: Uses `Win32_Process.Create` with inbox `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` so the updater survives Antigravity closing, releases all directory handles, runs official update commands, and relaunches Antigravity automatically.
- **Clean relaunch**: Relaunches Antigravity through WMI so the client does not share the updater's console; the updater window closes on its own and closing it no longer closes Antigravity.
- **Multi-source support**:
  - **Marketplace plugins** (official & partner) via `agy.exe plugin install <name>@<marketplace>` (preserving disabled state)
  - **`agy-fast`** via `node scripts/install.mjs update`, with guardrails: a newest tag that still points at the already-installed commit is reported as `stale-tag` and skipped, and updates are verified against the expected version/commit afterwards (mismatches fail instead of looping false successes)
  - **Git-cloned plugins** (`.git` directories in `~/.gemini/config/plugins/`) via `git pull --ff-only` (skipping dirty working trees)
- **Automatic proxy inheritance**: Reads `HTTP_PROXY`/`HTTPS_PROXY` from environment or Windows `HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (redacting any credentials from logs).

## Quick Install (Windows)

Requirements: Windows 10/11, Antigravity App (`v2.34.0+` for MCP Apps UI), and `agy` CLI (`agy.exe` in `PATH` or standard install locations). No `npm install` is required to install the plugin because `dist/mcp-server.mjs` and `dist/app.html` are pre-built.

### Option 1: One-Command Install (Recommended)

```powershell
irm https://raw.githubusercontent.com/Ebonyhtx/agy-plugin-updater/main/install.ps1 | iex
```

### Option 2: Clone & Install

```powershell
git clone https://github.com/Ebonyhtx/agy-plugin-updater.git
cd agy-plugin-updater
.\install.ps1
```

### Option 3: Direct Clone into Antigravity Plugins Directory

```powershell
git clone https://github.com/Ebonyhtx/agy-plugin-updater.git "$env:USERPROFILE\.gemini\config\plugins\plugin-updater"
```

Then open **Antigravity -> Plugins -> Plugin Updater** (or **Customizations -> Installed -> Plugin Updater**).

## Optional Configuration

Create `%USERPROFILE%\.gemini\cache\plugin-updater\config.json` if you want to customize relaunch or proxy behavior:

```json
{
  "launchCommand": "C:\\Path\\To\\CustomLauncher.cmd",
  "proxyUrl": "http://127.0.0.1:8080"
}
```

Environment variable overrides:
- `AGY_CLI_PATH`: Explicit path to `agy.exe`
- `AGY_PLUGIN_UPDATER_LAUNCH_CMD`: Custom executable or `.vbs`/`.cmd` launcher used to reopen Antigravity

## Development & Verification

```bash
npm ci
npm run typecheck
npm run test
npm run validate   # runs: agy plugin validate --strict .
```

`dist/mcp-server.mjs` and `dist/app.html` are reproducibly built from `src/` via `npm run build` (`scripts/build.mjs`).

## Security & Privacy

See [SECURITY.md](SECURITY.md) for the security model (`visibility: ["app"]`, read-only `config.json` access, official CLI delegation, and proxy credential redaction).

## License

[MIT](LICENSE)
