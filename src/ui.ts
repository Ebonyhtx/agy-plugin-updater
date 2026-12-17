import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

type Lang = "zh" | "en";

interface PluginItem {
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
}

interface InventoryPayload {
  plugins: PluginItem[];
  outdatedCount: number;
  totalCount: number;
  checkedAt: string;
  refreshed: boolean;
  lastRunLog?: string;
}

const I18N = {
  zh: {
    title: "插件更新器",
    subtitleIdle: "仅在点击按钮时执行检查或重启更新",
    checkingBadge: "检查中",
    refresh: "刷新检查",
    refreshing: "检查中...",
    reinstallAll: "重装全部",
    updateReady: (n: number) => `重启并更新 (${n})`,
    allUpToDateBtn: "全部已是最新",
    outdatedBadge: (n: number) => `${n} 个可更新`,
    upToDateBadge: (n: number) => `全部最新 (${n})`,
    checkedAt: (t: string, refreshed: boolean) =>
      `检查于 ${t} · ${refreshed ? "已联网同步目录" : "本地缓存"}`,
    empty: "未发现受管插件（Marketplace / agy-fast / Git 插件）。",
    disabledTag: "已禁用",
    latestTag: "最新",
    dirtyTag: "有本地改动，已跳过",
    staleTag: "标签异常",
    staleDetail: (latest: string | null, disk: string | null) =>
      `上游 ${latest ? `v${latest}` : "最新"} 标签指向的仍是已安装的 ${disk ? `v${disk}` : "旧"} 代码，没有可安装的新版本（上游发布标签可能打错了位置）`,
    bannerStale: (n: number) =>
      `检测到 ${n} 个上游标签异常（新标签仍指向已安装的版本），已跳过更新；这不是本机或网络问题。`,
    bannerInit: "正在检测已安装插件，不会自动重启 Antigravity。",
    bannerChecking: (refresh: boolean) =>
      refresh ? "正在联网同步目录并检查更新..." : "正在读取插件状态...",
    bannerOutdated: (n: number) =>
      `检测到 ${n} 个插件有新版本。当前不会自动执行；点击上方「重启并更新」并确认后才会关闭并重启 Antigravity 完成更新。`,
    bannerAllLatest: "所有受管插件均已是最新版本，无需重启 Antigravity。",
    confirmOutdated: (n: number) =>
      `确认在 3 秒后关闭 Antigravity，更新 ${n} 个待更新插件并自动重启？`,
    confirmAll: (n: number) =>
      `确认在 3 秒后关闭 Antigravity，强制重装全部 ${n} 个插件并自动重启？`,
    confirmYes: "确认立即重启更新",
    confirmNo: "取消",
    launching: "正在启动外部独立更新窗口...",
    launched: (pid: number | null | undefined, sec: number) =>
      `已启动独立更新窗口（PID: ${pid ?? "?"}），将在 ${sec} 秒后关闭 Antigravity、完成更新并自动重开。`,
    noRestartNeeded: "所有受管插件均已是最新版本，无需重启 Antigravity。",
    showLog: "查看最近更新日志",
    hideLog: "收起最近更新日志",
    noLog: "暂无更新日志记录。",
    langBtn: "EN",
    connectErr: (e: string) => `连接 Antigravity 宿主失败: ${e}`,
    checkErr: (e: string) => `检查更新失败: ${e}`,
    launchErr: (e: string) => `启动更新失败: ${e}`,
  },
  en: {
    title: "Plugin Updater",
    subtitleIdle: "Never auto-restarts; runs only when you click update",
    checkingBadge: "Checking",
    refresh: "Refresh Check",
    refreshing: "Checking...",
    reinstallAll: "Reinstall All",
    updateReady: (n: number) => `Restart & Update (${n})`,
    allUpToDateBtn: "All Up to Date",
    outdatedBadge: (n: number) => `${n} update${n === 1 ? "" : "s"}`,
    upToDateBadge: (n: number) => `Up to date (${n})`,
    checkedAt: (t: string, refreshed: boolean) =>
      `Checked at ${t} · ${refreshed ? "live catalog" : "cached"}`,
    empty: "No managed plugins found (Marketplace / agy-fast / Git).",
    disabledTag: "Disabled",
    latestTag: "Latest",
    dirtyTag: "Dirty git tree (skipped)",
    staleTag: "Stale tag",
    staleDetail: (latest: string | null, disk: string | null) =>
      `Upstream ${latest ? `v${latest}` : "latest"} tag still points at the installed ${disk ? `v${disk}` : "older"} code; nothing newer to install (the upstream release tag looks mis-targeted)`,
    bannerStale: (n: number) =>
      `${n} upstream tag(s) look stale (new tag still points at an already-installed version) and were skipped; this is not a local or network problem.`,
    bannerInit: "Scanning installed plugins. Antigravity will not restart automatically.",
    bannerChecking: (refresh: boolean) =>
      refresh ? "Syncing remote catalogs and checking versions..." : "Loading plugin status...",
    bannerOutdated: (n: number) =>
      `${n} plugin update(s) available. Nothing runs automatically—click "Restart & Update" and confirm when you are ready.`,
    bannerAllLatest: "All managed plugins are up to date. No restart needed.",
    confirmOutdated: (n: number) =>
      `Close Antigravity in 3s, update ${n} plugin(s), and relaunch automatically?`,
    confirmAll: (n: number) =>
      `Close Antigravity in 3s, force reinstall all ${n} plugin(s), and relaunch automatically?`,
    confirmYes: "Confirm Restart & Update",
    confirmNo: "Cancel",
    launching: "Launching detached updater window...",
    launched: (pid: number | null | undefined, sec: number) =>
      `Detached updater launched (PID: ${pid ?? "?"}). Antigravity will close in ${sec}s, update plugins, and reopen automatically.`,
    noRestartNeeded: "All managed plugins are already up to date. No restart needed.",
    showLog: "Show Last Update Log",
    hideLog: "Hide Last Update Log",
    noLog: "No update run log found yet.",
    langBtn: "中文",
    connectErr: (e: string) => `Failed to connect to Antigravity host: ${e}`,
    checkErr: (e: string) => `Check failed: ${e}`,
    launchErr: (e: string) => `Failed to launch updater: ${e}`,
  },
} as const;

