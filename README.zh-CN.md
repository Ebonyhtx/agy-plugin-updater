# agy-plugin-updater

简体中文 · [English](README.md)

一款开源的 **Google Antigravity MCP App** 插件：在 Antigravity 左侧栏（**插件 / Plugins**）与右侧边栏（**+** / **Overview > Plugins**）提供一个轻量交互面板，让 Windows 用户可以一键检查更新，并且**仅在你手动点击确认后**才分离重启 Antigravity、完成所有插件更新并自动重新启动。

## 解决什么痛点？

在 Windows 下使用 Antigravity 桌面端时，主进程与语言服务会持有 `~/.gemini/config/plugins/` 的目录句柄，导致官方自动更新或手动执行 `agy plugin install` 频繁报错 `Access is denied`。同时，如果代理只在 Windows 系统设置或启动脚本中配置，单独打开终端运行 `agy.exe` 还会报错 `Error: unknown marketplace`。

`agy-plugin-updater` 用官方扩展机制安全地解决这两个问题：
- **平时绝不自动运行、不打断工作**：打开面板或点击 **「刷新检查」** 严格只读，只有点击 **「重启并更新」 -> 「确认立即重启更新」** 才会关闭并重启 Antigravity。
- **权限隔离（`visibility: ["app"]`）**：实际触发重启更新的 `start_plugin_update` 工具仅对 UI 面板可见，AI 模型无法直接看到或自行调用。
- **脱离 Windows Job Object**：通过 `Win32_Process.Create` 调用系统自带 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` 独立窗口执行更新，Antigravity 关闭后更新流程不会被连带终止，更新完成后自动重新打开 Antigravity。
- **干净重启**：更新完成后通过 WMI 重新拉起 Antigravity，不共享更新器控制台；更新窗口会自动关闭，关闭它也不会连带关闭客户端。
- **支持多来源插件**：
  - **官方 / 合作 Marketplace 插件**：读取 `config.json` 来源，通过官方 `agy.exe plugin install <name>@<marketplace>` 更新（并保留原有禁用状态）
  - **`agy-fast`**：自动调用其内置 `scripts/install.mjs update` 更新，并带防护：上游最新标签仍指向已安装提交时标记为 `stale-tag` 并跳过；更新后核对实际版本与提交，未达预期则判为失败，避免假成功与反复重启
  - **本地 Git 克隆插件**：检测插件目录下的 `.git`，工作区干净时执行 `git pull --ff-only`（有未提交改动自动跳过）
- **自动继承代理**：自动读取环境变量或 Windows 注册表 `Internet Settings` 中的系统代理（写日志时会自动脱敏代理 URL 中的凭据）。

## 快速安装（Windows）

环境要求：Windows 10/11、Antigravity Desktop（`v2.34.0+` 以支持 MCP Apps 界面）、以及本机 `agy.exe` CLI。仓库已自带预编译产物 `dist/mcp-server.mjs` 与 `dist/app.html`，无需执行 `npm install` 即可直接安装使用。

### 方式一：一行命令安装（推荐）

```powershell
irm https://raw.githubusercontent.com/Ebonyhtx/agy-plugin-updater/main/install.ps1 | iex
```

### 方式二：克隆并运行安装脚本

```powershell
git clone https://github.com/Ebonyhtx/agy-plugin-updater.git
cd agy-plugin-updater
.\install.ps1
```

卸载或自检：

```powershell
.\install.ps1 doctor
.\install.ps1 uninstall
```

### 方式三：直接克隆到 Antigravity 插件目录

```powershell
git clone https://github.com/Ebonyhtx/agy-plugin-updater.git "$env:USERPROFILE\.gemini\config\plugins\plugin-updater"
```

安装完成后，在 Antigravity 左侧栏点击 **「插件 -> 插件更新 (Plugin Updater)」**（或右侧面板 **`+` / Overview -> 插件**）即可打开使用。

## 可选自定义配置

如需自定义重启 Antigravity 的启动脚本或手动指定代理，可创建 `%USERPROFILE%\.gemini\cache\plugin-updater\config.json`：

```json
{
  "launchCommand": "C:\\Path\\To\\CustomLauncher.cmd",
  "proxyUrl": "http://127.0.0.1:8080"
}
```

也支持通过环境变量覆盖：
- `AGY_CLI_PATH`：指定 `agy.exe` 路径
- `AGY_PLUGIN_UPDATER_LAUNCH_CMD`：指定更新完成后重新启动 Antigravity 的可执行文件或 `.vbs`/`.cmd` 脚本

## 本地开发与校验

```bash
npm ci
npm run typecheck
npm run test
npm run validate   # 运行：agy plugin validate --strict .
```

所有运行产物 `dist/mcp-server.mjs` 与 `dist/app.html` 均可由 `src/` 通过 `npm run build` 完整复现。

## 安全与隐私说明

详见 [SECURITY.md](SECURITY.md)。本插件不修改客户端二进制文件、不手改 `config.json`、不上传任何本机数据，且仅在你在界面手动确认后才会执行关闭与重启操作。

## 开源协议

[MIT](LICENSE)
