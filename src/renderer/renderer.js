// Renderer v2 — premium UI, auto handoff, activity log, in-app update.
// Node yahan nahi hai, sirf window.handoff bridge hai.
// Password/cookie kabhi nahi chhoota: sirf page ka dikhai dene wala text
// padhta hai (limit pehchanne ke liye) aur package text bharta hai.

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FILE_GROUPS = [
  ["referenceImages", "Reference images (character wali photo)"],
  ["voiceSamples", "Voice sample (audio)"],
  ["stoppedVideo", "Ruki hui video"],
  ["lastFrame", "Last frame (photo)"],
  ["otherFiles", "Aaur files"],
];

let accounts = [];
let activeId = null;
let museUrl = "https://muse.ai";
// 0.4.0: har account ka page main process ke WebContentsView me hai
// (webview guest aadha atka rehta tha). WebContentsView na chale to hi
// purana <webview> fallback banta hai, zoom 0.6 ke saath.
// pages: id -> { kind: "view" } ya { kind: "webview", el }
const pages = new Map();
const zoomById = (() => {
  try { return JSON.parse(localStorage.getItem("zoomById") || "{}"); } catch (_) { return {}; }
})();
function clampZoomLocal(f) {
  const n = Number(f);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(1.6, Math.max(0.4, Math.round(n * 100) / 100));
}
function stepZoomLocal(current, dir) {
  return clampZoomLocal(clampZoomLocal(current) + (dir < 0 ? -0.1 : 0.1));
}
function saveZoom(id, factor) {
  zoomById[id] = clampZoomLocal(factor);
  localStorage.setItem("zoomById", JSON.stringify(zoomById));
  renderZoomLabel();
}
function renderZoomLabel() {
  const el = $("zoom-label");
  if (el) el.textContent = Math.round(clampZoomLocal(zoomById[activeId] || 1) * 100) + "%";
}
const pickedFiles = {};
for (const [key] of FILE_GROUPS) pickedFiles[key] = [];
let lastManifest = null;
let lastSavedFolder = null;

// ---- Settings (app ke andar save, update ke baad bhi bane rahenge) ----
const settings = {
  autoHandoff: localStorage.getItem("autoHandoff") !== "off",
  autoSend: localStorage.getItem("autoSend") !== "off",
};
function saveSettings() {
  localStorage.setItem("autoHandoff", settings.autoHandoff ? "on" : "off");
  localStorage.setItem("autoSend", settings.autoSend ? "on" : "off");
  $("toggle-auto").setAttribute("aria-checked", String(settings.autoHandoff));
  $("toggle-send").setAttribute("aria-checked", String(settings.autoSend));
}
$("toggle-auto").onclick = () => {
  settings.autoHandoff = !settings.autoHandoff; saveSettings();
  log(settings.autoHandoff ? "Auto Handoff ON ho gaya." : "Auto Handoff OFF kar diya — limit aane par khud nahi jayega.", "work");
};
$("toggle-send").onclick = () => {
  settings.autoSend = !settings.autoSend; saveSettings();
  log(settings.autoSend ? "Auto-send ON — package bhar kar Send bhi khud dabega." : "Auto-send OFF — text bhar kar ruk jayega, Send tum dabana.", "work");
};

// ---- Activity log ----
let activity = [];
try { activity = JSON.parse(localStorage.getItem("activity") || "[]"); } catch (_) { activity = []; }
function log(msg, kind = "") {
  activity.unshift({ at: new Date().toISOString(), msg, kind });
  activity = activity.slice(0, 100);
  localStorage.setItem("activity", JSON.stringify(activity));
  renderLog();
}
function renderLog() {
  const wrap = $("activity-log");
  wrap.innerHTML = "";
  if (!activity.length) {
    const d = document.createElement("div");
    d.className = "log-empty";
    d.textContent = "Abhi kuch nahi hua. Limit aate hi yahan sab dikhega — package bana, dusre account gaya, send hua.";
    wrap.appendChild(d);
    return;
  }
  for (const item of activity) {
    const d = document.createElement("div");
    d.className = "log-item " + (item.kind || "");
    const t = document.createElement("time");
    t.textContent = new Date(item.at).toLocaleString("hi-IN", { hour12: true });
    d.append(t, document.createTextNode(item.msg));
    wrap.appendChild(d);
  }
}
function updateFolderButton() {
  $("open-package-folder").disabled = !lastSavedFolder;
}
$("open-package-folder").onclick = async () => {
  if (lastSavedFolder) await window.handoff.openFolder(lastSavedFolder);
  else notice("Abhi koi package folder nahi bana bhai.");
};
function notice(msg) {
  const el = $("notice");
  el.textContent = msg;
  el.style.display = "block";
}

// ---- Accounts ----
function newId() {
  return "acc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}
async function persistAccounts() {
  accounts = await window.handoff.saveAccounts(accounts);
}

// Har account ki sthiti: ok / limit / unknown + page se mila usage text.
const statusById = {};
const handledLimit = {}; // accountId -> signature (ek hi limit par baar-baar nahi)
const scanHealth = {}; // accountId -> {fails, since, logged} — CHECK par atke nahi
const lastHandoffAttempt = {}; // fail ho to 2 minute baad phir try


// ---- Page poora khule: bounds main process ko, viewport naap kar check ----
// WebContentsView ke bounds stage ke rect se bante hain. Window resize /
// maximize par main process "need-bounds" bhejta hai aur ResizeObserver bhi
// hai, isliye bounds hamesha taaze rehte hain. Phir bhi guest aadha dikhe to
// bounds refresh + resize trigger, aur aakhiri ilaaj zoom 0.6 (page chhota
// hokar poora dikhta hai) — user +/− se khud bhi theek kar sakta hai.
const VIEWPORT_SCRIPT = `(() => ({
  innerWidth: window.innerWidth, innerHeight: window.innerHeight,
  dpr: window.devicePixelRatio || 1,
}))()`;
const RESIZE_TRIGGER_SCRIPT = `(() => {
  window.dispatchEvent(new Event('resize'));
  if (window.visualViewport) window.visualViewport.dispatchEvent(new Event('resize'));
  return { ok: true, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
})()`;
const viewportFixAt = {}; // accountId -> aakhiri fix ka time (log spam rokne ke liye)

function stageSize() {
  const r = $("stage").getBoundingClientRect();
  return { width: Math.round(r.width), height: Math.round(r.height) };
}
function stageRect() {
  const r = $("stage").getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top),
    width: Math.round(r.width), height: Math.round(r.height) };
}
let boundsTimer = null;
function sendBounds() {
  const rect = stageRect();
  if (rect.width < 50 || rect.height < 50) return Promise.resolve(null);
  return window.handoff.viewBounds(rect).catch(() => null);
}
function sendBoundsSoon() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(sendBounds, 60);
}
function viewportBad(vp, stage) {
  return !!vp && (vp.innerHeight < stage.height * 0.6 || vp.innerWidth < stage.width * 0.6);
}
async function applyZoom(account, factor, why) {
  const zoom = clampZoomLocal(factor);
  saveZoom(account.id, zoom);
  const page = pages.get(account.id);
  try {
    if (page?.kind === "webview" && page.el.setZoomFactor) page.el.setZoomFactor(zoom);
    else await window.handoff.viewSetZoom(account.id, zoom);
  } catch (_) {}
  if (why) log(`"${account.name}" ka page size ${Math.round(zoom * 100)}% kar diya — ${why}`, "work");
  return zoom;
}
async function checkGuestViewport(account, force = false) {
  const stage = stageSize();
  if (stage.width < 50 || stage.height < 50) return null;
  let vp = null;
  try { vp = await exec(account.id, VIEWPORT_SCRIPT, 4000); } catch (_) { return null; }
  const bad = viewportBad(vp, stage);
  if (!bad && !force) return vp;
  const now = Date.now();
  if (!force && now - (viewportFixAt[account.id] || 0) < 30000) return vp;
  viewportFixAt[account.id] = now;
  await sendBounds();
  try { await window.handoff.viewRefreshBounds(); } catch (_) {}
  const page = pages.get(account.id);
  if (page?.kind === "webview") forceWebviewSize(page.el);
  try { await exec(account.id, RESIZE_TRIGGER_SCRIPT, 4000); } catch (_) {}
  await sleep(500);
  let after = null;
  try { after = await exec(account.id, VIEWPORT_SCRIPT, 4000); } catch (_) {}
  if (bad && after && viewportBad(after, stage) && clampZoomLocal(zoomById[account.id] || 1) > 0.6) {
    // Bounds se bhi poora na ho to page chhota karke poora dikhao.
    await applyZoom(account, 0.6, "page aadha dikh raha tha, chhota karke poora kar diya. +/− button se badal sakte ho.");
    await sleep(400);
    try { after = await exec(account.id, VIEWPORT_SCRIPT, 4000); } catch (_) {}
  }
  if (bad) {
    const fixed = after && !viewportBad(after, stage);
    log(`"${account.name}" ka page aadha khula tha (${vp.innerWidth}x${vp.innerHeight}, jagah ${stage.width}x${stage.height}) — poora karne ki koshish ki` +
      (after ? `, ab ${after.innerWidth}x${after.innerHeight} hai.` : ".") +
      (fixed ? "" : " Ab bhi chhota hai to Page check karo dabaa kar screenshot bhejo, ya − button se page chhota karo."),
      fixed ? "good" : "bad");
  }
  return after || vp;
}
let resizeTimer = null;
function onStageResize() {
  sendBoundsSoon();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const acc = accounts.find((a) => a.id === activeId);
    if (acc) checkGuestViewport(acc);
  }, 200);
}
window.addEventListener("resize", onStageResize);
if (window.ResizeObserver) new ResizeObserver(onStageResize).observe($("stage"));
if (window.handoff.onNeedBounds) window.handoff.onNeedBounds(sendBoundsSoon);