const el = {
  titleText: document.getElementById("title-text") as HTMLHeadingElement,
  subtitleText: document.getElementById("checked-meta") as HTMLSpanElement,
  summaryBadge: document.getElementById("summary-badge") as HTMLSpanElement,
  langBtn: document.getElementById("lang-btn") as HTMLButtonElement,
  refreshBtn: document.getElementById("refresh-btn") as HTMLButtonElement,
  updateBtn: document.getElementById("update-btn") as HTMLButtonElement,
  reinstallAllBtn: document.getElementById("reinstall-all-btn") as HTMLButtonElement,
  confirmBar: document.getElementById("confirm-bar") as HTMLDivElement,
  confirmText: document.getElementById("confirm-text") as HTMLSpanElement,
  confirmYesBtn: document.getElementById("confirm-yes-btn") as HTMLButtonElement,
  confirmNoBtn: document.getElementById("confirm-no-btn") as HTMLButtonElement,
  statusBanner: document.getElementById("status-banner") as HTMLDivElement,
  pluginList: document.getElementById("plugin-list") as HTMLDivElement,
  logToggle: document.getElementById("log-toggle") as HTMLButtonElement,
  logBox: document.getElementById("log-box") as HTMLPreElement,
};

let lang: Lang = navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
let langPinned = false;
let currentData: InventoryPayload | null = null;
let pendingMode: "outdated" | "all" | null = null;
let isBusy = false;
let hasInitialData = false;
let updateLaunched = false;

const app = new App({ name: "PluginUpdater", version: "1.0.1" }, {});

function t() {
  return I18N[lang];
}

function applyStaticLabels() {
  const dict = t();
  el.titleText.textContent = dict.title;
  el.langBtn.textContent = dict.langBtn;
  el.refreshBtn.textContent = isBusy ? dict.refreshing : dict.refresh;
  el.reinstallAllBtn.textContent = dict.reinstallAll;
  el.confirmYesBtn.textContent = dict.confirmYes;
  el.confirmNoBtn.textContent = dict.confirmNo;
  el.logToggle.textContent = el.logBox.hidden ? dict.showLog : dict.hideLog;
  if (!hasInitialData) {
    el.summaryBadge.textContent = dict.checkingBadge;
    el.subtitleText.textContent = dict.subtitleIdle;
    el.statusBanner.textContent = dict.bannerInit;
  }
}

function applyContext(ctx?: McpUiHostContext) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (!langPinned && ctx.locale) {
    lang = ctx.locale.toLowerCase().startsWith("zh") ? "zh" : "en";
    applyStaticLabels();
    if (currentData) renderPlugins(currentData);
  }
}

