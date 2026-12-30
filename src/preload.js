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
});