// Fallback webview ka size (sirf tab jab WebContentsView na chale).
function forceWebviewSize(el) {
  const { width, height } = stageSize();
  if (!el || width < 50 || height < 50) return null;
  for (const node of [$("webviews"), el]) {
    node.style.width = width + "px";
    node.style.height = height + "px";
  }
  el.style.height = (height - 1) + "px";
  void el.offsetHeight;
  requestAnimationFrame(() => { el.style.height = height + "px"; });
  return { width, height };
}

async function ensurePage(account) {
  let page = pages.get(account.id);
  if (page) return page;
  await sendBounds();
  let res = null;
  try { res = await window.handoff.viewEnsure(account.id); } catch (e) { res = { ok: false, reason: e.message }; }
  if (res?.ok) {
    page = { kind: "view" };
    pages.set(account.id, page);
    const zoom = clampZoomLocal(zoomById[account.id] || 1);
    if (zoom !== 1) { try { await window.handoff.viewSetZoom(account.id, zoom); } catch (_) {} }
  } else {
    // Fallback: purana webview, page chhota (0.6) taaki poora dikhe.
    log(`Naya page tareeka nahi chala (${res?.reason || "wajah nahi mili"}) — purane tareeke par gaya, page 60% size par poora dikhega.`, "bad");
    const el = document.createElement("webview");
    el.setAttribute("partition", `persist:account-${account.id}`);
    el.setAttribute("src", museUrl);
    el.setAttribute("allowpopups", "");
    el.setAttribute("webpreferences", "backgroundThrottling=no");
    el.addEventListener("dom-ready", () => {
      forceWebviewSize(el);
      try { el.setZoomFactor(clampZoomLocal(zoomById[account.id] || 0.6)); } catch (_) {}
      checkGuestViewport(account);
    });
    el.addEventListener("did-finish-load", () => {
      forceWebviewSize(el);
      checkGuestViewport(account);
      setTimeout(scanAllAccounts, 800);
    });
    el.addEventListener("did-fail-load", (e) => {
      if (e.errorCode && e.errorCode !== -3) {
        log(`"${account.name}" ka page load nahi hua (${e.errorDescription || e.errorCode}). Page dobara load dabao.`, "bad");
      }
    });
    $("webviews").appendChild(el);
    page = { kind: "webview", el };
    pages.set(account.id, page);
    if (!zoomById[account.id]) saveZoom(account.id, 0.6);
    forceWebviewSize(el);
  }
  if (!statusById[account.id]) statusById[account.id] = { state: "unknown", usage: [] };
  return page;
}

// Main process se page events (load hua / fail hua).
if (window.handoff.onViewEvent) {
  window.handoff.onViewEvent((ev) => {
    const acc = accounts.find((a) => a.id === ev.id);
    if (!acc) return;
    if (ev.type === "dom-ready") checkGuestViewport(acc);
    if (ev.type === "did-finish-load") {
      checkGuestViewport(acc);
      setTimeout(scanAllAccounts, 800);
    }
    if (ev.type === "did-fail-load" && ev.errorCode && ev.errorCode !== -3) {
      log(`"${acc.name}" ka page load nahi hua (${ev.errorDescription || ev.errorCode}). Page dobara load dabao.`, "bad");
    }
  });
}

function renderAccounts() {
  const list = $("account-list");
  list.innerHTML = "";
  for (const acc of accounts) {
    const st = statusById[acc.id] || { state: "unknown", usage: [] };
    const card = document.createElement("button");
    card.className = "account-card" + (acc.id === activeId ? " active" : "");
    const top = document.createElement("div");
    top.className = "account-top";
    const name = document.createElement("span");
    name.className = "account-name";
    const dot = document.createElement("span");
    dot.className = "dot " + st.state;
    name.append(dot, document.createTextNode(acc.name));
    const badge = document.createElement("span");
    badge.className = "badge " + st.state;
    badge.textContent = st.state === "limit" ? "LIMIT" : st.state === "ok" ? "OK" : "CHECK…";
    top.append(name, badge);
    card.appendChild(top);
    const usage = document.createElement("div");
    usage.className = "account-usage";
    // Card par chat ka text kabhi nahi — sirf saaf sthiti.
    usage.textContent = st.state === "limit"
      ? "Limit aa gaya hai" + (st.usage?.length ? " · " + st.usage.join(" · ") : "")
      : st.usage && st.usage.length
        ? st.usage.join(" · ")
        : st.state === "ok" ? "Limit nahi dikha — kaam chal sakta hai"
        : (st.note || "Page load ho raha hai…");
    card.appendChild(usage);
    card.onclick = () => switchTo(acc.id);
    list.appendChild(card);

    if (acc.id === activeId) {
      const tools = document.createElement("div");
      tools.className = "account-tools";
      const rename = document.createElement("button");
      rename.textContent = "Naam badlo";
      rename.onclick = async () => {
        const n = prompt("Naya naam likho", acc.name);
        if (n && n.trim()) { acc.name = n.trim(); await persistAccounts(); renderAccounts(); }
      };
      const remove = document.createElement("button");
      remove.textContent = "Hatao";
      remove.onclick = async () => {
        if (!confirm(`"${acc.name}" hata du? Is account ka login session bhi saaf ho jayega.`)) return;
        const page = pages.get(acc.id);
        if (page?.kind === "webview") page.el.remove();
        pages.delete(acc.id);
        try { await window.handoff.viewRemove(acc.id); } catch (_) {}
        accounts = accounts.filter((a) => a.id !== acc.id);
        delete statusById[acc.id];
        if (activeId === acc.id) activeId = accounts[0]?.id || null;
        await persistAccounts();
        await window.handoff.clearAccountSession(acc.id);
        renderAccounts();
        if (activeId) switchTo(activeId);
      };
      tools.append(rename, remove);
      list.appendChild(tools);
    }
  }

  const target = $("target-account");
  const prev = target.value;
  target.innerHTML = "";
  for (const acc of accounts) {
    const opt = document.createElement("option");
    opt.value = acc.id;
    opt.textContent = acc.name;
    target.appendChild(opt);
  }
  const other = accounts.find((a) => a.id !== activeId);
  target.value = accounts.some((a) => a.id === prev) && prev !== activeId
    ? prev : (other ? other.id : (accounts[0]?.id || ""));

  $("empty-state").style.display = accounts.length ? "none" : "block";
}

