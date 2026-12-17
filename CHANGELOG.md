# Changelog

## 1.0.1 - 2026-12-18

- Relaunch Antigravity via WMI `Win32_Process.Create` instead of `Start-Process` so the client does not inherit the updater's console: the blue updater window now closes after the script exits and closing it no longer terminates Antigravity.
- Guard `agy-fast` updates against mis-tagged upstream releases: `-CheckOnly` reports `stale-tag` (instead of `update-available`) when the newest release tag points at the already-installed commit or aliases the installed version.
- Verify `agy-fast` updates after `install.mjs update`: compare the installed `plugin.json` version and recorded commit against the expected target, and fail the update instead of reporting a false success when nothing changed.
- Show a localized `stale-tag` badge, detail note, and warning banner in the UI, and surface `check-error` messages from `agy-fast`.
- Added PowerShell integration tests for stale-tag detection and post-update verification.

## 1.0.0 - 2026-12-10

- Initial public release of `agy-plugin-updater` (`plugin-updater`).
- Added Antigravity MCP App UI (`global` sidebar and `aux_pane` side-panel entrypoints) with bilingual (`zh-CN` / `en`) interface and automatic light/dark host theming.
- Added app-only (`visibility: ["app"]`) restart & update action with inline confirmation so nothing runs automatically.
- Added Windows detached PowerShell launcher (`Win32_Process.Create` via System32 `powershell.exe`) outside Antigravity's Job Object to clear directory locks cleanly and relaunch Antigravity.
- Added support for Marketplace plugins (`agy plugin install`), `agy-fast`, and clean `.git` custom plugins (`git pull --ff-only`).
- Added automatic Windows Internet Settings proxy detection with log credential redaction.
