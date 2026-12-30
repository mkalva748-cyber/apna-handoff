// Renderer — UI logic. Node yahan nahi hai, sirf window.handoff bridge hai.

const $ = (id) => document.getElementById(id);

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

function notice(msg) {
  const el = $("notice");
  el.textContent = msg;
  el.style.display = "block";
}

function newId() {
  return "acc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

async function persistAccounts() {
  accounts = await window.handoff.saveAccounts(accounts);
}

function ensureWebview(account) {
  let wv = webviews.get(account.id);
  if (wv) return wv;
  wv = document.createElement("webview");
  // Har account ka alag session — login alag, cookie alag, mix nahi hoga.
  wv.setAttribute("partition", `persist:account-${account.id}`);
  wv.setAttribute("src", museUrl);
  wv.setAttribute("allowpopups", "");
  $("webviews").appendChild(wv);
  webviews.set(account.id, wv);
  return wv;
}

function renderAccounts() {
  const list = $("account-list");
  list.innerHTML = "";
  for (const acc of accounts) {
    const btn = document.createElement("button");
    btn.className = "account-btn" + (acc.id === activeId ? " active" : "");
    btn.textContent = acc.name;
    btn.onclick = () => switchTo(acc.id);
    list.appendChild(btn);
    if (acc.id === activeId) {
      const tools = document.createElement("div");
      tools.className = "account-tools";
      const rename = document.createElement("button");
      rename.textContent = "Naam badlo";
      rename.onclick = async () => {
        const name = prompt("Naya naam likho", acc.name);
        if (name && name.trim()) {
          acc.name = name.trim();
          await persistAccounts();
          renderAccounts();
        }
      };
      const remove = document.createElement("button");
      remove.textContent = "Hatao";
      remove.onclick = async () => {
        if (!confirm(`"${acc.name}" hata du? Is account ka login session bhi saaf ho jayega.`)) return;
        const wv = webviews.get(acc.id);
        if (wv) { wv.remove(); webviews.delete(acc.id); }
        accounts = accounts.filter((a) => a.id !== acc.id);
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
  // Default target: jo account abhi khula nahi hai, wahi dusra account.
  const other = accounts.find((a) => a.id !== activeId);
  target.value = accounts.some((a) => a.id === prev) && prev !== activeId
    ? prev
    : (other ? other.id : (accounts[0]?.id || ""));

  $("empty-state").style.display = accounts.length ? "none" : "block";
}

function switchTo(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  activeId = id;
  ensureWebview(acc);
  for (const [wid, wv] of webviews) {
    wv.classList.toggle("active", wid === id);
  }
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
  notice(`"${name}" jud gaya. Beech wali screen me Muse khulega, wahi login kar lena.`);
};

$("reload").onclick = () => {
  const wv = webviews.get(activeId);
  if (wv && wv.reload) wv.reload();
};
$("home").onclick = () => {
  const wv = webviews.get(activeId);
  if (wv && wv.loadURL) wv.loadURL(museUrl);
};

// ---- File groups ----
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
  notice("Package ban gaya. Neeche text dekh lo, sahi lage to Copy ya Switch + Paste karo.");
};

$("copy").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  await window.handoff.copyText(text);
  notice("Copy ho gaya. Jahan chaaho paste kar sakte ho (Ctrl+V).");
};

$("save-folder").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  if (!lastManifest) {
    const pkg = await window.handoff.buildPackage(formInput());
    lastManifest = pkg.manifest;
  }
  const saved = await window.handoff.savePackageFolder({ text, manifest: lastManifest });
  if (!saved) { notice("Folder save nahi hua — koi folder chuna hi nahi."); return; }
  lastSavedFolder = saved.folder;
  notice(
    `Package folder save ho gaya:\n${saved.folder}\n` +
    `Files copy hui: ${saved.copied.length ? saved.copied.join(", ") : "koi nahi"}` +
    (saved.failed.length ? `\nCopy nahi hui: ${saved.failed.join(", ")}` : "")
  );
  await window.handoff.openFolder(saved.folder);
};

// ---- Switch + Paste ----
// TODO-TEST-ON-WINDOWS: muse.ai ka asli page structure yahan se test nahi
// hua. Ye generic tareeka hai — "New chat" jaisa button mile to click,
// phir sabse bada dikhai dene wala likhne wala box (textarea/contenteditable)
// dhoondh kar text bharna. Na mile to clipboard fallback hai, kaam rukega nahi.
// File auto-attach ka koi safe generic tareeka nahi hai (browser file input
// me program se file nahi daali ja sakti), isliye files package folder se
// haath se attach hongi.

const NEW_CHAT_SCRIPT = `(() => {
  const els = [...document.querySelectorAll('button, a, [role="button"]')];
  const visible = els.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  const match = visible.find((el) =>
    /new chat|nayi chat|new conversation/i.test(el.innerText || el.getAttribute('aria-label') || ''));
  if (match) { match.click(); return true; }
  return false;
})()`;

function pasteScript(text) {
  return `(() => {
    const text = ${JSON.stringify(text)};
    const candidates = [...document.querySelectorAll(
      'textarea, [contenteditable="true"], div[role="textbox"]')];
    const visible = candidates.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 20 && !el.disabled && !el.readOnly;
    });
    if (!visible.length) return { ok: false, reason: 'composer-nahi-mila' };
    visible.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    const el = visible[0];
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(el), 'value')?.set;
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: el.value === text, method: 'textarea' };
    }
    let done = false;
    try { done = document.execCommand('insertText', false, text); } catch (e) {}
    if (!done) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    }
    return { ok: (el.innerText || el.textContent || '').includes(text.slice(0, 40)),
             method: 'contenteditable' };
  })()`;
}

function waitForWebviewReady(wv, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    try {
      if (!wv.isLoading || !wv.isLoading()) return finish(true);
    } catch (_) { return finish(true); }
    wv.addEventListener("did-finish-load", () => finish(true), { once: true });
    setTimeout(() => finish(false), timeoutMs);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

$("switch-paste").onclick = async () => {
  const text = $("preview").value.trim();
  if (!text) { notice("Pehle Package banao dabao bhai."); return; }
  const targetId = $("target-account").value;
  if (!targetId) { notice("Pehle dusra account jodo bhai."); return; }
  if (targetId === activeId && accounts.length > 1) {
    notice("Ye wahi account hai jo abhi khula hai. Upar dusra account chuno.");
    return;
  }

  // Clipboard pehle hi bhar do — paste fail ho to Ctrl+V kaam karega.
  await window.handoff.copyText(text);
  switchTo(targetId);
  const wv = webviews.get(targetId);
  notice("Dusre account par switch ho gaya. Nayi chat khol kar text bhar raha hu...");
  await waitForWebviewReady(wv);
  await sleep(800);

  let newChat = false;
  try { newChat = await wv.executeJavaScript(NEW_CHAT_SCRIPT); } catch (_) {}
  if (newChat) await sleep(1500);

  let result = null;
  try { result = await wv.executeJavaScript(pasteScript(text)); } catch (_) {}

  const fileNote = lastSavedFolder
    ? `\nFiles is folder se attach kar lena:\n${lastSavedFolder}`
    : "\nFiles attach karni hain to pehle Folder save karo, phir wahan se attach kar lena.";

  if (result && result.ok) {
    notice(
      (newChat ? "Nayi chat khul gayi aur " : "Text bhar gaya. Dhyaan do: nayi chat khuli hai ya nahi, khud dekh lena — ") +
      "package text chat box me aa gaya hai." + fileNote +
      "\nSab dekh kar Send tum khud dabana."
    );
    if (lastSavedFolder) await window.handoff.openFolder(lastSavedFolder);
  } else {
    notice(
      "Text apne aap nahi bhara, par copy ho gaya hai.\n" +
      "Nayi chat kholo, chat box me click karke Ctrl+V dabao." + fileNote +
      "\nSab dekh kar Send tum khud dabana."
    );
    if (lastSavedFolder) await window.handoff.openFolder(lastSavedFolder);
  }
};

// ---- Start ----
(async () => {
  museUrl = await window.handoff.museUrl();
  accounts = await window.handoff.loadAccounts();
  renderFileGroups();
  renderAccounts();
  if (accounts.length) switchTo(accounts[0].id);
})();