async function switchTo(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  activeId = id;
  renderAccounts();
  renderZoomLabel();
  await sendBounds();
  await ensurePage(acc);
  try { await window.handoff.viewShow(id); } catch (_) {}
  for (const [pid, page] of pages) {
    if (page.kind === "webview") page.el.classList.toggle("active", pid === id);
  }
  requestAnimationFrame(async () => {
    await sendBounds();
    const page = pages.get(id);
    if (page?.kind === "webview") forceWebviewSize(page.el);
    checkGuestViewport(acc);
  });
}

$("add-account").onclick = async () => {
  const input = $("new-account-name");
  const name = input.value.trim() || `Muse ${accounts.length + 1}`;
  const acc = { id: newId(), name };
  accounts.push(acc);
  input.value = "";
  await persistAccounts();
  switchTo(acc.id);
  log(`"${name}" jud gaya. Beech wali screen me login kar lo — ek baar login, phir bana rahega.`, "good");
};
$("reload").onclick = async () => {
  const page = pages.get(activeId);
  if (page?.kind === "webview") page.el.reload();
  else { try { await window.handoff.viewReload(activeId); } catch (_) {} }
};
$("home").onclick = async () => {
  const page = pages.get(activeId);
  if (page?.kind === "webview") page.el.loadURL(museUrl);
  else { try { await window.handoff.viewLoadUrl(activeId, museUrl); } catch (_) {} }
};
// Page size user ke haath me: − chhota, + bada, beech wala 100% par wapas.
async function zoomActive(factor, why) {
  const acc = accounts.find((a) => a.id === activeId);
  if (!acc) { notice("Pehle account jodo bhai."); return; }
  await ensurePage(acc);
  await applyZoom(acc, factor, why);
  setTimeout(() => checkGuestViewport(acc, true), 400);
}
$("zoom-out").onclick = () => zoomActive(stepZoomLocal(zoomById[activeId] || 1, -1), "tumne chhota kiya.");
$("zoom-in").onclick = () => zoomActive(stepZoomLocal(zoomById[activeId] || 1, 1), "tumne bada kiya.");
$("zoom-label").onclick = () => zoomActive(1, "100% par wapas kar diya.");

// ---- Page ke andar chalne wale script (generic, TODO-TEST-ON-WINDOWS) ----
// Muse ki website ka structure badle to ye hisse fix karne pad sakte hain.
// Har step fail ho to log me saaf wajah aati hai aur clipboard backup rehta hai.

const SCAN_SCRIPT = `(() => ({
  url: location.href,
  text: (document.body ? document.body.innerText : '').slice(-24000),
  viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight },
}))()`;

