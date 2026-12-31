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
