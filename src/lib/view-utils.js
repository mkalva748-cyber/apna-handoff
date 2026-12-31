// WebContentsView ke bounds/zoom ka saaf hisaab — yahan tested hai,
// main process sirf inhe lagata hai. Galat bounds aaye to page aadha
// khulta hai, isliye har value clamp hoti hai.

const ZOOM_MIN = 0.4;
const ZOOM_MAX = 1.6;
const ZOOM_STEP = 0.1;

function clampZoom(factor) {
  const n = Number(factor);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(n * 100) / 100));
}

// +1 = bada, -1 = chhota. 0.6 par page chhota hokar poora dikhta hai.
function stepZoom(current, direction) {
  const dir = direction < 0 ? -1 : 1;
  return clampZoom(clampZoom(current) + dir * ZOOM_STEP);
}

// Renderer se aaya stage rect -> window ke andar pakke bounds.
// winSize = window ka content size. Bounds window se bahar kabhi nahi.
function sanitizeBounds(rect, winSize) {
  const W = Math.max(0, Math.round(Number(winSize?.width) || 0));
  const H = Math.max(0, Math.round(Number(winSize?.height) || 0));
  let x = Math.round(Number(rect?.x) || 0);
  let y = Math.round(Number(rect?.y) || 0);
  let width = Math.round(Number(rect?.width) || 0);
  let height = Math.round(Number(rect?.height) || 0);
  if (width <= 0 || height <= 0 || W <= 0 || H <= 0) return null;
  x = Math.min(Math.max(0, x), Math.max(0, W - 50));
  y = Math.min(Math.max(0, y), Math.max(0, H - 50));
  width = Math.min(width, W - x);
  height = Math.min(height, H - y);
  if (width < 50 || height < 50) return null;
  return { x, y, width, height };
}

// Guest viewport jagah se bahut chhota hai? (aadha page wala bug)
function viewportTooSmall(vp, bounds) {
  if (!vp || !bounds) return false;
  return vp.innerHeight < bounds.height * 0.6 || vp.innerWidth < bounds.width * 0.6;
}

module.exports = { ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, clampZoom, stepZoom, sanitizeBounds, viewportTooSmall };