const EXTRACT_SCRIPT = `(async () => {
  const clean = (s) => (s || '').replace(/\\n{3,}/g, '\\n\\n').trim();
  const selectors = [
    '[data-message-author-role]', '[data-role]', 'article',
    '[class*="message" i]', '[class*="Message"]', '[class*="bubble" i]'
  ];
  let els = [];
  for (const sel of selectors) {
    try { els.push(...document.querySelectorAll(sel)); } catch (e) {}
  }
  els = [...new Set(els)].filter((el) => {
    const r = el.getBoundingClientRect();
    const t = clean(el.innerText);
    return r.width > 60 && t.length >= 2 && t.length < 8000;
  });
  els.sort((a, b) => (a.compareDocumentPosition(b) & 4) ? -1 : 1);
  els = els.filter((el) => !els.some((o) => o !== el && el.contains(o) &&
    clean(o.innerText).length > clean(el.innerText).length * 0.6));
  let messages = els.map((el) => {
    const hint = ((el.getAttribute('data-message-author-role') || '') + ' ' +
      (el.getAttribute('data-role') || '') + ' ' + (el.className || '')).toLowerCase();
    const role = /user|human|self|me\\b/.test(hint) ? 'user'
      : /assistant|model|ai\\b|bot/.test(hint) ? 'assistant' : 'chat';
    return { role, text: clean(el.innerText) };
  });
  const seen = new Set();
  messages = messages.filter((m) => {
    if (seen.has(m.text)) return false;
    seen.add(m.text); return true;
  }).slice(-80);
  if (messages.length < 2) {
    const blocks = [...document.querySelectorAll('main p, main li, main pre, [role="main"] p')]
      .map((el) => clean(el.innerText)).filter((t) => t.length >= 2);
    messages = [...new Set(blocks)].slice(-80).map((t) => ({ role: 'chat', text: t }));
  }

  // ---- Media: photo / video / audio page ke andar hi fetch karke base64 ----
  // blob: aur data: URL bhi fetch se chalte hain. Avatar/logo/icon bahar.
  const files = [];
  const mediaNotes = [];
  let totalChars = 0;
  const TOTAL_CAP = 36 * 1024 * 1024;
  const extOf = (mime, fallback) => {
    const map = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
      'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm',
      'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/wav': '.wav',
      'audio/ogg': '.ogg', 'audio/webm': '.webm' };
    return map[mime] || fallback;
  };
  const blobToBase64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('file padh nahi paya'));
    reader.readAsDataURL(blob);
  });
  const addFile = async (blob, baseName, kind, fallbackExt) => {
    if (!blob || !blob.size) return false;
    const base64 = await blobToBase64(blob);
    if (totalChars + base64.length > TOTAL_CAP) {
      mediaNotes.push(baseName + ' bahut badi thi, chhod di');
      return false;
    }
    totalChars += base64.length;
    files.push({ name: baseName + extOf(blob.type, fallbackExt), kind,
      mime: blob.type || 'application/octet-stream', base64 });
    return true;
  };
  const fetchBlob = async (url, maxBytes) => {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    if (blob.size > maxBytes) throw new Error('file bahut badi (' +
      Math.round(blob.size / 1048576) + ' MB)');
    return blob;
  };
  const inChrome = (el) => !!el.closest('nav, aside, header, footer');
  // Sirf last video wale hisse ka media — purani photo/video na jaye.
  let boundaryEl = null;
  for (let i = els.length - 1; i >= 0; i--) {
    const t = clean(els[i].innerText);
    if (/weekly video|generation limit|usage limit|rate limit/i.test(t)) continue;
    const hint = ((els[i].getAttribute('data-message-author-role') || '') + ' ' +
      (els[i].getAttribute('data-role') || '') + ' ' + (els[i].className || '')).toLowerCase();
    if (/assistant|model|bot/.test(hint) && !/user|human/.test(hint)) continue;
    if (t.length > 300) continue;
    if (/\\b(video|reel|clip|short)\\b[^\\n]{0,60}\\b(bna|bana|banao|banwa|create|make|kar de|chahiye)\\b/i.test(t) ||
        /\\b(bna|bana|banao|banwa|create|make)\\b[^\\n]{0,40}\\b(video|reel|clip|short)\\b/i.test(t)) {
      boundaryEl = els[i]; break;
    }
  }
  const afterBoundary = (el) => !boundaryEl || boundaryEl === el ||
    boundaryEl.contains(el) || !!(boundaryEl.compareDocumentPosition(el) & 4);

  // Photo ke saare pate: currentSrc, src, srcset (sabse badi), data-src.
  const bestSrc = (im) => {
    const set = im.getAttribute('srcset') || im.getAttribute('data-srcset') || '';
    let best = '', bestW = 0;
    for (const part of set.split(',')) {
      const bits = part.trim().split(/\\s+/);
      const w = parseInt((bits[1] || '').replace(/[^0-9]/g, ''), 10) || 0;
      if (bits[0] && w >= bestW) { best = bits[0]; bestW = w; }
    }
    return best || im.currentSrc || im.src ||
      im.getAttribute('data-src') || im.getAttribute('data-original') || '';
  };
  const isAvatar = (im, src) => {
    if (/avatar|logo|icon|emoji|profile[-_ ]?pic/i.test(src + ' ' + (im.alt || '') + ' ' + (im.className || ''))) return true;
    const r = im.getBoundingClientRect();
    // Chhoti chaukor photo aksar avatar hoti hai; badi/chaudi photo reference hai.
    return r.width > 0 && r.width <= 64 && Math.abs(r.width - r.height) < 8 &&
      (im.naturalWidth || 0) <= 160;
  };
  const imgEls = [...document.querySelectorAll('main img, [role="main"] img, img')]
    .filter((im) => {
      if (inChrome(im) || !afterBoundary(im)) return false;
      const src = bestSrc(im);
      if (!src || isAvatar(im, src)) return false;
      const r = im.getBoundingClientRect();
      // Chhoti reference photo bhi gino (thumbnail ho sakti hai).
      return (im.naturalWidth >= 48 || r.width >= 40) && (r.height >= 30 || im.naturalHeight >= 48);
    });
  const imgSeen = new Set();
  const images = [];
  for (const im of imgEls) {
    const src = bestSrc(im);
    if (imgSeen.has(src)) continue;
    imgSeen.add(src);
    if (/^https?:\\/\\//.test(src)) images.push({ url: src, alt: im.alt || '' });
    if (files.filter((f) => f.kind === 'image').length >= 6) continue;
    try {
      const blob = await fetchBlob(src, 8 * 1024 * 1024);
      if (/^image\\//.test(blob.type)) {
        await addFile(blob, 'reference-' + (files.filter((f) => f.kind === 'image').length + 1),
          'image', '.jpg');
      } else {
        mediaNotes.push('Photo mili par image nahi nikli (' + (blob.type || 'type nahi') + ')');
      }
    } catch (e) {
      mediaNotes.push('Ek photo nahi uth payi: ' + e.message);
    }
  }
  // Background-image wali photo (div par lagi ho to).
  if (!files.some((f) => f.kind === 'image')) {
    const bgEls = [...document.querySelectorAll('main div, [role="main"] div')].slice(0, 400);
    for (const el of bgEls) {
      if (inChrome(el) || !afterBoundary(el)) continue;
      const bg = (el.style && el.style.backgroundImage) || '';
      const m = bg.match(/url\(["']?([^"')]+)["']?\)/);
      if (!m || /avatar|logo|icon/i.test(m[1]) || imgSeen.has(m[1])) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 60) continue;
      imgSeen.add(m[1]);
      try {
        const blob = await fetchBlob(m[1], 8 * 1024 * 1024);
        if (/^image\\//.test(blob.type) &&
            await addFile(blob, 'reference-' + (files.filter((f) => f.kind === 'image').length + 1), 'image', '.jpg')) break;
      } catch (e) { mediaNotes.push('Background photo nahi uthi: ' + e.message); }
    }
  }

  // Video: last frame (canvas) + ho sake to video file bhi.
  const videoEls = [...document.querySelectorAll('main video, [role="main"] video, video')]
    .filter((v) => !inChrome(v) && afterBoundary(v)).slice(0, 2);
  for (let i = 0; i < videoEls.length; i++) {
    const v = videoEls[i];
    try {
      if (v.readyState < 1) {
        await Promise.race([
          new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true })),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
      }
      if (v.duration && isFinite(v.duration)) {
        const wasPaused = v.paused;
        v.pause();
        await Promise.race([
          new Promise((r) => {
            v.addEventListener('seeked', r, { once: true });
            v.currentTime = Math.max(0, v.duration - 0.15);
          }),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
        const canvas = document.createElement('canvas');
        canvas.width = v.videoWidth || 720;
        canvas.height = v.videoHeight || 1280;
        canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
        if (blob) await addFile(blob, 'last-frame-' + (i + 1), 'lastFrame', '.jpg');
        if (!wasPaused) { try { v.play(); } catch (e) {} }
      }
    } catch (e) {
      mediaNotes.push('Video ka last frame nahi bana: ' + e.message);
    }
    const vsrc = v.currentSrc || v.src || (v.querySelector('source') || {}).src || '';
    if (vsrc) {
      try {
        const blob = await fetchBlob(vsrc, 20 * 1024 * 1024);
        await addFile(blob, 'ruki-video-' + (i + 1), 'video', '.mp4');
      } catch (e) {
        mediaNotes.push('Video file nahi uth payi: ' + e.message);
      }
    } else if (v.poster) {
      try {
        const blob = await fetchBlob(v.poster, 8 * 1024 * 1024);
        await addFile(blob, 'last-frame-' + (i + 1), 'lastFrame', '.jpg');
      } catch (e) {}
    }
  }

  // Audio: voice sample.
  const audioEls = [...document.querySelectorAll('main audio, [role="main"] audio, audio')]
    .filter((a) => !inChrome(a) && afterBoundary(a)).slice(0, 2);
  for (let i = 0; i < audioEls.length; i++) {
    const a = audioEls[i];
    const asrc = a.currentSrc || a.src || (a.querySelector('source') || {}).src || '';
    if (!asrc) continue;
    try {
      const blob = await fetchBlob(asrc, 10 * 1024 * 1024);
      await addFile(blob, 'voice-sample-' + (i + 1), 'audio', '.mp3');
    } catch (e) {
      mediaNotes.push('Voice sample nahi utha: ' + e.message);
    }
  }

  return { url: location.href, messages, images: images.slice(0, 12), files, mediaNotes };
})()`;


