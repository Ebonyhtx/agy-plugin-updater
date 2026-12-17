import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(
  process.env.PLUGIN_ROOT?.trim() || path.resolve(__dirname, ".."),
);
const SCRIPT_PATH = path.join(PLUGIN_ROOT, "scripts", "update-plugins.ps1");
const APP_HTML_PATH = path.join(PLUGIN_ROOT, "dist", "app.html");
const LOG_PATH = path.join(
  os.homedir(),
  ".gemini",
  "cache",
  "plugin-updater",
  "last-run.log",
);
const APP_URI = "ui://plugin-updater/app.html";

export interface PluginItem {
  Name: string;
  Kind: string;
  Marketplace: string;
  ConfigVer: string | null;
  DiskVer: string | null;
  LatestVer: string | null;
  WasDisabled: boolean;
  NeedsUpdate: boolean;
  Status: string;
  Note?: string | null;
  TargetCommit?: string | null;
}

function getPowershellExe(): string {
  return process.env.SystemRoot
    ? path.join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      )
    : "powershell.exe";
}

async function runUpdaterScript(args: string[], timeoutMs = 45000): Promise<string> {
  if (process.platform !== "win32") {
    throw new Error("Plugin Updater currently supports Windows hosts only.");
  }
  const psExe = getPowershellExe();
  const { stdout } = await execFileAsync(
    psExe,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT_PATH, ...args],
    {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
    },
  );
  return stdout.trim();
}

async function readLastRunLog(): Promise<string> {
  try {
    const raw = await fs.readFile(LOG_PATH, "utf8");
    const clean = raw.replace(/^\uFEFF/, "").trim();
    const lines = clean.split(/\r?\n/);
    return lines.slice(-60).join("\n");
  } catch {
    return "";
  }
}

async function checkInventory(refresh: boolean): Promise<{
  plugins: PluginItem[];
  outdatedCount: number;
  totalCount: number;
  checkedAt: string;
  refreshed: boolean;
  lastRunLog: string;
}> {
  const args = ["-CheckOnly", "-Json"];
  if (refresh) args.push("-Refresh");
  const raw = await runUpdaterScript(args, refresh ? 45000 : 20000);
  const parsed = raw ? JSON.parse(raw) : [];
  const plugins: PluginItem[] = Array.isArray(parsed) ? parsed : [parsed];
  const outdatedCount = plugins.filter((p) => p.NeedsUpdate).length;
  const lastRunLog = await readLastRunLog();
  return {
    plugins,
    outdatedCount,
    totalCount: plugins.length,
    checkedAt: new Date().toISOString(),
    refreshed: refresh,
    lastRunLog,
  };
}

function formatSummaryText(data: {
  plugins: PluginItem[];
  outdatedCount: number;
  totalCount: number;
  refreshed: boolean;
}): string {
  const outdated = data.plugins.filter((p) => p.NeedsUpdate);
  if (outdated.length === 0) {
    const base = `Checked ${data.totalCount} plugin(s) (${data.refreshed ? "live refresh" : "cached"}): all plugins are up to date.`;
    const stale = data.plugins.filter((p) => p.Status === "stale-tag");
    if (stale.length > 0) {
      const details = stale
        .map(
          (p) =>
            `${p.Name} tag ${p.LatestVer || "?"} still points to installed v${p.DiskVer || "?"}`,
        )
        .join("; ");
      return `${base}\nNote: skipped ${stale.length} stale upstream tag(s): ${details}.`;
    }
    return base;
  }
  const lines = outdated.map(
    (p) =>
      `- ${p.Name}: ${p.DiskVer || "unknown"} -> ${p.LatestVer || "latest"} (${p.Marketplace})`,
  );
  return [
    `Checked ${data.totalCount} plugin(s) (${data.refreshed ? "live refresh" : "cached"}): ${outdated.length} update(s) available:`,
    ...lines,
  ].join("\n");
}

const server = new McpServer({
  name: "plugin-updater",
  version: "1.0.1",
});

