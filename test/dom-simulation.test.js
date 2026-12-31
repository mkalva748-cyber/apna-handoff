// Nakli Muse page par asal DOM script chala kar poora auto handoff verify.
// jsdom Chrome nahi hai: innerText/layout/DataTransfer/FileList/canvas/video
// yahan polyfill hain. Asli Muse website par selector phir bhi confirm hoga.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const APP = path.join(__dirname, "..");
const lib = require(path.join(APP, "src/lib/auto-handoff.js"));

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
  cond ? pass++ : fail++;
};

function polyfill(win, fetchMap = {}) {
  const { document } = win;
  Object.defineProperty(win.HTMLElement.prototype, "innerText", {
    get() { return (this.textContent || "").replace(/[ \t]+/g, " ").trim(); },
    set(v) { this.textContent = v; },
    configurable: true,
  });
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const w = Number(this.dataset?.w) || (this.tagName === "IMG" ? 300 : this.tagName === "TEXTAREA" ? 520 : this.tagName === "BUTTON" ? 90 : 640);
    const h = Number(this.dataset?.h) || 60;
    return { width: w, height: h, left: 0, top: 0, right: w, bottom: h, x: 0, y: 0 };
  };
  win.DataTransfer = class {
    constructor() { this._files = []; this.items = { add: (f) => this._files.push(f) }; }
    get files() { return this._files; }
  };
  win.DragEvent = class extends win.Event { constructor(t, o) { super(t, o); } };
  win.ClipboardEvent = class extends win.Event { constructor(t, o) { super(t, o); } };
  win.fetch = async (url) => {
    const entry = fetchMap[url];
    if (!entry) return { ok: false, status: 404, blob: async () => new win.Blob([]) };
    return { ok: true, status: 200, blob: async () => new win.Blob([entry.data], { type: entry.type }) };
  };
  win.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  win.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new win.Blob(["jpegdata"], { type: "image/jpeg" })); };
  document.execCommand = () => true;
  for (const img of document.querySelectorAll("img")) {
    Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 1000, configurable: true });
  }
  for (const v of document.querySelectorAll("video")) {
    let ct = 0;
    Object.defineProperties(v, {
      duration: { value: 12, configurable: true },
      videoWidth: { value: 720, configurable: true },
      videoHeight: { value: 1280, configurable: true },
      readyState: { value: 4, configurable: true },
      paused: { value: true, configurable: true },
      currentTime: { get: () => ct, set: (x) => { ct = x; setTimeout(() => v.dispatchEvent(new win.Event("seeked")), 0); }, configurable: true },
    });
    v.pause = () => {}; v.play = () => Promise.resolve();
  }
}

