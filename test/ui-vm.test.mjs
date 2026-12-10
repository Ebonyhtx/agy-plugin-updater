import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

test("dist/app.html executes cleanly in isolated browser VM and renders tool result", async () => {
  const html = await fs.readFile(path.join(repoRoot, "dist", "app.html"), "utf8");
  const scriptMatches = [...html.matchAll(/<script>\r?\n([\s\S]*?)\r?\n<\/script>/g)];
  assert.equal(scriptMatches.length, 1, "Expected exactly one inline script tag");

  const js = scriptMatches[0][1];
  assert.equal(js.includes("<!DOCTYPE"), false, "Script must not contain expanded HTML prefix");

  const elems = {};
  const listeners = {};
  const styleMap = {};
  const postedMethods = [];

  const makeEl = (tag) => ({
    tagName: tag,
    style: {},
    children: [],
    className: "",
    textContent: "",
    hidden: false,
    disabled: false,
    addEventListener(ev, fn) {
      (this._ev ||= {})[ev] = fn;
    },
    appendChild(child) {
      this.children.push(child);
    },
    replaceChildren(...children) {
      this.children = children;
    },
    setAttribute() {},
  });
  const getEl = (id) => (elems[id] ||= makeEl(id));

  const sandbox = {
    console: { log() {}, debug() {}, info() {}, warn() {}, error() {} },
    navigator: { language: "en-US" },
    window: null,
    document: {
      body: makeEl("body"),
      documentElement: {
        style: { height: "", setProperty: (k, v) => (styleMap[k] = v) },
        setAttribute() {},
        getBoundingClientRect: () => ({ height: 420 }),
      },
      head: makeEl("head"),
      createElement: makeEl,
      getElementById: getEl,
    },
    innerWidth: 800,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
    MessageChannel: globalThis.MessageChannel,
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.parent = {
    postMessage: (msg) => {
      postedMethods.push(msg.method || `id=${msg.id}`);
      if (msg.method === "ui/initialize") {
        setTimeout(() => {
          for (const fn of listeners.message || []) {
            fn({
              source: sandbox.parent,
              origin: "https://antigravity.local",
              data: {
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  protocolVersion: msg.params.protocolVersion,
                  hostInfo: { name: "antigravity", version: "2.39.0" },
                  hostCapabilities: { serverTools: {} },
                  hostContext: {
                    theme: "light",
                    locale: "zh-CN",
                    styles: { variables: { "--color-background-primary": "#ffffff" } },
                  },
                },
              },
            });
          }
        }, 5);
      }
      if (msg.method === "ui/notifications/initialized") {
        setTimeout(() => {
          for (const fn of listeners.message || []) {
            fn({
              source: sandbox.parent,
              origin: "https://antigravity.local",
              data: {
                jsonrpc: "2.0",
                method: "ui/notifications/tool-result",
                params: {
                  content: [{ type: "text", text: "ok" }],
                  structuredContent: {
                    plugins: [
                      {
                        Name: "gmail",
                        Kind: "marketplace",
                        Marketplace: "antigravity-plugins-official",
                        ConfigVer: "0.0.8",
                        DiskVer: "0.0.8",
                        LatestVer: "0.0.9",
                        WasDisabled: false,
                        NeedsUpdate: true,
                        Status: "update-available",
                      },
                    ],
                    outdatedCount: 1,
                    totalCount: 1,
                    checkedAt: "2026-12-10T12:00:00Z",
                    refreshed: true,
                    lastRunLog: "",
                  },
                },
              },
            });
          }
        }, 10);
      }
    },
  };

  vm.runInNewContext(js, sandbox);

  await new Promise((r) => setTimeout(r, 250));

  assert.ok(postedMethods.includes("ui/initialize"));
  assert.ok(postedMethods.includes("ui/notifications/initialized"));
  assert.equal(styleMap["--color-background-primary"], "#ffffff");
  assert.equal(elems["summary-badge"].textContent, "1 个可更新");
  assert.equal(elems["update-btn"].disabled, false);
  assert.equal(elems["plugin-list"].children.length, 1);
});
