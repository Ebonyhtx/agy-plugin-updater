import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const scriptPath = path.join(repoRoot, "scripts", "update-plugins.ps1");
const TARGET_COMMIT = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const INSTALLED_COMMIT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function getPowershellExe() {
  return path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

function runPowerShell(args, { env = {}, stdinText = "" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(getPowershellExe(), args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`PowerShell test timeout. stderr=${stderr}`));
    }, 40000);
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (stdinText) child.stdin.write(stdinText);
    child.stdin.end();
  });
}

async function createFakeEnvironment({ withState = true, updateChangesVersion = false } = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agy-updater-test-"));
  const home = path.join(tmp, "home");
  const agyFastDir = path.join(home, ".gemini", "config", "plugins", "agy-fast");
  await fs.mkdir(path.join(agyFastDir, "scripts"), { recursive: true });
  await fs.mkdir(path.join(agyFastDir, "dist"), { recursive: true });
  await fs.mkdir(path.join(home, ".gemini", "cache", "agy-fast"), { recursive: true });

  await fs.writeFile(
    path.join(agyFastDir, "plugin.json"),
    JSON.stringify({ name: "agy-fast", version: "0.3.5" }, null, 2),
  );

  // Stub agy-fast updater: reports a v0.4.0 tag pointing at TARGET_COMMIT.
  await fs.writeFile(
    path.join(agyFastDir, "dist", "updater.mjs"),
    `console.log(JSON.stringify({
  status: "available",
  currentVersion: "0.3.5",
  latestVersion: "0.4.0",
  latestRef: "v0.4.0",
  commitSha: "${TARGET_COMMIT}",
  installKind: "copied",
  message: "Update available: v0.3.5 -> v0.4.0."
}));\n`,
  );

  // Stub install.mjs: simulates agy-fast's update behavior.
  const afterVersion = updateChangesVersion ? "0.4.0" : "0.3.5";
  await fs.writeFile(
    path.join(agyFastDir, "scripts", "install.mjs"),
    `import fs from "node:fs";
const manifestPath = ${JSON.stringify(path.join(agyFastDir, "plugin.json"))};
const statePath = ${JSON.stringify(path.join(home, ".gemini", "cache", "agy-fast", "update-state.json"))};
${
  updateChangesVersion
    ? `const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.version = "0.4.0";
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
fs.writeFileSync(statePath, JSON.stringify({ lastAppliedVersion: "0.4.0", lastAppliedCommit: "${TARGET_COMMIT}" }));
console.log("Updated agy-fast v0.3.5 -> v0.4.0 (copied).");`
    : `console.log("Updated agy-fast v0.3.5 -> v0.3.5 (copied).");`
}
process.exit(0);\n`,
  );

  if (withState) {
    await fs.writeFile(
      path.join(home, ".gemini", "cache", "agy-fast", "update-state.json"),
      JSON.stringify(
        {
          lastAppliedVersion: "0.3.5",
          lastAppliedCommit: INSTALLED_COMMIT,
          knownTagCommits: {
            "v0.3.4": "cccccccccccccccccccccccccccccccccccccccc",
            "v0.3.5": INSTALLED_COMMIT,
          },
        },
        null,
        2,
      ),
    );
  }

  // Dummy agy.exe so Find-AgyExe succeeds without touching a real CLI.
  const dummyAgy = path.join(tmp, "agy.exe");
  await fs.writeFile(dummyAgy, "");

  return { tmp, home, agyFastDir, dummyAgy };
}

async function cleanup(tmp) {
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
}

test("check phase flags a mis-tagged upstream release as stale-tag", async (t) => {
  if (process.platform !== "win32") {
    t.skip("PowerShell execution test runs on Windows only");
    return;
  }
  const env = await createFakeEnvironment({ withState: true });
  try {
    // Record that the installed v0.3.5 IS the commit the v0.4.0 tag points at.
    await fs.writeFile(
      path.join(env.home, ".gemini", "cache", "agy-fast", "update-state.json"),
      JSON.stringify(
        {
          lastAppliedVersion: "0.3.5",
          lastAppliedCommit: TARGET_COMMIT,
          knownTagCommits: {
            "v0.3.5": TARGET_COMMIT,
            "v0.4.0": TARGET_COMMIT,
          },
        },
        null,
        2,
      ),
    );

    const res = await runPowerShell(
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-CheckOnly",
        "-Json",
      ],
      { env: { USERPROFILE: env.home, AGY_CLI_PATH: env.dummyAgy } },
    );
    assert.equal(res.code, 0, res.stderr);
    const parsed = JSON.parse(res.stdout.trim());
    const agyFast = parsed.find((p) => p.Name === "agy-fast");
    assert.ok(agyFast, "agy-fast item missing");
    assert.equal(agyFast.Status, "stale-tag");
    assert.equal(agyFast.NeedsUpdate, false);
    assert.equal(agyFast.LatestVer, "0.4.0");
    assert.match(agyFast.Note, /already installed as v0\.3\.5/);
  } finally {
    await cleanup(env.tmp);
  }
});

