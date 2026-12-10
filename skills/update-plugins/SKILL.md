---
name: update-plugins
description: Check installed Antigravity plugins for updates, open the sidebar/side-panel Plugin Updater UI, or restart Antigravity in a detached PowerShell window when the user explicitly triggers an update. Use when the user asks to check plugin updates, open the updater panel, update all Antigravity plugins, or restart and update plugins.
---

# Antigravity Plugin Updater

On Windows, Antigravity (`Antigravity.exe` and `language_server.exe`) holds directory handles inside `~/.gemini/config/plugins/` while running, which can cause automatic updates and `agy plugin install` to fail with `Access is denied`. In addition, running `agy.exe` from an external terminal without proxy environment variables fails with `unknown marketplace` when a Windows system proxy is active.

This plugin provides:
1. An **MCP App UI panel** (`plugin-updater_updater` -> `open_plugin_updater`) available from the **left sidebar (Plugins)** and **side panel (`+` / Overview > Plugins)**. Opening it is strictly read-only; only clicking **Restart & Update** and confirming triggers the app-only `start_plugin_update` tool (`visibility: ["app"]`).
2. A **detached PowerShell updater** (`scripts/update-plugins.ps1`) spawned via `Win32_Process.Create` using `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` outside Antigravity's Windows Job Object, so updates finish after Antigravity closes and Antigravity relaunches cleanly.

## Workflow

1. **Prefer opening the UI panel or checking read-only first**:
   - Call `open_plugin_updater` on `plugin-updater_updater` to open the side-panel UI without interrupting the user's work, OR run a read-only check:
     ```powershell
     powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\plugin-updater\scripts\update-plugins.ps1" -CheckOnly -Refresh
     ```
2. **Never restart without explicit user confirmation**:
   - Normally the user triggers the restart from inside the UI panel (`start_plugin_update` has `visibility: ["app"]`).
   - Only run `-LaunchDetached` directly from the shell if the user explicitly asks in chat to close/restart Antigravity and update now:
     ```powershell
     powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\plugin-updater\scripts\update-plugins.ps1" -LaunchDetached
     ```
3. **Review last update log**:
   Read `$env:USERPROFILE\.gemini\cache\plugin-updater\last-run.log` (or call `get_update_log`) to inspect results of the previous update run.