// Renderer ke asal script nikaalo (index.html + renderer.js jsdom me chalao)
async function loadRendererScripts() {
  const html = fs.readFileSync(path.join(APP, "src/renderer/index.html"), "utf8");
  const dom = new JSDOM(html, { url: "https://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
  const win = dom.window;
  polyfill(win);
  win.handoff = {
    loadAccounts: async () => [], saveAccounts: async (a) => a,
    museUrl: async () => "https://muse.ai", appVersion: async () => "0.4.0",
    checkUpdate: async () => ({ ok: true }), onUpdateEvent: () => {},
    // 0.4.0: page main process ke WebContentsView me hai — nakli IPC.
    viewEnsure: async () => ({ ok: true, kind: "view", zoom: 1 }),
    viewShow: async () => ({ ok: true }),
    viewBounds: async (rect) => ({ ok: true, bounds: rect }),
    viewRefreshBounds: async () => ({ ok: true }),
    viewExec: async () => { throw new Error("qa me viewExec alag se lagta hai"); },
    viewState: async () => ({ ok: true, loading: false, url: "https://muse.ai", zoom: 1 }),
    viewReload: async () => true, viewLoadUrl: async () => true,
    viewSetZoom: async (_id, factor) => ({ ok: true, zoom: factor }),
    viewRemove: async () => true,
    onViewEvent: () => {}, onNeedBounds: () => {},
  };
  let code = fs.readFileSync(path.join(APP, "src/renderer/renderer.js"), "utf8");
  code += `\n;window.__qa = { SCAN_SCRIPT, EXTRACT_SCRIPT, NEW_CHAT_SCRIPT, PAGE_CHECK_SCRIPT, SEND_SCRIPT, COMPOSER_LEN_SCRIPT, VIEWPORT_SCRIPT, RESIZE_TRIGGER_SCRIPT, pasteScript, attachScript, settings, stageSize, stageRect, sendBounds, forceWebviewSize, viewportBad, checkGuestViewport, clampZoomLocal, stepZoomLocal, pages, zoomById, getActivity: () => activity };`;
  win.eval(code);
  await new Promise((r) => setTimeout(r, 50));
  return { scripts: win.__qa, win, close: () => win.close() };
}

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const sourceHtml = `<!DOCTYPE html><html><body>
<nav><button>New chat</button><img src="https://x.test/avatar.png" alt="avatar"></nav>
<main>
  <div data-message-author-role="user">Cafe G13 ko aaj DM bhejta hoon, jawab aaye to photo bhej dunga</div>
  <div data-message-author-role="user"><img src="https://cdn.test/purani-photo.jpg" alt="purani"></div>
  <div data-message-author-role="assistant">Greeting caption ready hai, Story par laga do. Happy New Year 2027</div>
  <div data-message-author-role="user">bhai video bna kar de aaj ganganagar ke famous jagah par</div>
  <div data-message-author-role="user"><img src="https://cdn.test/purani-photo.jpg": { data: PNG, type: "image/jpeg" },
    "https://cdn.test/station-photo.jpg" alt="station photo"></div>
  <div data-message-author-role="assistant">Bana raha hoon bhai, Gulabo Bhabhi pink saree me hogi, station board dikhega.</div>
  <div data-message-author-role="user">awaaz dheere rakhna, board par naam saaf dikhe</div>
  <div data-message-author-role="assistant">You've reached your weekly video generation limit. Upgrade now to create more videos. Upgrade</div>
  <div data-message-author-role="assistant">Bhai video nahi ban paya, weekly video limit lagi hai. Poori script de di hai.
GANGANAGAR REEL SCRIPT PROMPT Scene 1 station board ke saamne dono aayein. Dialogue: Ganganagar walo Happy New Year. Scene 2 dukaan ki photo bhejo. Voiceover dheere, silence nahi.</div>
  <video src="https://cdn.test/ruki-video.mp4"></video>
  <audio src="https://cdn.test/voice.mp3"></audio>
  <textarea placeholder="Message"></textarea>
  <button aria-label="Send">Send</button>
</main></body></html>`;

const targetHtml = `<!DOCTYPE html><html><body>
<nav><button id="newchat">New chat</button></nav>
<main>
  <div id="msgs"></div>
  <div id="attach-zone"></div>
  <input type="file" accept="image/*,video/*,audio/*" multiple>
  <textarea placeholder="Message"></textarea>
  <button aria-label="Send" id="send">Send</button>
</main>
<script>
  window.__sent = [];
  document.getElementById('newchat').onclick = () => { window.__newChat = true; };
  document.querySelector('input[type=file]').addEventListener('change', (e) => {
    for (const f of e.target.files) {
      const d = document.createElement('div');
      d.className = 'attachment-preview'; d.textContent = f.name;
      document.getElementById('attach-zone').appendChild(d);
    }
  });
  document.getElementById('send').onclick = () => {
    const ta = document.querySelector('textarea');
    window.__sent.push(ta.value); ta.value = '';
  };
<\/script></body></html>`;

const { test } = require("node:test");
const assert = require("node:assert");
test("nakli Muse page: limit -> sirf last video package -> attach/paste/send", async () => {
  const renderer = await loadRendererScripts();
  const S = renderer.scripts;
  check("Auto-send default ON", S.settings.autoSend === true);
  check("Auto Handoff default ON", S.settings.autoHandoff === true);

  // ---- Source page ----
  const fetchMap = {
    "https://cdn.test/purani-photo.jpg": { data: PNG, type: "image/jpeg" },
    "https://cdn.test/station-photo.jpg": { data: PNG, type: "image/jpeg" },
    "https://cdn.test/ruki-video.mp4": { data: Buffer.alloc(5000, 1), type: "video/mp4" },
    "https://cdn.test/voice.mp3": { data: Buffer.alloc(3000, 2), type: "audio/mpeg" },
  };
  const src = new JSDOM(sourceHtml, { url: "https://muse.ai/chat/1", runScripts: "outside-only", pretendToBeVisual: true });
  polyfill(src.window, fetchMap);

  const scan = src.window.eval(S.SCAN_SCRIPT);
  const det = lib.detectLimit(scan.text);
  check("Limit pehchan (weekly video)", det.hit && det.kind === "video-limit", det.snippet || "");

  const extracted = await src.window.eval(S.EXTRACT_SCRIPT);
  console.log("  messages:", extracted.messages.map((m) => m.role + ":" + m.text.slice(0, 40)));
  console.log("  files:", extracted.files.map((f) => f.kind + "/" + f.name), "notes:", extracted.mediaNotes);
  check("Purani photo NAHI uthi (sirf last video ki 1 photo)", extracted.files.filter(f=>f.kind==="image").length===1);
  check("Photo uthi", extracted.files.some((f) => f.kind === "image"));
  check("Video uthi", extracted.files.some((f) => f.kind === "video"));
  check("Last frame bana", extracted.files.some((f) => f.kind === "lastFrame"));
  check("Voice sample utha", extracted.files.some((f) => f.kind === "audio"));

  const pkg = lib.buildAutoPackage({
    messages: extracted.messages, images: extracted.images,
    files: extracted.files.map((f) => ({ name: f.name, kind: f.kind })),
    attachedFiles: extracted.files.map((f) => f.name), failedFiles: [],
    sourceAccountName: "Muse 2", limitKind: det.kind, autoSend: true,
  });
  console.log("---- PACKAGE ----\n" + pkg.text + "\n-----------------");
  check("Purani baat (Cafe) NAHI gayi", !pkg.text.includes("Cafe G13"));
  check("Purani greeting NAHI gayi", !pkg.text.includes("Greeting caption"));
  check("Last video instruction gaya", pkg.text.includes("ganganagar ke famous jagah"));
  check("Changes gaye", pkg.text.includes("awaaz dheere rakhna"));
  check("Script gaya", pkg.text.includes("Scene 1"));
  check("Attach files likhi hain", pkg.text.includes("reference-1.jpg") && pkg.text.includes("voice-sample-1.mp3"));
  check("Boundary mili", pkg.manifest.boundaryFound === true, "excluded=" + pkg.manifest.excludedCount);

  // ---- Target page ----
  const tgt = new JSDOM(targetHtml, { url: "https://muse.ai/", runScripts: "dangerously", pretendToBeVisual: true });
  polyfill(tgt.window, {});
  const newChat = await tgt.window.eval(S.NEW_CHAT_SCRIPT);
  check("Nayi chat button daba", newChat.ok === true && tgt.window.__newChat === true, newChat.method || "");

  // Page check: ginti/label aaye, chat ka text na aaye
  const pc = src.window.eval(S.PAGE_CHECK_SCRIPT);
  check("Page check: photo gini gayi", pc.images.length >= 2, "images=" + pc.images.length);
  check("Page check: video/audio gina gaya", pc.videos.length === 1 && pc.audios.length === 1);
  check("Page check: button label mile", pc.buttons.includes("New chat"), pc.buttons.join("|"));
  check("Page check: chat box mila", pc.composers.length === 1 && pc.composers[0].placeholder === "Message");
  check("Page check: chat text log me nahi", !JSON.stringify(pc).includes("Cafe G13"));

  // Chats button khol kar nayi chat (screenshot wala layout)
  const chatsDom = new JSDOM(`<!DOCTYPE html><body><header>
    <button id="chats">Chats</button><button>Call</button></header>
    <main><textarea placeholder="Message"></textarea></main>
    <script>
      document.getElementById('chats').onclick = () => {
        const b = document.createElement('button'); b.textContent = 'New chat';
        b.onclick = () => { window.__new2 = true; };
        document.body.appendChild(b);
      };
    <\/script></body>`, { url: "https://muse.ai/", runScripts: "dangerously", pretendToBeVisual: true });
  polyfill(chatsDom.window, {});
  const nc2 = await chatsDom.window.eval(S.NEW_CHAT_SCRIPT);
  check("Chats khol kar nayi chat mili", nc2.ok === true && chatsDom.window.__new2 === true, nc2.method || "");
  chatsDom.window.close();

  for (const inp of tgt.window.document.querySelectorAll('input[type=file]')) {
    let stored = [];
    Object.defineProperty(inp, 'files', { get: () => stored, set: (v) => { stored = v; }, configurable: true });
  }
  const att = await tgt.window.eval(S.attachScript(extracted.files));
  console.log("  attach:", att);
  check("Files attach hui", att.ok === true, att.method || att.reason || "");

  const pasted = tgt.window.eval(S.pasteScript(pkg.text));
  check("Package paste hua", pasted.ok === true, pasted.method || pasted.reason || "");

  const sent = tgt.window.eval(S.SEND_SCRIPT);
  check("Send daba", sent.ok === true, sent.reason || "");
  check("Message gaya, composer khali", tgt.window.__sent.length === 1 && tgt.window.__sent[0].includes("[APNA-HANDOFF-PACKAGE]"));
  const left = tgt.window.eval(S.COMPOSER_LEN_SCRIPT);
  check("Composer len 0 verify", left === 0, "left=" + left);

  // Package khud dobara trigger?
  const tgtScan = tgt.window.eval(S.SCAN_SCRIPT);
  const reDet = lib.detectLimit(tgtScan.text + "\n" + pkg.text);
  check("Package khud limit trigger NAHI karta", reDet.hit === false, reDet.snippet || "");

  // ---- Usage / target ----
  const usage = lib.extractUsage("Plan\n72% used\nLimit resets Monday\nrandom line");
  check("Usage text page se", usage.length >= 1, usage.join(" | "));
  const tgtAcc = lib.chooseTarget([{ id: "a" }, { id: "b" }, { id: "c" }],
    { a: { state: "limit" }, b: { state: "limit" }, c: { state: "ok" } }, "a");
  check("Khali account chuna", tgtAcc && tgtAcc.id === "c");
  const none = lib.chooseTarget([{ id: "a" }, { id: "b" }],
    { a: { state: "limit" }, b: { state: "limit" } }, "a");
  check("Sab limit to null", none === null);
  check("User ki baat par trigger nahi", lib.detectLimit("bhai limit aa gayi hai video ki").hit === false);


  // ---- Page poora khule: viewport / resize fix ----
  const vp = src.window.eval(S.VIEWPORT_SCRIPT);
  check("Viewport naapa gaya", typeof vp.innerWidth === "number" && typeof vp.innerHeight === "number", JSON.stringify(vp));
  check("Page check me viewport aaya", !!pc.viewport && typeof pc.viewport.innerHeight === "number");
  check("Scan me viewport aaya", !!scan.viewport && typeof scan.viewport.innerWidth === "number");
  const rz = src.window.eval(S.RESIZE_TRIGGER_SCRIPT);
  check("Resize trigger chala", rz.ok === true);
  check("Aadha viewport pehchana", S.viewportBad({ innerWidth: 1200, innerHeight: 200 }, { width: 1200, height: 900 }) === true);
  check("Poora viewport theek mana", S.viewportBad({ innerWidth: 1200, innerHeight: 900 }, { width: 1200, height: 900 }) === false);
  // Nakli WebContentsView (IPC): pehle aadha (20px uncha), bounds refresh
  // ke baad poora. Bounds renderer se main ko gaye ya nahi, ye bhi naapo.
  const stage = S.stageSize();
  let guestH = 20;
  let boundsSent = null, boundsRefreshed = false, zoomSet = null;
  renderer.win.handoff.viewBounds = async (rect) => { boundsSent = rect; return { ok: true, bounds: rect }; };
  renderer.win.handoff.viewRefreshBounds = async () => { boundsRefreshed = true; guestH = stage.height; return { ok: true }; };
  renderer.win.handoff.viewSetZoom = async (_id, factor) => { zoomSet = factor; return { ok: true, zoom: factor }; };
  renderer.win.handoff.viewExec = async (_id, script) => {
    if (script.includes("dispatchEvent")) return { ok: true };
    return { innerWidth: stage.width, innerHeight: guestH, dpr: 1 };
  };
  S.pages.set("qa-acc", { kind: "view" });
  const afterFix = await S.checkGuestViewport({ id: "qa-acc", name: "QA" }, true);
  check("Aadha page khud poora hua", afterFix && afterFix.innerHeight === stage.height, JSON.stringify(afterFix));
  check("Stage bounds main ko gaye", !!boundsSent && boundsSent.width === stage.width && boundsSent.height === stage.height,
    JSON.stringify(boundsSent));
  check("Bounds refresh hua", boundsRefreshed === true);
  check("Aadha page log me aaya", S.getActivity().some((a) => a.msg.includes("aadha khula tha")));
  // Bounds se bhi poora na ho to zoom 0.6 fallback.
  guestH = 20;
  renderer.win.handoff.viewRefreshBounds = async () => ({ ok: true }); // is baar theek nahi hota
  S.zoomById["qa-acc"] = 1;
  await S.checkGuestViewport({ id: "qa-acc", name: "QA" }, true);
  check("Phir bhi aadha to zoom 60% fallback", zoomSet === 0.6 && S.zoomById["qa-acc"] === 0.6, "zoom=" + zoomSet);
  check("Zoom step/clamp sahi", S.stepZoomLocal(1, -1) === 0.9 && S.stepZoomLocal(0.4, -1) === 0.4 &&
    S.stepZoomLocal(1.6, 1) === 1.6 && S.clampZoomLocal(0) === 1);

  renderer.close(); src.window.close(); tgt.window.close();
  assert.strictEqual(fail, 0, `${fail} simulation check fail hue`);
  assert.ok(pass >= 26, `sirf ${pass} check chale`);
});
