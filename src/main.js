// Apna Handoff — main process. Hamara apna code, sirf Electron framework.
// Password/cookie kabhi store nahi hota: login webview ke andar hota hai,
// har account ka session alag partition me rehta hai.

const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, session } = require("electron");
const fs = require("fs");
const path = require("path");
let autoUpdater = null;
try { ({ autoUpdater } = require("electron-updater")); } catch (_) { /* dev me nahi hoga */ }
const { buildManualPackage } = require("./lib/package-text");
const { detectLimit, extractUsage, buildAutoPackage } = require("./lib/auto-handoff");

const MUSE_URL = "https://muse.ai";

function accountsFile() {
  return path.join(app.getPath("userData"), "accounts.json");
}

function loadAccounts() {
  try {
    const data = JSON.parse(fs.readFileSync(accountsFile(), "utf8"));
    if (Array.isArray(data.accounts)) {
      // Sirf naam/id — koi credential kabhi save nahi hota.
      return data.accounts
        .filter((a) => a && typeof a.id === "string" && typeof a.name === "string")
        .map((a) => ({ id: a.id, name: a.name }));
    }
  } catch (_) { /* pehli baar file nahi hogi */ }
  return [];
}

function saveAccounts(accounts) {
  const clean = (Array.isArray(accounts) ? accounts : [])
    .filter((a) => a && /^[a-zA-Z0-9-]+$/.test(a.id) && typeof a.name === "string")
    .map((a) => ({ id: a.id, name: a.name.slice(0, 60) }));
  fs.mkdirSync(path.dirname(accountsFile()), { recursive: true });
  fs.writeFileSync(accountsFile(), JSON.stringify({ accounts: clean }, null, 2), "utf8");
  return clean;
}

const FILE_FILTERS = {
  referenceImages: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif"] }],
  voiceSamples: [{ name: "Audio", extensions: ["mp3", "wav", "m4a", "ogg", "aac"] }],
  stoppedVideo: [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv"] }],
  lastFrame: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }],
  otherFiles: [{ name: "Sab files", extensions: ["*"] }],
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Apna Handoff",
    backgroundColor: "#0b0d12",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      // User online na ho tab bhi auto handoff chale — background me dheema mat karo.
      backgroundThrottling: false,
    },
  });
  // Poori screen par khule — maximize loadFile se PEHLE, warna webview
  // chhote size par banta hai aur guest page aadha (upar chipka) reh jata hai.
  win.maximize();
  win.once("ready-to-show", () => { win.show(); win.maximize(); });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  return win;
}

