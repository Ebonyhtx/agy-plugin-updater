# Changelog

## 1.0.0 - 2026-12-10

- Initial public release of `agy-plugin-updater` (`plugin-updater`).
- Added Antigravity MCP App UI (`global` sidebar and `aux_pane` side-panel entrypoints) with bilingual (`zh-CN` / `en`) interface and automatic light/dark host theming.
- Added app-only (`visibility: ["app"]`) restart & update action with inline confirmation so nothing runs automatically.
- Added Windows detached PowerShell launcher (`Win32_Process.Create` via System32 `powershell.exe`) outside Antigravity's Job Object to clear directory locks cleanly and relaunch Antigravity.
- Added support for Marketplace plugins (`agy plugin install`), `agy-fast`, and clean `.git` custom plugins (`git pull --ff-only`).
- Added automatic Windows Internet Settings proxy detection with log credential redaction.
