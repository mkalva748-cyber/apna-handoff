const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildManualPackage, segmentLastVideo } = require("../src/lib/package-text");

test("manual package: saare hisse text me aate hain", () => {
  const pkg = buildManualPackage({
    topic: "papa-baby jalebi reel",
    instructions: "Wahi character, neeli shirt, Hinglish voice",
    changes: "Awaaz dheere karo, scene bazaar wala rakho",
    scriptWorkflow: "Scene 1: dukaan. Scene 2: jalebi.",
    stoppedAt: "Limit aa gayi, video aadhi bani",
    nextStep: "Scene 2 se aage poora karo",
    files: {
      referenceImages: [{ name: "character.jpg", path: "C:/x/character.jpg" }],
      voiceSamples: [{ name: "voice.mp3", path: "C:/x/voice.mp3" }],
      stoppedVideo: [{ name: "ruki.mp4", path: "C:/x/ruki.mp4" }],
      lastFrame: [{ name: "last-frame.jpg", path: "C:/x/last-frame.jpg" }],
    },
  });
  assert.match(pkg.text, /papa-baby jalebi reel/);
  assert.match(pkg.text, /Wahi character/);
  assert.match(pkg.text, /Awaaz dheere karo/);
  assert.match(pkg.text, /Scene 1: dukaan/);
  assert.match(pkg.text, /character\.jpg \(attach karni hai\)/);
  assert.match(pkg.text, /voice\.mp3/);
  assert.match(pkg.text, /ruki\.mp4/);
  assert.match(pkg.text, /last-frame\.jpg/);
  assert.match(pkg.text, /Limit aa gayi/);
  assert.match(pkg.text, /Scene 2 se aage/);
});

test("auto-send band hai, nayi chat target hai", () => {
  const pkg = buildManualPackage({ topic: "x" });
  assert.equal(pkg.manifest.autoSend, false);
  assert.equal(pkg.manifest.target.newChat, true);
});

test("khali fields par bhi text banta hai, default next step aata hai", () => {
  const pkg = buildManualPackage({});
  assert.match(pkg.text, /AAGE KYA KARNA HAI/);
  assert.match(pkg.text, /wahi character, wahi voice/);
  assert.doesNotMatch(pkg.text, /SAATH ATTACH/);
});

test("ek hi file do baar chuni to ek baar aati hai", () => {
  const pkg = buildManualPackage({
    files: {
      referenceImages: [
        { name: "a.jpg", path: "C:/x/a.jpg" },
        { name: "a.jpg", path: "C:/x/a.jpg" },
      ],
    },
  });
  assert.equal(pkg.manifest.files.referenceImages.length, 1);
  assert.equal((pkg.text.match(/a\.jpg/g) || []).length, 1);
});

test("segmentLastVideo: sirf last video wala hissa", () => {
  const messages = [
    { role: "user", content: "Nayi video banao, topic: purani wali" },
    { role: "assistant", content: "Ban gayi" },
    { role: "user", content: "Ek aur video banao, topic: jalebi" },
    { role: "user", content: "Awaaz aisi karo" },
  ];
  const seg = segmentLastVideo(messages);
  assert.equal(seg.boundaryFound, true);
  assert.equal(seg.excludedCount, 2);
  assert.equal(seg.messages.length, 2);
  assert.match(seg.messages[0].content, /jalebi/);
});

test("segmentLastVideo: boundary na mile to flag false", () => {
  const seg = segmentLastVideo([{ role: "user", content: "hello" }]);
  assert.equal(seg.boundaryFound, false);
  assert.equal(seg.messages.length, 1);
});
