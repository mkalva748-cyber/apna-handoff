const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  detectLimit, extractUsage, chooseTarget, buildAutoPackage, PACKAGE_MARKER,
} = require("../src/lib/auto-handoff");

test("video limit message pehchana jata hai", () => {
  const d = detectLimit("Ban raha hai bhai\nYou've reached your weekly video generation limit. Upgrade now to create more videos.\nUpgrade");
  assert.equal(d.hit, true);
  assert.equal(d.kind, "video-limit");
  assert.ok(d.signature);
});

test("usage / rate limit bhi pehchana jata hai", () => {
  assert.equal(detectLimit("You have reached your usage limit.").kind, "usage-limit");
  assert.equal(detectLimit("Rate limit exceeded, try again later").kind, "rate-limit");
});

test("user ki apni baat par trigger nahi hota", () => {
  assert.equal(detectLimit("bhai limit aa gayi hai, dusre account me bhej de").hit, false);
  assert.equal(detectLimit("video banao, limit ka dhyaan rakhna").hit, false);
  assert.equal(detectLimit("").hit, false);
});

test("paste hua package khud trigger nahi karta", () => {
  const pkg = buildAutoPackage({
    sourceAccountName: "Muse 1",
    messages: [{ role: "user", text: "Nayi video banao topic jalebi" }],
  });
  assert.equal(detectLimit(pkg.text).hit, false);
});

test("usage text page se hi uthata hai, number nahi banata", () => {
  const u = extractUsage("Kuch baat\n72% used this week\nLimit resets on Monday\nAaur baat");
  assert.deepEqual(u, ["72% used this week", "Limit resets on Monday"]);
  assert.deepEqual(extractUsage("koi usage nahi yahan"), []);
});

test("chooseTarget: limit wala chhod kar agla account", () => {
  const accounts = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const status = { a: { state: "limit" }, b: { state: "limit" }, c: { state: "ok" } };
  assert.equal(chooseTarget(accounts, status, "a").id, "c");
  assert.equal(chooseTarget(accounts, { b: { state: "limit" }, c: { state: "limit" } }, "a"), null);
  assert.equal(chooseTarget([{ id: "a" }], {}, "a"), null);
});

test("auto package: sirf last video, purani chat bahar", () => {
  const pkg = buildAutoPackage({
    sourceAccountName: "Muse 1",
    limitKind: "video-limit",
    messages: [
      { role: "user", text: "Nayi video banao topic purani" },
      { role: "assistant", text: "Ban gayi purani" },
      { role: "user", text: "Ek aur video banao, topic jalebi reel, wahi character" },
      { role: "user", text: "Awaaz dheere karo" },
      { role: "assistant", text: "Script taiyaar hai Scene 1 dukaan" },
    ],
    images: [{ url: "https://example.com/character.jpg", alt: "character" }],
  });
  assert.match(pkg.text, new RegExp(PACKAGE_MARKER.replace(/[[\]]/g, "\\$&")));
  assert.match(pkg.text, /jalebi reel/);
  assert.match(pkg.text, /Awaaz dheere karo/);
  assert.match(pkg.text, /Scene 1 dukaan/);
  assert.doesNotMatch(pkg.text, /topic purani/);
  assert.match(pkg.text, /example\.com\/character\.jpg/);
  assert.equal(pkg.manifest.auto, true);
  assert.equal(pkg.manifest.boundaryFound, true);
  assert.equal(pkg.manifest.excludedCount, 2);
});

test("auto package: photo na mile to manually attach saaf likhta hai", () => {
  const pkg = buildAutoPackage({ messages: [{ role: "user", text: "video banao" }] });
  assert.match(pkg.text, /haath se attach/);
  assert.equal(pkg.manifest.autoSend, true);
  const off = buildAutoPackage({ messages: [], autoSend: false });
  assert.equal(off.manifest.autoSend, false);
});

// ---- v3: asli test wali khaamiyan ----
const { cleanMessageText, extractLastVideo } = require("../src/lib/auto-handoff");

const REAL_LIKE = [
  { role: "chat", text: "Cafe G13 ko aaj DM bhejta hoon, jawab aaye to photo bhej dunga\nTeeno ko aaj DM bhej diya" },
  { role: "chat", text: "Bhai, 31 Dec hai — ek ready-to-post New Year greeting bana di hai. Caption tayyar hai." },
  { role: "chat", text: "Greeting caption\nMD" },
  { role: "chat", text: "Greeting sahi hai, aaj Story/post par laga dunga\nText badal kar do" },
  { role: "chat", text: "You:\n\nbhai video bna kar de aaj ganganagar ke famous jagah par" },
  { role: "chat", text: "Bana raha hoon bhai — station par New Year reel. Gulabo Bhabhi pink saree me aur bada Muse gudda barabar me hoga." },
  { role: "chat", text: "Muse:\n\nYou've reached your weekly video generation limit. Upgrade now to create more videos.\n\nUpgrade" },
  { role: "chat", text: "Bhai, sach ye hai ki video yahan nahi ban paya — weekly video limit ab bhi lagi hai." },
  { role: "chat", text: "GANGANAGAR NEW YEAR REEL — POORI SCRIPT/PROMPT (25 second, vertical 9:16)\nScene 1 — Station board ke saamne dono aayein.\nGulabo: \"Ganganagar walo, Happy New Year!\"\nScene 2 — Dono haath hilayein.\nGanganagar New Year script\nTXT" },
  { role: "chat", text: "Do raaste hain: is script ko dusre Muse account par paste karke video banwa lo." },
  { role: "user", text: "See more" },
];

