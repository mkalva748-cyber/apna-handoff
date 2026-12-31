// Preload bridge — renderer ko sirf ye safe kaam milte hain, Node nahi.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("handoff", {
  loadAccounts: () => ipcRenderer.invoke("accounts:load"),
  saveAccounts: (accounts) => ipcRenderer.invoke("accounts:save", accounts),
  clearAccountSession: (id) => ipcRenderer.invoke("account:clear-session", id),
  pickFiles: (group) => ipcRenderer.invoke("files:pick", group),
  buildPackage: (input) => ipcRenderer.invoke("package:build", input),
  savePackageFolder: (payload) => ipcRenderer.invoke("package:save-folder", payload),
  copyText: (text) => ipcRenderer.invoke("clipboard:copy", text),
  openFolder: (folder) => ipcRenderer.invoke("folder:open", folder),
  museUrl: () => ipcRenderer.invoke("app:muse-url"),
  autoAnalyze: (pageText) => ipcRenderer.invoke("auto:analyze", pageText),
  autoBuildPackage: (input) => ipcRenderer.invoke("auto:build-package", input),
  autoSavePackage: (payload) => ipcRenderer.invoke("auto:save-package", payload),
  appVersion: () => ipcRenderer.invoke("app:version"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdateEvent: (cb) => ipcRenderer.on("update:event", (_e, payload) => cb(payload)),
  // Account page ab main process ke WebContentsView me hai.
  viewEnsure: (id) => ipcRenderer.invoke("view:ensure", id),
  viewShow: (id) => ipcRenderer.invoke("view:show", id),
  viewBounds: (rect) => ipcRenderer.invoke("view:bounds", rect),
  viewRefreshBounds: () => ipcRenderer.invoke("view:refresh-bounds"),
  viewExec: (id, script) => ipcRenderer.invoke("view:exec", id, script),
  viewState: (id) => ipcRenderer.invoke("view:state", id),
  viewReload: (id) => ipcRenderer.invoke("view:reload", id),
  viewLoadUrl: (id, url) => ipcRenderer.invoke("view:load-url", id, url),
  viewSetZoom: (id, factor) => ipcRenderer.invoke("view:set-zoom", id, factor),
  viewRemove: (id) => ipcRenderer.invoke("view:remove", id),
  onViewEvent: (cb) => ipcRenderer.on("view:event", (_e, payload) => cb(payload)),
  onNeedBounds: (cb) => ipcRenderer.on("view:need-bounds", () => cb()),
});