app.whenReady().then(() => {
  ipcMain.handle("accounts:load", () => loadAccounts());
  ipcMain.handle("accounts:save", (_e, accounts) => saveAccounts(accounts));

  ipcMain.handle("account:clear-session", async (_e, id) => {
    if (!/^[a-zA-Z0-9-]+$/.test(String(id))) return false;
    const ses = session.fromPartition(`persist:account-${id}`);
    await ses.clearStorageData();
    await ses.clearCache();
    return true;
  });

  ipcMain.handle("files:pick", async (event, group) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      title: "Files chuno",
      properties: ["openFile", "multiSelections"],
      filters: FILE_FILTERS[group] || FILE_FILTERS.otherFiles,
    });
    if (result.canceled) return [];
    return result.filePaths.map((p) => {
      let size = null;
      try { size = fs.statSync(p).size; } catch (_) {}
      return { name: path.basename(p), path: p, size };
    });
  });

  ipcMain.handle("package:build", (_e, input) => buildManualPackage(input || {}));

  // ---- Auto handoff (v2) ----
  // Page ka text renderer bhejta hai; limit/usage ka faisla yahan tested
  // logic se hota hai. Koi cookie/password yahan bhi nahi aata.
  ipcMain.handle("auto:analyze", (_e, pageText) => {
    const text = String(pageText || "").slice(-30000);
    return { limit: detectLimit(text), usage: extractUsage(text) };
  });

  ipcMain.handle("auto:build-package", (_e, input) => buildAutoPackage(input || {}));

  // Auto package ko bina poochhe userData ke andar save karo.
  // v3: photo/video/audio page ke andar se base64 me aati hain, wahi
  // folder me likhi jati hain. URL wali photo bhi session se download
  // try hoti hai (backup). payload.folder diya ho to usi folder me
  // final text/manifest update hota hai. Fail ho to naam failed me.
  ipcMain.handle("auto:save-package", async (_e, payload) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const base = path.join(app.getPath("userData"), "handoff-auto");
    let folder = String(payload?.folder || "");
    if (!folder || !folder.startsWith(base)) {
      folder = path.join(base, `package-${stamp}`);
    }
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "handoff.txt"), String(payload?.text || ""), "utf8");

    const downloaded = [];
    const failed = [];
    const safeName = (name, fallback) => {
      const clean = path.basename(String(name || "")).replace(/[^\w.\- ]+/g, "_").trim();
      return clean && clean !== "." && clean !== ".." ? clean : fallback;
    };

    // Page se aayi base64 files (reference photo, last frame, video, voice).
    const mediaFiles = Array.isArray(payload?.files) ? payload.files : [];
    for (let i = 0; i < mediaFiles.length; i++) {
      const f = mediaFiles[i];
      const name = safeName(f?.name, `file-${i + 1}`);
      try {
        const buf = Buffer.from(String(f?.base64 || ""), "base64");
        if (!buf.length || buf.length > 30 * 1024 * 1024) throw new Error("size theek nahi");
        fs.writeFileSync(path.join(folder, name), buf);
        if (!downloaded.includes(name)) downloaded.push(name);
      } catch (_) {
        failed.push(name);
      }
    }

    // URL wali photo jo base64 me nahi aayi, session se download try karo.
    const images = Array.isArray(payload?.manifest?.images) ? payload.manifest.images : [];
    const accountId = String(payload?.sourceAccountId || "");
    const ses = /^[a-zA-Z0-9-]+$/.test(accountId)
      ? session.fromPartition(`persist:account-${accountId}`)
      : session.defaultSession;
    let urlIndex = 0;
    for (const im of images) {
      if (mediaFiles.some((f) => f.kind === "image")) break; // photo aa gayi, URL dobara nahi
      const url = im?.url;
      urlIndex++;
      if (!/^https?:\/\//i.test(String(url || ""))) continue;
      try {
        const res = await ses.fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = res.headers.get("content-type") || "";
        const ext = type.includes("png") ? ".png" : type.includes("webp") ? ".webp"
          : type.includes("gif") ? ".gif" : ".jpg";
        const name = `reference-url-${urlIndex}${ext}`;
        fs.writeFileSync(path.join(folder, name), Buffer.from(await res.arrayBuffer()));
        downloaded.push(name);
      } catch (_) {
        failed.push(url);
      }
    }
    // Folder me pehle se padi files bhi gin lo (final update wali call par).
    for (const name of fs.readdirSync(folder)) {
      if (name !== "handoff.txt" && name !== "manifest.json" && !downloaded.includes(name)) {
        downloaded.push(name);
      }
    }
    fs.writeFileSync(
      path.join(folder, "manifest.json"),
      JSON.stringify({ ...(payload?.manifest || {}), downloadedFiles: downloaded, failedDownloads: failed }, null, 2),
      "utf8"
    );
    return { folder, downloaded, failed };
  });

  ipcMain.handle("package:save-folder", async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      title: "Package kahan save karu? Folder chuno",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return null;

    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const folder = path.join(result.filePaths[0], `handoff-package-${stamp}`);
    fs.mkdirSync(folder, { recursive: true });

    const text = String(payload?.text || "");
    const manifest = payload?.manifest || {};
    fs.writeFileSync(path.join(folder, "handoff.txt"), text, "utf8");

    const copied = [];
    const failed = [];
    const usedNames = new Set(["handoff.txt", "manifest.json"]);
    for (const group of Object.keys(manifest.files || {})) {
      for (const f of manifest.files[group] || []) {
        if (!f.path) { failed.push(f.name); continue; }
        let name = path.basename(f.path);
        if (usedNames.has(name)) {
          const ext = path.extname(name);
          name = `${path.basename(name, ext)}-${group}${ext}`;
        }
        usedNames.add(name);
        try {
          fs.copyFileSync(f.path, path.join(folder, name));
          copied.push(name);
        } catch (_) {
          failed.push(f.name);
        }
      }
    }
    fs.writeFileSync(
      path.join(folder, "manifest.json"),
      JSON.stringify({ ...manifest, copiedFiles: copied, failedFiles: failed }, null, 2),
      "utf8"
    );
    return { folder, copied, failed };
  });

  ipcMain.handle("clipboard:copy", (_e, text) => {
    clipboard.writeText(String(text || ""));
    return true;
  });

  ipcMain.handle("folder:open", (_e, folder) => shell.openPath(String(folder || "")));

  ipcMain.handle("app:muse-url", () => MUSE_URL);
  ipcMain.handle("app:version", () => app.getVersion());

  // ---- In-app update (GitHub Releases se, electron-updater) ----
  // Update sirf app ki files badalta hai; userData (accounts.json + har
  // account ka persist session) waisa ka waisa rehta hai, isliye update
  // ke baad bhi login bane rehte hain, dobara login nahi karna padta.
  createWindow();
  const sendUpdate = (payload) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("update:event", payload);
    }
  };
  if (autoUpdater && app.isPackaged) {
    autoUpdater.autoDownload = true;
    autoUpdater.disableDifferentialDownload = true; // poora download, blockmap par nirbhar nahi       // naya version khud download ho
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on("checking-for-update", () => sendUpdate({ type: "checking" }));
    autoUpdater.on("update-available", (info) => sendUpdate({ type: "available", version: info.version }));
    autoUpdater.on("update-not-available", () => sendUpdate({ type: "none" }));
    autoUpdater.on("download-progress", (p) => sendUpdate({ type: "progress", percent: Math.round(p.percent || 0) }));
    autoUpdater.on("update-downloaded", (info) => sendUpdate({ type: "downloaded", version: info.version }));
    autoUpdater.on("error", (err) => sendUpdate({ type: "error", message: String(err?.message || err).slice(0, 300) }));
  }
  ipcMain.handle("update:check", async () => {
    if (!autoUpdater || !app.isPackaged) {
      return { ok: false, reason: "Ye test/dev version hai — update sirf install kiye hue app me chalta hai." };
    }
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: `Update check fail: ${String(e?.message || e).slice(0, 200)}` };
    }
  });
  ipcMain.handle("update:install", () => {
    if (autoUpdater && app.isPackaged) autoUpdater.quitAndInstall();
    return true;
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