test("check phase still offers a real update when the tag points at a newer commit", async (t) => {
  if (process.platform !== "win32") {
    t.skip("PowerShell execution test runs on Windows only");
    return;
  }
  const env = await createFakeEnvironment({ withState: true });
  try {
    const res = await runPowerShell(
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-CheckOnly",
        "-Json",
      ],
      { env: { USERPROFILE: env.home, AGY_CLI_PATH: env.dummyAgy } },
    );
    assert.equal(res.code, 0, res.stderr);
    const parsed = JSON.parse(res.stdout.trim());
    const agyFast = parsed.find((p) => p.Name === "agy-fast");
    assert.ok(agyFast, "agy-fast item missing");
    assert.equal(agyFast.Status, "update-available");
    assert.equal(agyFast.NeedsUpdate, true);
  } finally {
    await cleanup(env.tmp);
  }
});

test("update phase fails when agy-fast reports success but the version did not change", async (t) => {
  if (process.platform !== "win32") {
    t.skip("PowerShell execution test runs on Windows only");
    return;
  }
  const env = await createFakeEnvironment({ withState: true, updateChangesVersion: false });
  try {
    // Run via -Command so Get-Process / Read-Host are stubbed: the test must
    // never close the real Antigravity process or block on console input.
    const command = [
      "function Get-Process { return @() }",
      "function Read-Host { return '' }",
      `& '${scriptPath}' -RunUpdate -NoRestart -CountdownSeconds 0`,
    ].join("; ");
    const res = await runPowerShell(
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
      { env: { USERPROFILE: env.home, AGY_CLI_PATH: env.dummyAgy } },
    );
    assert.equal(res.code, 1, `expected failure exit code, got ${res.code}: ${res.stdout} ${res.stderr}`);
    const logPath = path.join(env.home, ".gemini", "cache", "plugin-updater", "last-run.log");
    const log = (await fs.readFile(logPath, "utf8")).replace(/^\uFEFF/, "");
    assert.match(log, /agy-fast update verification failed: expected v0\.4\.0, but the installed version is v0\.3\.5 \(unchanged\)/);
    assert.match(log, /Summary: 0 succeeded, 1 failed\./);
    assert.equal(log.includes("agy-fast updated successfully"), false);
  } finally {
    await cleanup(env.tmp);
  }
});

test("update phase succeeds when agy-fast actually applies the expected version", async (t) => {
  if (process.platform !== "win32") {
    t.skip("PowerShell execution test runs on Windows only");
    return;
  }
  const env = await createFakeEnvironment({ withState: true, updateChangesVersion: true });
  try {
    const command = [
      "function Get-Process { return @() }",
      "function Read-Host { return '' }",
      `& '${scriptPath}' -RunUpdate -NoRestart -CountdownSeconds 0`,
    ].join("; ");
    const res = await runPowerShell(
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
      { env: { USERPROFILE: env.home, AGY_CLI_PATH: env.dummyAgy } },
    );
    assert.equal(res.code, 0, `${res.stdout} ${res.stderr}`);
    const logPath = path.join(env.home, ".gemini", "cache", "plugin-updater", "last-run.log");
    const log = (await fs.readFile(logPath, "utf8")).replace(/^\uFEFF/, "");
    assert.match(log, /agy-fast updated successfully \(v0\.3\.5 -> v0\.4\.0\)\./);
    assert.match(log, /Summary: 1 succeeded, 0 failed\./);
  } finally {
    await cleanup(env.tmp);
  }
});

test("relaunch uses WMI so Antigravity is detached from the updater console", async (t) => {
  if (process.platform !== "win32") {
    t.skip("PowerShell execution test runs on Windows only");
    return;
  }
  const env = await createFakeEnvironment({ withState: true, updateChangesVersion: true });
  try {
    const capturePath = path.join(env.tmp, "wmi-capture.txt");
    const command = [
      "function Get-Process { return @() }",
      "function Read-Host { return '' }",
      "function New-CimInstance { param([string]$ClassName, [hashtable]$Property, [switch]$ClientOnly) return [PSCustomObject]@{ ShowWindow = 1 } }",
      "function Invoke-CimMethod { param([string]$ClassName, [string]$MethodName, [hashtable]$Arguments) " +
        "if ($ClassName -eq 'Win32_Process' -and $MethodName -eq 'Create') { " +
        "[System.IO.File]::WriteAllText($env:FAKE_WMI_CAPTURE, ([string]$Arguments.CommandLine) + \"`n\" + ([string]$Arguments.CurrentDirectory)); " +
        "return [PSCustomObject]@{ ReturnValue = 0; ProcessId = 4242 } " +
        "} else { throw \"unexpected WMI call: $ClassName/$MethodName\" } }",
      `& '${scriptPath}' -RunUpdate -CountdownSeconds 0`,
    ].join("; ");
    const res = await runPowerShell(
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
      {
        env: {
          USERPROFILE: env.home,
          AGY_CLI_PATH: env.dummyAgy,
          AGY_PLUGIN_UPDATER_LAUNCH_CMD: env.dummyAgy,
          FAKE_WMI_CAPTURE: capturePath,
        },
      },
    );
    assert.equal(res.code, 0, `${res.stdout} ${res.stderr}`);
    const captured = await fs.readFile(capturePath, "utf8");
    const [commandLine, workDir] = captured.split(/\r?\n/);
    assert.equal(commandLine, `"${env.dummyAgy}"`);
    assert.equal(workDir, path.dirname(env.dummyAgy));
    assert.match(res.stdout, /Relaunching Antigravity/);
    assert.equal(res.stdout.includes("falling back to Start-Process"), false);
  } finally {
    await cleanup(env.tmp);
  }
});
