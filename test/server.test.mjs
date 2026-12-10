import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const serverPath = path.join(repoRoot, "dist", "mcp-server.mjs");

function callMcp(requests) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PLUGIN_ROOT: repoRoot },
    });

    let buf = "";
    let stderr = "";
    const replies = new Map();
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`MCP server timeout. stderr=${stderr}`));
    }, 8000);

    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });

    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) {
          replies.set(msg.id, msg);
          if (replies.size >= requests.length) {
            clearTimeout(timer);
            child.kill();
            resolve(replies);
          }
        }
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    for (const req of requests) {
      child.stdin.write(JSON.stringify(req) + "\n");
      if (req.id === 1) {
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
        );
      }
    }
  });
}

test("MCP server initializes, lists app tools & entrypoints, and serves ui:// resource", async () => {
  const replies = await callMcp([
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
            "com.google.antigravity/ui": { entrypoints: ["aux_pane", "global"] },
          },
        },
        clientInfo: { name: "test-suite", version: "1.0.0" },
      },
    },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "ui://plugin-updater/app.html" },
    },
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_update_log", arguments: {} },
    },
  ]);

  const init = replies.get(1);
  assert.equal(init.result.serverInfo.name, "plugin-updater");

  const toolsList = replies.get(2).result.tools;
  const openTool = toolsList.find((t) => t.name === "open_plugin_updater");
  assert.ok(openTool, "open_plugin_updater must be registered");
  assert.equal(openTool._meta.ui.resourceUri, "ui://plugin-updater/app.html");
  assert.deepEqual(
    openTool._meta["com.google.antigravity/ui"].entrypoints.map((e) => e.type),
    ["aux_pane", "global"],
  );

  const startTool = toolsList.find((t) => t.name === "start_plugin_update");
  assert.ok(startTool, "start_plugin_update must be registered");
  assert.deepEqual(startTool._meta.ui.visibility, ["app"]);

  const resource = replies.get(3).result.contents[0];
  assert.equal(resource.uri, "ui://plugin-updater/app.html");
  assert.equal(resource.mimeType, "text/html;profile=mcp-app");
  assert.match(resource.text, /<!DOCTYPE html>/i);

  const logCall = replies.get(4).result;
  assert.ok(Array.isArray(logCall.content));
  assert.equal(typeof logCall.structuredContent.logPath, "string");
});

test("PowerShell scripts preserve UTF-8 BOM and have valid syntax on Windows", async (t) => {
  const psFiles = [
    path.join(repoRoot, "scripts", "update-plugins.ps1"),
    path.join(repoRoot, "install.ps1"),
  ];
  for (const file of psFiles) {
    const bytes = await fs.readFile(file);
    assert.equal(bytes[0], 0xef, `${file} missing UTF-8 BOM`);
    assert.equal(bytes[1], 0xbb, `${file} missing UTF-8 BOM`);
    assert.equal(bytes[2], 0xbf, `${file} missing UTF-8 BOM`);
  }

  if (process.platform !== "win32") {
    t.skip("PowerShell execution check runs on Windows only");
    return;
  }

  await new Promise((resolve, reject) => {
    const psExe = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const child = spawn(
      psExe,
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(repoRoot, "scripts", "update-plugins.ps1"),
        "-CheckOnly",
        "-Json",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("close", (code) => {
      assert.equal(code, 0, `CheckOnly failed: ${err}`);
      const parsed = JSON.parse(out.trim());
      assert.ok(Array.isArray(parsed));
      resolve();
    });
    child.on("error", reject);
  });
});
