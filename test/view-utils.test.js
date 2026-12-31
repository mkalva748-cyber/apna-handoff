// WebContentsView bounds/zoom ka hisaab — galat bounds = aadha page.
const { test } = require("node:test");
const assert = require("node:assert");
const { clampZoom, stepZoom, sanitizeBounds, viewportTooSmall } =
  require("../src/lib/view-utils");

test("sanitizeBounds: stage rect window ke andar pakka", () => {
  assert.deepStrictEqual(
    sanitizeBounds({ x: 320, y: 0, width: 900, height: 950 }, { width: 1600, height: 950 }),
    { x: 320, y: 0, width: 900, height: 950 });
  // Window se bahar ja raha rect clamp ho jata hai.
  assert.deepStrictEqual(
    sanitizeBounds({ x: 1400, y: 900, width: 900, height: 900 }, { width: 1600, height: 950 }),
    { x: 1400, y: 900, width: 200, height: 50 });
  // Float aaye to round.
  assert.deepStrictEqual(
    sanitizeBounds({ x: 319.6, y: 0.2, width: 900.4, height: 949.6 }, { width: 1600, height: 950 }),
    { x: 320, y: 0, width: 900, height: 950 });
});

test("sanitizeBounds: kharab rect par null (purane bounds bane rahen)", () => {
  assert.strictEqual(sanitizeBounds(null, { width: 1600, height: 950 }), null);
  assert.strictEqual(sanitizeBounds({ x: 0, y: 0, width: 0, height: 900 }, { width: 1600, height: 950 }), null);
  assert.strictEqual(sanitizeBounds({ x: 0, y: 0, width: 900, height: 900 }, { width: 0, height: 0 }), null);
  assert.strictEqual(sanitizeBounds({ x: "a", y: 0, width: "b", height: 900 }, { width: 1600, height: 950 }), null);
});

test("zoom clamp/step: 0.4 se 1.6 ke beech, 0.1 ke step", () => {
  assert.strictEqual(clampZoom(1), 1);
  assert.strictEqual(clampZoom(0.6), 0.6);
  assert.strictEqual(clampZoom(0), 1);
  assert.strictEqual(clampZoom("kuch"), 1);
  assert.strictEqual(clampZoom(5), 1.6);
  assert.strictEqual(clampZoom(0.1), 0.4);
  assert.strictEqual(stepZoom(1, -1), 0.9);
  assert.strictEqual(stepZoom(0.7, -1), 0.6);
  assert.strictEqual(stepZoom(0.4, -1), 0.4);
  assert.strictEqual(stepZoom(1.6, 1), 1.6);
});

test("viewportTooSmall: aadha page pehchana jata hai", () => {
  const bounds = { x: 320, y: 0, width: 900, height: 950 };
  assert.strictEqual(viewportTooSmall({ innerWidth: 900, innerHeight: 200 }, bounds), true);
  assert.strictEqual(viewportTooSmall({ innerWidth: 300, innerHeight: 950 }, bounds), true);
  assert.strictEqual(viewportTooSmall({ innerWidth: 900, innerHeight: 950 }, bounds), false);
  // Zoom 0.6 par guest bada dikhta hai (inner size badhta hai) — theek mana jayega.
  assert.strictEqual(viewportTooSmall({ innerWidth: 1500, innerHeight: 1583 }, bounds), false);
  assert.strictEqual(viewportTooSmall(null, bounds), false);
});
