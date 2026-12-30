// Apna Handoff — main process. Hamara apna code, sirf Electron framework.
// Password/cookie kabhi store nahi hota: login webview ke andar hota hai,
// har account ka session alag partition me rehta hai.

const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, session } = require("electron");
const fs = require("fs");
const path = require("path");
const { buildManualPackage } = require("./lib/package-text");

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
    width: 1400,
    height: 900,
    title: "Apna Handoff",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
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

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