registerAppResource(
  server,
  "Plugin Updater UI",
  APP_URI,
  {
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const html = await fs.readFile(APP_HTML_PATH, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

registerAppTool(
  server,
  "open_plugin_updater",
  {
    title: "Plugin Updater",
    description:
      "Open the interactive Antigravity Plugin Updater UI panel (read-only check; never restarts or updates unless clicked by the user).",
    inputSchema: z.object({
      refresh: z
        .boolean()
        .optional()
        .describe("Whether to refresh remote marketplace and git metadata immediately."),
    }),
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ["model", "app"],
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Plugin Updater" },
          { type: "global", title: "Plugin Updater" },
        ],
      },
    },
  },
  async (args: { refresh?: boolean }) => {
    const data = await checkInventory(Boolean(args?.refresh));
    return {
      content: [{ type: "text", text: formatSummaryText(data) }],
      structuredContent: data,
    };
  },
);

registerAppTool(
  server,
  "check_plugin_updates",
  {
    title: "Check Plugin Updates",
    description:
      "Check installed Antigravity plugins for updates (read-only; never restarts Antigravity).",
    inputSchema: z.object({
      refresh: z
        .boolean()
        .optional()
        .default(true)
        .describe("Sync marketplace catalog, agy-fast, and git plugin remotes."),
    }),
    _meta: {
      ui: {
        visibility: ["app", "model"],
      },
    },
  },
  async (args: { refresh?: boolean }) => {
    const refresh = args?.refresh !== false;
    const data = await checkInventory(refresh);
    return {
      content: [{ type: "text", text: formatSummaryText(data) }],
      structuredContent: data,
    };
  },
);

registerAppTool(
  server,
  "start_plugin_update",
  {
    title: "Restart & Update Plugins",
    description:
      "User-triggered action (app-only): spawns the detached PowerShell updater outside Antigravity's Job Object to close Antigravity cleanly, update plugins, and reopen Antigravity.",
    inputSchema: z.object({
      mode: z.enum(["outdated", "all"]).optional().default("outdated"),
      countdownSeconds: z.number().int().min(1).max(30).optional().default(3),
    }),
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  async (args: { mode?: "outdated" | "all"; countdownSeconds?: number }) => {
    const mode = args?.mode ?? "outdated";
    const countdown = args?.countdownSeconds ?? 3;

    if (mode === "outdated") {
      const check = await checkInventory(false);
      if (check.outdatedCount === 0) {
        const res = {
          started: false,
          mode,
          message: "All managed plugins are already up to date. No restart needed.",
          outdatedCount: 0,
        };
        return {
          content: [{ type: "text", text: res.message }],
          structuredContent: res,
        };
      }
    }

    const psArgs = [
      "-LaunchDetached",
      "-CountdownSeconds",
      String(countdown),
      "-Json",
    ];
    if (mode === "all") psArgs.push("-All");

    const raw = await runUpdaterScript(psArgs, 20000);
    const parsed = raw ? JSON.parse(raw) : {};
    const res = {
      started: Boolean(parsed.ok),
      pid: parsed.detachedPid ?? null,
      logPath: parsed.logPath ?? LOG_PATH,
      countdownSeconds: countdown,
      mode,
      message: `Detached updater launched (PID: ${parsed.detachedPid ?? "?"}). Antigravity will restart in ${countdown}s.`,
    };
    return {
      content: [{ type: "text", text: res.message }],
      structuredContent: res,
    };
  },
);

registerAppTool(
  server,
  "get_update_log",
  {
    title: "Get Last Update Log",
    description: "Read the most recent plugin updater log file.",
    inputSchema: z.object({}),
    _meta: {
      ui: {
        visibility: ["app", "model"],
      },
    },
  },
  async () => {
    const lastRunLog = await readLastRunLog();
    return {
      content: [
        {
          type: "text",
          text: lastRunLog || "No update run log found yet.",
        },
      ],
      structuredContent: {
        logPath: LOG_PATH,
        lastRunLog,
      },
    };
  },
);

process.stdin.on("end", () => {
  process.exit(0);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("plugin-updater MCP server error:", err);
  process.exit(1);
});
