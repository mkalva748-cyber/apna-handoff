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
const webviews = new Map();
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

function ensureWebview(account) {
  let wv = webviews.get(account.id);
  if (wv) return wv;
  wv = document.createElement("webview");
  // Har account ka alag persist session — login update ke baad bhi bana rehta hai.
  wv.setAttribute("partition", `persist:account-${account.id}`);
  wv.setAttribute("src", museUrl);
  wv.setAttribute("allowpopups", "");
  wv.setAttribute("webpreferences", "backgroundThrottling=no");
  $("webviews").appendChild(wv);
  webviews.set(account.id, wv);
  if (!statusById[account.id]) statusById[account.id] = { state: "unknown", usage: [] };
  return wv;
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
    usage.textContent = st.state === "limit"
      ? (st.limitSnippet || "Limit aa gaya hai")
      : st.usage && st.usage.length
        ? st.usage.join(" · ")
        : st.state === "ok" ? "Limit nahi dikha — kaam chal sakta hai" : "Page load ho raha hai…";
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
        const wv = webviews.get(acc.id);
        if (wv) { wv.remove(); webviews.delete(acc.id); }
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

function switchTo(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  activeId = id;
  ensureWebview(acc);
  for (const [wid, wv] of webviews) wv.classList.toggle("active", wid === id);
  renderAccounts();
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
$("reload").onclick = () => { const wv = webviews.get(activeId); if (wv?.reload) wv.reload(); };
$("home").onclick = () => { const wv = webviews.get(activeId); if (wv?.loadURL) wv.loadURL(museUrl); };

// ---- Page ke andar chalne wale script (generic, TODO-TEST-ON-WINDOWS) ----
// Muse ki website ka structure badle to ye hisse fix karne pad sakte hain.
// Har step fail ho to log me saaf wajah aati hai aur clipboard backup rehta hai.

const SCAN_SCRIPT = `(() => ({
  url: location.href,
  text: (document.body ? document.body.innerText : '').slice(-24000)
}))()`;

const EXTRACT_SCRIPT = `(() => {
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
  // Andar wala chhota hissa rakho, bahar wala dohra hatao.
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
  const images = [...document.querySelectorAll('img')]
    .filter((im) => {
      const r = im.getBoundingClientRect();
      return /^https?:\\/\\//.test(im.currentSrc || im.src || '') &&
        (im.naturalWidth >= 200 || r.width >= 90) && r.height >= 40;
    })
    .map((im) => ({ url: im.currentSrc || im.src, alt: im.alt || '' }));
  const imgSeen = new Set();
  return {
    url: location.href,
    messages,
    images: images.filter((im) => !imgSeen.has(im.url) && imgSeen.add(im.url)).slice(0, 12)
  };
})()`;

const NEW_CHAT_SCRIPT = `(() => {
  const els = [...document.querySelectorAll('button, a, [role="button"]')];
  const visible = els.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  const label = (el) => (el.innerText || '') + ' ' +
    (el.getAttribute('aria-label') || '') + ' ' + (el.title || '');
  const match = visible.find((el) => /new chat|nayi chat|new conversation/i.test(label(el)));
  if (match) { match.click(); return true; }
  return false;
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
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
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
    try { done = document.execCommand('insertText', false, text); } catch (e) {}
    if (!done) {
      composer.textContent = text;
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    }
    return { ok: (composer.innerText || composer.textContent || '').includes(text.slice(0, 40)),
             method: 'contenteditable' };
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

function exec(wv, script, timeoutMs = 6000) {
  return Promise.race([
    wv.executeJavaScript(script),
    sleep(timeoutMs).then(() => { throw new Error("page ne jawab nahi diya"); }),
  ]);
}
function waitForWebviewReady(wv, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    try { if (!wv.isLoading || !wv.isLoading()) return finish(true); }
    catch (_) { return finish(true); }
    wv.addEventListener("did-finish-load", () => finish(true), { once: true });
    setTimeout(() => finish(false), timeoutMs);
  });
}

// ---- Auto handoff flow ----
let autoBusy = false;

function chooseTargetId(sourceId) {
  const t = accounts.find((a) => a.id !== sourceId && statusById[a.id]?.state !== "limit");
  return t ? t.id : null;
}

async function runAutoHandoff(sourceId, reason, limitKind) {
  if (autoBusy) { log("Ek handoff pehle se chal raha hai, ye wala roka.", "bad"); return; }
  const source = accounts.find((a) => a.id === sourceId);
  if (!source) return;
  const targetId = chooseTargetId(sourceId);
  if (!targetId) {
    log(`"${source.name}" par limit hai, par dusra khali account nahi mila (sab limit par hain ya ek hi account hai). Account jodo ya limit reset ka wait karo.`, "bad");
    return;
  }
  const target = accounts.find((a) => a.id === targetId);
  autoBusy = true;
  try {
    log(`${reason} "${source.name}" ki chat padh raha hu…`, "work");
    const srcWv = ensureWebview(source);
    let extracted = null;
    try { extracted = await exec(srcWv, EXTRACT_SCRIPT, 10000); } catch (e) {
      log(`Chat padhne me dikkat: ${e.message}. Page text se package bana raha hu.`, "bad");
    }
    let messages = extracted?.messages || [];
    if (messages.length < 2) {
      try {
        const scan = await exec(srcWv, SCAN_SCRIPT);
        const tail = String(scan?.text || "").slice(-9000);
        if (tail.trim()) messages = [{ role: "chat", text: tail }];
      } catch (_) {}
    }
    const images = extracted?.images || [];
    const pkg = await window.handoff.autoBuildPackage({
      messages, images,
      sourceAccountName: source.name,
      limitKind: limitKind || null,
      autoSend: settings.autoSend,
    });
    log(`Package ban gaya: ${pkg.manifest.messageCount} message, ${images.length} photo mili` +
      (pkg.manifest.boundaryFound ? " (sirf last video wala hissa)." : " (last video ki seema saaf nahi mili, aakhiri chat li)."), "work");

    try {
      const saved = await window.handoff.autoSavePackage({
        text: pkg.text, manifest: pkg.manifest, sourceAccountId: sourceId,
      });
      log(`Package save ho gaya. Photo download: ${saved.downloaded.length}` +
        (saved.failed.length ? `, nahi hui: ${saved.failed.length} (package me link likha hai)` : "") + ".", "work");
      lastSavedFolder = saved.folder;
    } catch (e) {
      log(`Package folder save nahi hua: ${e.message}. Text phir bhi bhej raha hu.`, "bad");
    }

    await window.handoff.copyText(pkg.text);
    $("preview").value = pkg.text;
    lastManifest = pkg.manifest;

    log(`"${target.name}" par ja raha hu, nayi chat khol raha hu…`, "work");
    switchTo(targetId);
    const wv = webviews.get(targetId);
    await waitForWebviewReady(wv);
    await sleep(1000);

    let newChat = false;
    try { newChat = await exec(wv, NEW_CHAT_SCRIPT); } catch (_) {}
    log(newChat ? "Nayi chat khul gayi." : "Nayi chat ka button nahi mila — jo chat khuli hai usi me bhar raha hu, dekh lena.", newChat ? "work" : "bad");
    if (newChat) await sleep(1800);

    let pasted = null;
    for (let i = 0; i < 3 && !pasted?.ok; i++) {
      try { pasted = await exec(wv, pasteScript(pkg.text), 10000); } catch (e) { pasted = { ok: false, reason: e.message }; }
      if (!pasted?.ok) await sleep(1500);
    }
    if (!pasted?.ok) {
      log(`Text apne aap nahi bhara (${pasted?.reason || "wajah nahi mili"}). Package copy ho gaya hai — chat box me Ctrl+V dabao, phir Send karo.`, "bad");
      notice("Auto paste nahi hua, package copy ho gaya hai.\nChat box me Ctrl+V dabao, phir Send karo.");
      return;
    }
    log("Package text chat box me bhar gaya.", "good");

    if (!settings.autoSend) {
      log("Auto-send OFF hai — text bhar kar ruk gaya. Photo attach karke Send tum dabana.", "work");
      notice("Package bhar gaya hai. Photo attach karke Send dabana.");
      return;
    }
    await sleep(700);
    let sent = null;
    try { sent = await exec(wv, SEND_SCRIPT); } catch (e) { sent = { ok: false, reason: e.message }; }
    if (!sent?.ok) {
      log(`Send button nahi daba (${sent?.reason || "wajah nahi mili"}). Text bhara hua hai — Send tum dabana.`, "bad");
      return;
    }
    await sleep(2500);
    let left = -1;
    try { left = await exec(wv, COMPOSER_LEN_SCRIPT); } catch (_) {}
    if (left === 0) {
      log(`Ho gaya bhai — kaam "${source.name}" se "${target.name}" ki nayi chat me chala gaya aur Send bhi ho gaya. Photo attach karni ho to package folder me hai.`, "good");
    } else {
      log("Send dab gaya, par chat box khali confirm nahi hua — ek baar dekh lena message gaya ya nahi.", "bad");
    }
  } finally {
    autoBusy = false;
  }
}

$("run-auto-now").onclick = () => {
  if (!activeId) { notice("Pehle account jodo bhai."); return; }
  runAutoHandoff(activeId, "Haath se chalaya —", null);
};

// ---- Har account par nazar: limit + usage (background accounts bhi) ----
let scanning = false;
async function scanAllAccounts() {
  if (scanning || autoBusy) return;
  scanning = true;
  try {
    for (const acc of accounts) {
      const wv = webviews.get(acc.id);
      if (!wv) continue;
      let scan = null;
      try { scan = await exec(wv, SCAN_SCRIPT, 5000); } catch (_) { continue; }
      if (!scan?.text) continue;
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
      handledLimit[acc.id] = signature;
      log(`"${acc.name}" par limit aa gaya: ${limit.snippet}`, "bad");
      if (settings.autoHandoff) {
        // Scan wala chakkar chhod kar handoff chalao.
        setTimeout(() => runAutoHandoff(acc.id, "Limit aaya —", limit.kind), 300);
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
  switchTo(targetId);
  const wv = webviews.get(targetId);
  notice("Dusre account par switch ho gaya. Nayi chat khol kar text bhar raha hu…");
  await waitForWebviewReady(wv);
  await sleep(800);
  let newChat = false;
  try { newChat = await exec(wv, NEW_CHAT_SCRIPT); } catch (_) {}
  if (newChat) await sleep(1500);
  let result = null;
  try { result = await exec(wv, pasteScript(text), 10000); } catch (_) {}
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
      setUpdateStatus("Update me dikkat aayi, baad me phir try hoga.");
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
  for (const acc of accounts) ensureWebview(acc);
  renderAccounts();
  if (accounts.length) switchTo(accounts[0].id);
  setTimeout(scanAllAccounts, 4000);
  // Update khud check karo — shuru me aur phir har 6 ghante.
  setTimeout(() => window.handoff.checkUpdate().catch(() => {}), 8000);
  setInterval(() => window.handoff.checkUpdate().catch(() => {}), 6 * 60 * 60 * 1000);
})();