test("v3: purani baatein kat gayi, sirf last video raha", () => {
  const pkg = buildAutoPackage({ sourceAccountName: "Muse 2", messages: REAL_LIKE });
  assert.doesNotMatch(pkg.text, /Cafe G13/);
  assert.doesNotMatch(pkg.text, /greeting/i);
  assert.doesNotMatch(pkg.text, /DM bhej/);
  assert.match(pkg.text, /video bna kar de/);
  assert.equal(pkg.manifest.boundaryFound, true);
  assert.ok(pkg.manifest.excludedCount >= 4);
});

test("v3: UI kachra saaf — You:/Muse:/See more/Upgrade/file-card nahi", () => {
  const pkg = buildAutoPackage({ messages: REAL_LIKE });
  assert.doesNotMatch(pkg.text, /^You:/m);
  assert.doesNotMatch(pkg.text, /^Muse:/m);
  assert.doesNotMatch(pkg.text, /See more/);
  assert.doesNotMatch(pkg.text, /\[CHAT\]|\[MAINE KAHA\]/);
  assert.doesNotMatch(pkg.text, /\nTXT\b/);
  assert.equal(cleanMessageText("You:\n\nbhai video banao\nSee more"), "bhai video banao");
});

test("v3: script poora raha, hisse alag-alag hain", () => {
  const pkg = buildAutoPackage({ messages: REAL_LIKE });
  assert.match(pkg.text, /== VIDEO KA TOPIC/);
  assert.match(pkg.text, /== SCRIPT \/ PROMPT \(poora\) ==/);
  assert.match(pkg.text, /Scene 1/);
  assert.match(pkg.text, /Scene 2/);
  assert.match(pkg.text, /== VIDEO KAHAN RUKI ==/);
  assert.match(pkg.text, /== SAATH ATTACH KI GAYI FILES ==/);
  // Package khud limit trigger na kare
  assert.equal(detectLimit(pkg.text).hit, false);
});

test("v3: attach hui aur fail hui files text me likhi jati hain", () => {
  const pkg = buildAutoPackage({
    messages: REAL_LIKE,
    files: [{ name: "reference-1.jpg" }, { name: "last-frame-1.jpg" }, { name: "voice-sample-1.mp3" }],
    attachedFiles: ["reference-1.jpg", "last-frame-1.jpg"],
    failedFiles: ["voice-sample-1.mp3"],
  });
  assert.match(pkg.text, /reference-1\.jpg \(is message ke saath attach hai\)/);
  assert.match(pkg.text, /last-frame-1\.jpg \(is message ke saath attach hai\)/);
  assert.match(pkg.text, /voice-sample-1\.mp3 \(attach nahi ho payi/);
  assert.deepEqual(pkg.manifest.attachedFiles, ["reference-1.jpg", "last-frame-1.jpg"]);
});

test("v3: changes alag hisse me, pehla instruction topic me", () => {
  const pkg = buildAutoPackage({
    messages: [
      { role: "user", text: "purani baat, dukaan ka naam batao" },
      { role: "user", text: "bhai ek video banao jalebi wali dukaan par" },
      { role: "assistant", text: "Plan bana raha hu, character wahi rahega, scene dukaan ke saamne hoga aur voice dheere hogi, script jald dunga." },
      { role: "user", text: "awaaz aur dheere karo, gudda barabar me rakho" },
      { role: "chat", text: "You've reached your weekly video generation limit. Upgrade" },
    ],
  });
  assert.doesNotMatch(pkg.text, /dukaan ka naam batao/);
  assert.match(pkg.text, /jalebi wali dukaan/);
  assert.match(pkg.text, /== BEECH ME BOLE GAYE CHANGES/);
  assert.match(pkg.text, /awaaz aur dheere karo/);
});

test("v3: extractLastVideo limit ke baad ka script rakhta hai", () => {
  const seg = extractLastVideo(REAL_LIKE);
  assert.ok(seg.messages.some((m) => /SCRIPT\/PROMPT/.test(m.text)));
  assert.ok(!seg.messages.some((m) => /Cafe/.test(m.text)));
  assert.ok(seg.limitText && /weekly video generation limit/.test(seg.limitText));
});

test("v0.3.4: role na mile to chhota video instruction boundary hai", () => {
  const pkg = buildAutoPackage({ messages: [
    { role: "chat", text: "purani baat cafe wali" },
    { role: "chat", text: "bhai video bna kar de ganganagar par" },
    { role: "chat", text: "You've reached your weekly video generation limit. Upgrade now to create more videos." },
  ]});
  assert.equal(pkg.manifest.boundaryFound, true);
  assert.doesNotMatch(pkg.text, /purani baat/);
  assert.match(pkg.text, /ganganagar par/);
});