const NEW_CHAT_SCRIPT = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const label = (el) => ((el.innerText || '') + ' ' +
    (el.getAttribute('aria-label') || '') + ' ' + (el.title || '')).trim();
  const visibleBtns = () => [...document.querySelectorAll('button, a, [role="button"]')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const findNew = () => {
    const els = visibleBtns();
    return els.find((el) => /^\\s*(new chat|nayi chat|new conversation|new message)\\s*$/i.test((el.innerText || '').trim()) ||
        /^\\s*(new chat|nayi chat|new conversation)\\s*$/i.test(el.getAttribute('aria-label') || '')) ||
      els.find((el) => /new chat|nayi chat|new conversation|start (a )?new/i.test(label(el)));
  };
  let match = findNew();
  if (match) { match.click(); return { ok: true, method: 'new-chat button' }; }
  // Screenshot me upar "Chats" button hai — use khol kar phir dhundho.
  const chatsBtn = visibleBtns().find((el) => /^\\s*chats?\\s*$/i.test((el.innerText || '').trim()) ||
    /^\\s*chats?\\s*$/i.test(el.getAttribute('aria-label') || ''));
  if (chatsBtn) {
    chatsBtn.click();
    await wait(900);
    match = findNew();
    if (match) { match.click(); return { ok: true, method: 'Chats khol kar new-chat' }; }
    // Chats panel ke upar wala + aksar nayi chat hota hai.
    const plus = visibleBtns().find((el) => {
      const t = (el.innerText || '').trim();
      const r = el.getBoundingClientRect();
      return (t === '+' || /^\\+$/.test(t) || /\\bnew\\b/i.test(el.getAttribute('aria-label') || '')) &&
        r.top < 220 && r.width <= 90;
    });
    if (plus) { plus.click(); return { ok: true, method: 'Chats panel ka + button' }; }
  }
  return { ok: false, method: null };
})()`;

// Page check: sirf ginti aur button label — chat ka text log me NAHI jata.
const PAGE_CHECK_SCRIPT = `(() => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const msgSels = ['[data-message-author-role]', '[data-role]', 'article',
    '[class*="message" i]', '[class*="bubble" i]'];
  const msgCounts = {};
  for (const sel of msgSels) {
    try { msgCounts[sel] = document.querySelectorAll(sel).length; } catch (e) { msgCounts[sel] = -1; }
  }
  const srcKind = (u) => !u ? 'khaali' : u.startsWith('blob:') ? 'blob' :
    u.startsWith('data:') ? 'data' : /^https?:/.test(u) ? 'https' : 'aur';
  const media = (sel) => [...document.querySelectorAll(sel)].slice(0, 20).map((el) => {
    const r = el.getBoundingClientRect();
    const src = el.currentSrc || el.src || el.getAttribute('data-src') ||
      (el.querySelector && el.querySelector('source') ? el.querySelector('source').src : '') || '';
    return {
      dikh: Math.round(r.width) + 'x' + Math.round(r.height),
      asli: (el.naturalWidth || el.videoWidth || 0) + 'x' + (el.naturalHeight || el.videoHeight || 0),
      src: srcKind(src),
      srcset: !!(el.getAttribute && el.getAttribute('srcset')),
      alt: clean(el.alt || '').slice(0, 30),
    };
  });
  const buttons = [];
  const seenBtn = new Set();
  for (const el of document.querySelectorAll('button, a, [role="button"]')) {
    if (!vis(el)) continue;
    const lab = clean(el.getAttribute('aria-label') || el.title || el.innerText || '').slice(0, 40);
    if (!lab || lab.length > 40 || seenBtn.has(lab)) continue;
    seenBtn.add(lab);
    buttons.push(lab);
    if (buttons.length >= 50) break;
  }
  const composers = [...document.querySelectorAll('textarea, [contenteditable="true"], div[role="textbox"]')]
    .filter(vis).map((el) => ({
      tag: el.tagName.toLowerCase(),
      placeholder: clean(el.placeholder || el.getAttribute('aria-label') || '').slice(0, 40),
      size: Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height),
    }));
  const fileInputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => i.accept || '(accept khaali)');
  return {
    viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      dpr: window.devicePixelRatio || 1 },
    url: location.origin + location.pathname,
    title: document.title.slice(0, 60),
    msgCounts,
    images: media('img'), videos: media('video'), audios: media('audio'),
    buttons, composers, fileInputs,
    bodyTextLen: document.body ? document.body.innerText.length : 0,
  };
})()`;

function composerFinder() {
  return `
    const candidates = [...document.querySelectorAll(
      'textarea, [contenteditable="true"], div[role="textbox"]')];
    const visible = candidates.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 20 && !el.disabled && !el.readOnly;
    });
    visible.sort((a, b) => {
      const score = (el) => (/message/i.test(el.placeholder || el.getAttribute('aria-label') || '') ? 1e9 : 0) +
        el.getBoundingClientRect().width * el.getBoundingClientRect().height;
      return score(b) - score(a);
    });
    const composer = visible[0] || null;
  `;
}

function pasteScript(text) {
  return `(() => {
    const text = ${JSON.stringify(text)};
    ${composerFinder()}
    if (!composer) return { ok: false, reason: 'chat box nahi mila' };
    composer.focus();
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(composer), 'value')?.set;
      if (setter) setter.call(composer, text); else composer.value = text;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: composer.value === text, method: 'textarea' };
    }
    let done = false;
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(composer);
      sel.removeAllRanges(); sel.addRange(range);
      done = document.execCommand('insertText', false, text);
    } catch (e) {}
    if (!done) {
      composer.textContent = text;
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    }
    return { ok: (composer.innerText || composer.textContent || '').includes(text.slice(0, 40)),
             method: 'contenteditable' };
  })()`;
}

// Files ko dusre account ke composer me attach karo: pehle file input,
// phir drop event, phir paste event — jo chale. Attach hua ya nahi,
// file naam / preview dekh kar verify karo.
function attachScript(files) {
  return `(async () => {
    const filesData = ${JSON.stringify(files)};
    ${composerFinder()}
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const toFile = (f) => {
      const bin = atob(f.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new File([bytes], f.name, { type: f.mime || 'application/octet-stream' });
    };
    let fileObjs;
    try { fileObjs = filesData.map(toFile); }
    catch (e) { return { ok: false, reason: 'file taiyaar nahi hui: ' + e.message }; }
    const names = fileObjs.map((f) => f.name);
    const previewCount = () => document.querySelectorAll(
      '[class*="attach" i], [class*="upload" i], [class*="preview" i] img, [class*="thumbnail" i]'
    ).length;
    const before = previewCount();
    const attached = () => {
      const text = document.body ? document.body.innerText : '';
      return names.some((n) => text.includes(n) || text.includes(n.replace(/\\.[^.]+$/, ''))) ||
        previewCount() > before;
    };
    const errors = [];

    // Tareeka 1: file input (chhupa hua bhi chalega)
    try {
      const inputs = [...document.querySelectorAll('input[type="file"]')];
      const input = inputs.find((i) => /image|video|audio|\\*/.test(i.accept || '*')) || inputs[0];
      if (input) {
        const dt = new DataTransfer();
        for (const f of fileObjs) dt.items.add(f);
        input.files = dt.files;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await wait(1500);
        if (attached()) return { ok: true, method: 'file-input', names };
        errors.push('file input se attach dikha nahi');
      } else {
        errors.push('file input nahi mila');
      }
    } catch (e) { errors.push('file input fail: ' + e.message); }

    // Tareeka 2: composer par drop
    if (composer) {
      try {
        const dt = new DataTransfer();
        for (const f of fileObjs) dt.items.add(f);
        for (const type of ['dragenter', 'dragover', 'drop']) {
          const ev = new DragEvent(type, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'dataTransfer', { value: dt });
          composer.dispatchEvent(ev);
        }
        await wait(1500);
        if (attached()) return { ok: true, method: 'drop', names };
        errors.push('drop se attach dikha nahi');
      } catch (e) { errors.push('drop fail: ' + e.message); }

      // Tareeka 3: composer me paste
      try {
        composer.focus();
        const dt = new DataTransfer();
        for (const f of fileObjs) dt.items.add(f);
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        composer.dispatchEvent(ev);
        await wait(1500);
        if (attached()) return { ok: true, method: 'paste', names };
        errors.push('paste se attach dikha nahi');
      } catch (e) { errors.push('paste fail: ' + e.message); }
    } else {
      errors.push('chat box nahi mila');
    }
    return { ok: false, reason: errors.join('; '), names };
  })()`;
}

const SEND_SCRIPT = `(() => {
  ${composerFinder()}
  if (!composer) return { ok: false, reason: 'chat box nahi mila' };
  const label = (el) => ((el.getAttribute('aria-label') || '') + ' ' +
    (el.title || '') + ' ' + (el.innerText || '')).toLowerCase();
  const buttons = [...document.querySelectorAll('button, [role="button"]')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.disabled &&
        el.getAttribute('aria-disabled') !== 'true';
    });
  let btn = buttons.find((el) => /\\bsend\\b|bhejo|submit/.test(label(el)));
  if (!btn) {
    // Chat box ke aas-paas ka aakhiri button aksar Send hota hai.
    const cr = composer.getBoundingClientRect();
    const near = buttons.filter((el) => {
      if (/mic|voice|attach|upload|plus|photo|camera/.test(label(el))) return false;
      const r = el.getBoundingClientRect();
      return Math.abs(r.bottom - cr.bottom) < 90 && r.left > cr.left;
    }).sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
    btn = near[0] || null;
  }
  if (!btn) return { ok: false, reason: 'Send button nahi mila' };
  btn.click();
  return { ok: true };
})()`;

const COMPOSER_LEN_SCRIPT = `(() => {
  ${composerFinder()}
  if (!composer) return -1;
  return (composer.value || composer.innerText || composer.textContent || '').trim().length;
})()`;

// Page ke andar script chalao — WebContentsView ho to main process se,
// fallback webview ho to seedha element se. Dono ka jawab ek jaisa.
async function exec(accountId, script, timeoutMs = 6000) {
  const page = pages.get(accountId);
  const run = page?.kind === "webview"
    ? page.el.executeJavaScript(script)
    : window.handoff.viewExec(accountId, script);
  return Promise.race([
    run,
    sleep(timeoutMs).then(() => { throw new Error("page ne jawab nahi diya"); }),
  ]);
}
async function waitPageReady(accountId, timeoutMs = 20000) {
  const page = pages.get(accountId);
  if (page?.kind === "webview") {
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
      try { if (!page.el.isLoading || !page.el.isLoading()) return finish(true); }
      catch (_) { return finish(true); }
      page.el.addEventListener("did-finish-load", () => finish(true), { once: true });
      setTimeout(() => finish(false), timeoutMs);
    });
  }
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const st = await window.handoff.viewState(accountId);
      if (!st?.ok) return false;
      if (!st.loading) return true;
    } catch (_) { return false; }
    await sleep(400);
  }
  return false;
}

// ---- Auto handoff flow ----
let autoBusy = false;

function chooseTargetId(sourceId) {
  const free = accounts.filter((a) => a.id !== sourceId && statusById[a.id]?.state !== "limit");
  const t = free.find((a) => statusById[a.id]?.state === "ok") || free[0];
  return t ? t.id : null;
}

async function runAutoHandoff(sourceId, reason, limitKind) {
  if (autoBusy) { log("Ek handoff pehle se chal raha hai, ye wala roka.", "bad"); return false; }
  const source = accounts.find((a) => a.id === sourceId);
  if (!source) return false;
  const targetId = chooseTargetId(sourceId);
  if (!targetId) {
    log(`"${source.name}" par limit hai, par dusra khali account nahi mila (sab limit par hain ya ek hi account hai). Account jodo ya limit reset ka wait karo.`, "bad");
    return false;
  }
  const target = accounts.find((a) => a.id === targetId);
  autoBusy = true;
  try {
    log(`${reason} "${source.name}" ki chat padh raha hu…`, "work");
    await ensurePage(source);
    let extracted = null;
    try { extracted = await exec(source.id, EXTRACT_SCRIPT, 45000); } catch (e) {
      log(`Chat padhne me dikkat: ${e.message}. Page text se package bana raha hu.`, "bad");
    }
    let messages = extracted?.messages || [];
    if (messages.length < 2) {
      try {
        const scan = await exec(source.id, SCAN_SCRIPT);
        const tail = String(scan?.text || "").slice(-9000);
        if (tail.trim()) messages = [{ role: "chat", text: tail }];
      } catch (_) {}
    }
    const images = extracted?.images || [];
    const mediaFiles = Array.isArray(extracted?.files) ? extracted.files : [];
    for (const note of extracted?.mediaNotes || []) log(note, "bad");
    const countKind = (k) => mediaFiles.filter((f) => f.kind === k).length;
    log(`Chat se mila: ${countKind("image")} photo, ${countKind("video")} video, ` +
      `${countKind("lastFrame")} last frame, ${countKind("audio")} voice sample.`, "work");

    const buildPkg = (attachedFiles, failedFiles) => window.handoff.autoBuildPackage({
      messages, images,
      files: mediaFiles.map((f) => ({ name: f.name, kind: f.kind })),
      attachedFiles, failedFiles,
      sourceAccountName: source.name,
      limitKind: limitKind || null,
      autoSend: settings.autoSend,
    });
    let pkg = await buildPkg([], []);
    log(`Package ban gaya: sirf last video wala hissa (${pkg.manifest.messageCount} message, ` +
      `${pkg.manifest.excludedCount} purane message kaate gaye` +
      (pkg.manifest.boundaryFound ? ")." : ", seema saaf nahi mili isliye aakhiri hissa liya)."), "work");

    let savedFolder = null;
    try {
      const saved = await window.handoff.autoSavePackage({
        text: pkg.text, manifest: pkg.manifest, sourceAccountId: sourceId, files: mediaFiles,
      });
      savedFolder = saved.folder;
      lastSavedFolder = saved.folder;
      updateFolderButton();
      log(`Package folder save ho gaya: ${saved.downloaded.length} file andar` +
        (saved.failed.length ? `, nahi hui: ${saved.failed.join(", ")}` : "") + ".", "work");
    } catch (e) {
      log(`Package folder save nahi hua: ${e.message}. Text phir bhi bhej raha hu.`, "bad");
    }

    log(`"${target.name}" par ja raha hu, nayi chat khol raha hu…`, "work");
    await switchTo(targetId);
    await waitPageReady(targetId);
    await sleep(1000);

    let newChat = false, newChatMethod = null;
    try { const r = await exec(targetId, NEW_CHAT_SCRIPT, 10000); newChat = r === true || !!r?.ok; newChatMethod = r?.method; } catch (_) {}
    log(newChat ? `Nayi chat khul gayi (${newChatMethod || "button"}).` : "Nayi chat ka button nahi mila — jo chat khuli hai usi me bhar raha hu, dekh lena. Page check karo dabaa kar screenshot bhejo, selector pakka fix hoga.", newChat ? "work" : "bad");
    if (newChat) await sleep(1800);

    // Pehle files attach karo, phir text — text me likha jayega kya attach hua.
    // Auto-send tabhi hoga jab attach ho jaye ya koshish log ho jaye.
    let attachedNames = [];
    let failedNames = [];
    if (mediaFiles.length) {
      log(`${mediaFiles.length} file attach kar raha hu: ${mediaFiles.map((f) => f.name).join(", ")}`, "work");
      let att = null;
      try { att = await exec(targetId, attachScript(mediaFiles), 30000); }
      catch (e) { att = { ok: false, reason: e.message }; }
      if (att?.ok) {
        attachedNames = mediaFiles.map((f) => f.name);
        log(`Files attach ho gayi (${att.method} tareeke se): ${attachedNames.join(", ")}`, "good");
      } else {
        failedNames = mediaFiles.map((f) => f.name);
        log(`Files apne aap attach nahi hui. Wajah: ${att?.reason || "pata nahi chala"}. ` +
          `Files package folder me hain — "Package folder kholo" button se khol kar haath se attach kar lena.`, "bad");
        notice("Files attach nahi hui — wajah Activity log me hai.\nPackage folder khol kar files haath se attach kar lena.");
      }
    } else {
      log("Chat se koi photo/video/audio nahi mila, sirf text jayega. Character photo ho to haath se attach karna.", "bad");
    }

    pkg = await buildPkg(attachedNames, failedNames);
    if (savedFolder) {
      try {
        await window.handoff.autoSavePackage({
          text: pkg.text, manifest: pkg.manifest, sourceAccountId: sourceId, folder: savedFolder,
        });
      } catch (_) {}
    }
    await window.handoff.copyText(pkg.text);
    $("preview").value = pkg.text;
    lastManifest = pkg.manifest;

    let pasted = null;
    for (let i = 0; i < 3 && !pasted?.ok; i++) {
      try { pasted = await exec(targetId, pasteScript(pkg.text), 10000); } catch (e) { pasted = { ok: false, reason: e.message }; }
      if (!pasted?.ok) await sleep(1500);
    }
    if (!pasted?.ok) {
      log(`Text apne aap nahi bhara (${pasted?.reason || "wajah nahi mili"}). Package copy ho gaya hai — chat box me Ctrl+V dabao, phir Send karo.`, "bad");
      notice("Auto paste nahi hua, package copy ho gaya hai.\nChat box me Ctrl+V dabao, phir Send karo.");
      return false;
    }
    log("Package text chat box me bhar gaya.", "good");

    if (!settings.autoSend) {
      log("Auto-send OFF hai — text aur files bhar kar ruk gaya. Dekh kar Send tum dabana.", "work");
      notice("Package bhar gaya hai. Dekh kar Send dabana.");
      return true;
    }
    await sleep(700);
    let sent = null;
    try { sent = await exec(targetId, SEND_SCRIPT); } catch (e) { sent = { ok: false, reason: e.message }; }
    if (!sent?.ok) {
      log(`Send button nahi daba (${sent?.reason || "wajah nahi mili"}). Text bhara hua hai — Send tum dabana.`, "bad");
      return false;
    }
    await sleep(2500);
    let left = -1;
    try { left = await exec(targetId, COMPOSER_LEN_SCRIPT); } catch (_) {}
    if (left === 0) {
      log(`Ho gaya bhai — kaam "${source.name}" se "${target.name}" ki nayi chat me chala gaya, Send bhi ho gaya` +
        (attachedNames.length ? `, ${attachedNames.length} file attach ke saath.` : ". Files attach nahi hui thi, package folder me hain."), "good");
      return true;
    }
    log("Send dab gaya, par chat box khali confirm nahi hua — ek baar dekh lena message gaya ya nahi.", "bad");
    return false;
  } finally {
    autoBusy = false;
  }
}

$("run-auto-now").onclick = () => {
  if (!activeId) { notice("Pehle account jodo bhai."); return; }
  runAutoHandoff(activeId, "Haath se chalaya —", null);
};

$("page-check").onclick = async () => {
  const acc = accounts.find((a) => a.id === activeId);
  if (!acc) { notice("Pehle account jodo bhai."); return; }
  log(`Page check chal raha hai — "${acc.name}"…`, "work");
  let r = null;
  await ensurePage(acc);
  await checkGuestViewport(acc, true);
  try { r = await exec(acc.id, PAGE_CHECK_SCRIPT, 10000); }
  catch (e) { log(`Page check fail: ${e.message}. Page dobara load karke phir try karo.`, "bad"); return; }
  const fmtMedia = (list) => list.length
    ? list.map((m) => `${m.dikh} (asli ${m.asli}, ${m.src}${m.srcset ? ", srcset" : ""}${m.alt ? ", alt: " + m.alt : ""})`).join(" | ")
    : "koi nahi";
  log(`Page check "${acc.name}": ${r.url} — page text ${r.bodyTextLen} akshar.`, "work");
  const stg = stageSize();
  log(`Page size: guest ${r.viewport ? r.viewport.innerWidth + "x" + r.viewport.innerHeight : "?"} (zoom/dpr ${r.viewport?.dpr || "?"}), jagah ${stg.width}x${stg.height}` +
    (viewportBad(r.viewport, stg) ? " — PAGE AADHA HAI, fix try ho gaya, screenshot bhejo." : " — poora khula hai."),
    viewportBad(r.viewport, stg) ? "bad" : "good");
  log("Message wale hisse: " + Object.entries(r.msgCounts).map(([k, v]) => `${k} = ${v}`).join(", "), "work");
  log(`Photo ${r.images.length}: ${fmtMedia(r.images)}`, r.images.length ? "work" : "bad");
  log(`Video ${r.videos.length}: ${fmtMedia(r.videos)}`, r.videos.length ? "work" : "bad");
  log(`Audio ${r.audios.length}: ${fmtMedia(r.audios)}`, r.audios.length ? "work" : "bad");
  log("Button mile: " + (r.buttons.join(" | ") || "koi nahi"), "work");
  log("Chat box: " + (r.composers.length
    ? r.composers.map((c) => `${c.tag} "${c.placeholder}" ${c.size}`).join(" | ") : "NAHI MILA"), r.composers.length ? "good" : "bad");
  log("File attach input: " + (r.fileInputs.length ? r.fileInputs.join(" | ") : "koi nahi (attach drop/paste se hoga)"), "work");
  notice("Page check ho gaya bhai.\nRight side Activity log ka screenshot bhej do — usi se photo/nayi-chat wala selector pakka fix hoga.");
};

// ---- Har account par nazar: limit + usage (background accounts bhi) ----
let scanning = false;
async function scanAllAccounts() {
  if (scanning || autoBusy) return;
  scanning = true;
  try {
    for (const acc of accounts) {
      if (!pages.has(acc.id)) continue;
      let scan = null, scanErr = null;
      try { scan = await exec(acc.id, SCAN_SCRIPT, 5000); } catch (e) { scanErr = e; }
      if (!scan?.text) {
        const h = scanHealth[acc.id] || (scanHealth[acc.id] = { fails: 0, since: Date.now(), logged: false });
        h.fails++;
        const stuckSec = Math.round((Date.now() - h.since) / 1000);
        if (h.fails >= 3 && statusById[acc.id]?.state === "unknown") {
          statusById[acc.id] = { state: "unknown", usage: [],
            note: `Page jawab nahi de raha (${stuckSec}s) — Page dobara load dabao` };
          renderAccounts();
        }
        if (h.fails >= 5 && !h.logged) {
          h.logged = true;
          log(`"${acc.name}" ka page ${stuckSec} second se jawab nahi de raha${scanErr ? " (" + scanErr.message + ")" : " (page khaali hai)"}. Us account par jaakar Page dobara load dabao, phir Page check karo.`, "bad");
        }
        continue;
      }
      delete scanHealth[acc.id];
      if (viewportBad(scan.viewport, stageSize())) checkGuestViewport(acc);
      const { limit, usage } = await window.handoff.autoAnalyze(scan.text);
      const prev = statusById[acc.id] || { state: "unknown", usage: [] };
      const next = {
        state: limit.hit ? "limit" : "ok",
        usage,
        limitSnippet: limit.hit ? limit.snippet : null,
      };
      const changed = prev.state !== next.state ||
        JSON.stringify(prev.usage) !== JSON.stringify(next.usage);
      statusById[acc.id] = next;
      if (changed) renderAccounts();

      if (!limit.hit) { delete handledLimit[acc.id]; continue; }
      const signature = `${limit.signature}|${scan.url || ""}`;
      if (handledLimit[acc.id] === signature) continue;
      if (Date.now() - (lastHandoffAttempt[acc.id] || 0) < 120000) continue;
      handledLimit[acc.id] = signature;
      lastHandoffAttempt[acc.id] = Date.now();
      log(`"${acc.name}" par limit aa gaya: ${limit.snippet}`, "bad");
      if (settings.autoHandoff) {
        // Scan wala chakkar chhod kar handoff chalao.
        setTimeout(async () => {
          const ok = await runAutoHandoff(acc.id, "Limit aaya —", limit.kind);
          if (!ok) delete handledLimit[acc.id]; // 2 minute baad phir try hoga
        }, 300);
      } else {
        log("Auto Handoff OFF hai, isliye khud nahi gaya. ON kar do ya haath se chalao.", "bad");
      }
    }
  } finally {
    scanning = false;
  }
}
setInterval(scanAllAccounts, 6000);

// ---- Manual package (backup) ----
function renderFileGroups() {
  const wrap = $("file-groups");
  wrap.innerHTML = "";
  for (const [key, title] of FILE_GROUPS) {
    const box = document.createElement("div");
    box.className = "file-group";
    const h = document.createElement("h3");
    h.textContent = title;
    const add = document.createElement("button");
    add.textContent = "+ Files chuno";
    add.onclick = async () => {
      const files = await window.handoff.pickFiles(key);
      for (const f of files) {
        if (!pickedFiles[key].some((x) => x.path === f.path)) pickedFiles[key].push(f);
      }
      renderFileGroups();
    };
    const ul = document.createElement("ul");
    pickedFiles[key].forEach((f, i) => {
      const li = document.createElement("li");
      li.textContent = f.name;
      const del = document.createElement("button");
      del.textContent = "Hatao";
      del.onclick = () => { pickedFiles[key].splice(i, 1); renderFileGroups(); };
      li.appendChild(del);
      ul.appendChild(li);
    });
    box.append(h, add, ul);
    wrap.appendChild(box);
  }
}
function formInput() {
  return {
    topic: $("f-topic").value,
    instructions: $("f-instructions").value,
    changes: $("f-changes").value,
    scriptWorkflow: $("f-script").value,
    stoppedAt: $("f-stopped").value,
    nextStep: $("f-next").value,
    files: pickedFiles,
  };
}
$("generate").onclick = async () => {
  const pkg = await window.handoff.buildPackage(formInput());
  lastManifest = pkg.manifest;
  $("preview").value = pkg.text;
  notice("Package ban gaya. Text dekh lo, sahi lage to Copy ya Switch + Paste karo.");
};
$("copy").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  await window.handoff.copyText(text);
  notice("Copy ho gaya (Ctrl+V se paste hoga).");
};
$("save-folder").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  if (!lastManifest) lastManifest = (await window.handoff.buildPackage(formInput())).manifest;
  const saved = await window.handoff.savePackageFolder({ text, manifest: lastManifest });
  if (!saved) { notice("Folder save nahi hua — koi folder chuna hi nahi."); return; }
  lastSavedFolder = saved.folder;
  updateFolderButton();
  notice(`Package folder save ho gaya:\n${saved.folder}\nFiles copy hui: ${saved.copied.join(", ") || "koi nahi"}` +
    (saved.failed.length ? `\nCopy nahi hui: ${saved.failed.join(", ")}` : ""));
  await window.handoff.openFolder(saved.folder);
};
$("switch-paste").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  const targetId = $("target-account").value;
  if (!targetId) { notice("Pehle dusra account jodo bhai."); return; }
  if (targetId === activeId && accounts.length > 1) {
    notice("Ye wahi account hai jo abhi khula hai. Dusra account chuno.");
    return;
  }
  await window.handoff.copyText(text);
  await switchTo(targetId);
  notice("Dusre account par switch ho gaya. Nayi chat khol kar text bhar raha hu…");
  await waitPageReady(targetId);
  await sleep(800);
  let newChat = false;
  try { const r = await exec(targetId, NEW_CHAT_SCRIPT, 10000); newChat = r === true || !!r?.ok; } catch (_) {}
  if (newChat) await sleep(1500);
  let result = null;
  try { result = await exec(targetId, pasteScript(text), 10000); } catch (_) {}
  const fileNote = lastSavedFolder
    ? `\nFiles is folder se attach kar lena:\n${lastSavedFolder}`
    : "\nFiles attach karni hain to pehle Folder save karo.";
  notice(result?.ok
    ? "Package text chat box me aa gaya hai." + fileNote + "\nSab dekh kar Send tum khud dabana."
    : "Text apne aap nahi bhara, par copy ho gaya hai.\nNayi chat kholo, Ctrl+V dabao." + fileNote);
  if (lastSavedFolder) await window.handoff.openFolder(lastSavedFolder);
};

// ---- In-app update ----
let updateReady = false;
function setUpdateStatus(text) { $("update-status").textContent = text; }
$("check-update").onclick = async () => {
  if (updateReady) {
    log("Update lag raha hai — app band hokar naye version me khulega. Login bane rahenge.", "work");
    await window.handoff.installUpdate();
    return;
  }
  setUpdateStatus("Naya version dekh raha hu…");
  const r = await window.handoff.checkUpdate();
  if (!r?.ok) setUpdateStatus(r?.reason || "Update check nahi hua.");
};
if (window.handoff.onUpdateEvent) {
  window.handoff.onUpdateEvent((ev) => {
    if (ev.type === "checking") setUpdateStatus("Naya version dekh raha hu…");
    if (ev.type === "available") {
      setUpdateStatus(`Naya version ${ev.version} mil gaya, download ho raha hai…`);
      log(`Naya version ${ev.version} mil gaya, app ke andar hi download ho raha hai.`, "work");
    }
    if (ev.type === "none") setUpdateStatus("Sabse naya version chal raha hai.");
    if (ev.type === "progress") setUpdateStatus(`Update download ho raha hai… ${ev.percent}%`);
    if (ev.type === "downloaded") {
      updateReady = true;
      setUpdateStatus(`Version ${ev.version} taiyaar hai. Update ke baad bhi login bane rahenge.`);
      $("check-update").textContent = "Update lagao (app restart hoga)";
      log(`Update ${ev.version} download ho gaya. "Update lagao" dabao — login aur accounts bane rahenge, dobara login nahi karna padega.`, "good");
    }
    if (ev.type === "error") {
      setUpdateStatus("Update me dikkat aayi: " + String(ev.message || "").slice(0, 160));
      log(`Update check fail: ${ev.message}`, "bad");
    }
  });
}

// ---- Start ----
(async () => {
  saveSettings();
  renderLog();
  museUrl = await window.handoff.museUrl();
  const version = await window.handoff.appVersion().catch(() => "");
  if (version) $("app-version").textContent = `Version ${version}`;
  accounts = await window.handoff.loadAccounts();
  renderFileGroups();
  // Saare accounts peeche load kar do taaki background me bhi limit dikhe.
  await sendBounds();
  for (const acc of accounts) await ensurePage(acc);
  renderAccounts();
  renderZoomLabel();
  if (accounts.length) await switchTo(accounts[0].id);
  setTimeout(scanAllAccounts, 4000);
  // Update khud check karo — shuru me aur phir har 6 ghante.
  setTimeout(() => window.handoff.checkUpdate().catch(() => {}), 8000);
  setInterval(() => window.handoff.checkUpdate().catch(() => {}), 6 * 60 * 60 * 1000);
})();