function setBanner(kind: "info" | "success" | "warn" | "danger", text: string) {
  el.statusBanner.className = `banner banner-${kind}`;
  el.statusBanner.textContent = text;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function syncButtons() {
  const dict = t();
  const outdatedCount = currentData?.outdatedCount ?? 0;
  const totalCount = currentData?.totalCount ?? 0;

  el.refreshBtn.disabled = isBusy || updateLaunched;
  el.refreshBtn.textContent = isBusy ? dict.refreshing : dict.refresh;
  el.updateBtn.disabled = isBusy || updateLaunched || outdatedCount === 0;
  el.reinstallAllBtn.disabled = isBusy || updateLaunched || totalCount === 0;
  el.confirmYesBtn.disabled = isBusy || updateLaunched;
  el.confirmNoBtn.disabled = isBusy || updateLaunched;

  el.updateBtn.textContent =
    outdatedCount > 0 ? dict.updateReady(outdatedCount) : dict.allUpToDateBtn;
}

function renderPlugins(data: InventoryPayload) {
  const dict = t();
  hasInitialData = true;
  currentData = data;
  const staleCount = data.plugins.filter((p) => p.Status === "stale-tag").length;

  if (data.outdatedCount > 0) {
    el.summaryBadge.className = "badge badge-warn";
    el.summaryBadge.textContent = dict.outdatedBadge(data.outdatedCount);
  } else {
    el.summaryBadge.className = "badge badge-ok";
    el.summaryBadge.textContent = dict.upToDateBadge(data.totalCount);
  }

  el.subtitleText.textContent = dict.checkedAt(
    formatTime(data.checkedAt),
    data.refreshed,
  );

  el.pluginList.replaceChildren();

  const sorted = [...data.plugins].sort((a, b) => {
    if (a.NeedsUpdate !== b.NeedsUpdate) return a.NeedsUpdate ? -1 : 1;
    return a.Name.localeCompare(b.Name);
  });

  if (sorted.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = dict.empty;
    el.pluginList.appendChild(empty);
  } else {
    for (const item of sorted) {
      const row = document.createElement("div");
      row.className = item.NeedsUpdate ? "plugin-row row-outdated" : "plugin-row";

      const left = document.createElement("div");
      left.className = "plugin-main";

      const titleLine = document.createElement("div");
      titleLine.className = "plugin-title-line";

      const nameEl = document.createElement("span");
      nameEl.className = "plugin-name";
      nameEl.textContent = item.Name;
      titleLine.appendChild(nameEl);

      if (item.WasDisabled) {
        const disabledTag = document.createElement("span");
        disabledTag.className = "pill pill-muted";
        disabledTag.textContent = dict.disabledTag;
        titleLine.appendChild(disabledTag);
      }

      const sourceEl = document.createElement("div");
      sourceEl.className = "plugin-source";
      sourceEl.textContent = item.Marketplace;

      left.appendChild(titleLine);
      left.appendChild(sourceEl);

      const noteText =
        item.Status === "stale-tag"
          ? dict.staleDetail(item.LatestVer, item.DiskVer)
          : item.Note?.trim() || "";
      if (noteText) {
        const noteEl = document.createElement("div");
        noteEl.className = "plugin-note";
        noteEl.textContent = noteText;
        left.appendChild(noteEl);
      }

      const right = document.createElement("div");
      right.className = "plugin-status";

      const verTag = document.createElement("span");
      if (item.NeedsUpdate) {
        verTag.className = "pill pill-warn";
        verTag.textContent = `${item.DiskVer || "?"} -> ${item.LatestVer || "?"}`;
      } else if (item.Status === "up-to-date") {
        verTag.className = "pill pill-ok";
        verTag.textContent = `${item.DiskVer || "?"} · ${dict.latestTag}`;
      } else if (item.Status === "stale-tag") {
        verTag.className = "pill pill-warn";
        verTag.textContent = `${item.DiskVer || "?"} · ${dict.staleTag}`;
      } else if (item.Status === "dirty-skipped") {
        verTag.className = "pill pill-muted";
        verTag.textContent = `${item.DiskVer || "?"} · ${dict.dirtyTag}`;
      } else {
        verTag.className = "pill pill-muted";
        verTag.textContent = `${item.DiskVer || "?"} · ${item.Status}`;
      }
      right.appendChild(verTag);

      row.appendChild(left);
      row.appendChild(right);
      el.pluginList.appendChild(row);
    }
  }

  if (typeof data.lastRunLog === "string" && data.lastRunLog.trim()) {
    el.logBox.textContent = data.lastRunLog;
  } else {
    el.logBox.textContent = dict.noLog;
  }

  if (!updateLaunched) {
    if (data.outdatedCount > 0) {
      setBanner("info", dict.bannerOutdated(data.outdatedCount));
    } else if (staleCount > 0) {
      setBanner("warn", dict.bannerStale(staleCount));
    } else {
      setBanner("success", dict.bannerAllLatest);
    }
  }

  syncButtons();
}

async function runCheck(refresh: boolean) {
  if (isBusy || updateLaunched) return;
  const dict = t();
  isBusy = true;
  pendingMode = null;
  el.confirmBar.hidden = true;
  syncButtons();
  setBanner("info", dict.bannerChecking(refresh));

  try {
    const res = await app.callServerTool({
      name: "check_plugin_updates",
      arguments: { refresh },
    });
    if (res.isError) {
      const errText =
        res.content?.map((c) => ("text" in c ? c.text : "")).join(" ") ||
        dict.checkErr("unknown");
      setBanner("danger", errText);
    } else if (res.structuredContent) {
      renderPlugins(res.structuredContent as unknown as InventoryPayload);
    }
  } catch (err) {
    setBanner("danger", dict.checkErr(String(err)));
  } finally {
    isBusy = false;
    syncButtons();
  }
}

function requestConfirm(mode: "outdated" | "all") {
  if (isBusy || updateLaunched) return;
  const dict = t();
  pendingMode = mode;
  const count =
    mode === "all"
      ? currentData?.totalCount ?? 0
      : currentData?.outdatedCount ?? 0;
  el.confirmText.textContent =
    mode === "all" ? dict.confirmAll(count) : dict.confirmOutdated(count);
  el.confirmBar.hidden = false;
}

async function executeUpdate() {
  if (!pendingMode || isBusy || updateLaunched) return;
  const dict = t();
  const mode = pendingMode;
  isBusy = true;
  el.confirmBar.hidden = true;
  syncButtons();
  setBanner("info", dict.launching);

  try {
    const res = await app.callServerTool({
      name: "start_plugin_update",
      arguments: { mode, countdownSeconds: 3 },
    });
    const sc = res.structuredContent as
      | { started?: boolean; message?: string; pid?: number; countdownSeconds?: number }
      | undefined;
    if (res.isError) {
      const errText =
        res.content?.map((c) => ("text" in c ? c.text : "")).join(" ") ||
        dict.launchErr("unknown");
      setBanner("danger", errText);
    } else if (sc?.started) {
      updateLaunched = true;
      setBanner("warn", dict.launched(sc.pid, sc.countdownSeconds ?? 3));
    } else {
      setBanner("success", dict.noRestartNeeded);
    }
  } catch (err) {
    setBanner("danger", dict.launchErr(String(err)));
  } finally {
    pendingMode = null;
    isBusy = false;
    syncButtons();
  }
}

el.langBtn.addEventListener("click", () => {
  langPinned = true;
  lang = lang === "zh" ? "en" : "zh";
  applyStaticLabels();
  if (currentData) {
    renderPlugins(currentData);
  }
  if (pendingMode) {
    requestConfirm(pendingMode);
  }
});
el.refreshBtn.addEventListener("click", () => void runCheck(true));
el.updateBtn.addEventListener("click", () => requestConfirm("outdated"));
el.reinstallAllBtn.addEventListener("click", () => requestConfirm("all"));
el.confirmYesBtn.addEventListener("click", () => void executeUpdate());
el.confirmNoBtn.addEventListener("click", () => {
  pendingMode = null;
  el.confirmBar.hidden = true;
});
el.logToggle.addEventListener("click", () => {
  const hidden = el.logBox.hidden;
  el.logBox.hidden = !hidden;
  el.logToggle.textContent = hidden ? t().hideLog : t().showLog;
});

app.ontoolinput = () => {
  if (!hasInitialData) {
    setBanner("info", t().bannerChecking(false));
  }
};

app.ontoolresult = (result) => {
  if (result.structuredContent) {
    renderPlugins(result.structuredContent as unknown as InventoryPayload);
  }
};

app.onhostcontextchanged = (ctx) => applyContext(ctx);

window.addEventListener("error", (ev) => {
  setBanner("danger", `UI error: ${ev.message || "unknown"}`);
});

window.addEventListener("unhandledrejection", (ev) => {
  setBanner("danger", `UI async error: ${String(ev.reason || "unknown")}`);
});

async function boot() {
  applyStaticLabels();
  try {
    await app.connect();
    applyContext(app.getHostContext());

    setTimeout(() => {
      if (!hasInitialData && !isBusy) {
        void runCheck(false);
      }
    }, 600);
  } catch (err) {
    setBanner("danger", t().connectErr(String(err)));
  }
}

void boot();
