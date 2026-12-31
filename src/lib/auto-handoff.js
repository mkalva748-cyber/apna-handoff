// Auto handoff ka dimag — pure logic, koi Electron/DOM nahi, isliye test hota hai.
// Kaam: limit message pehchanna, usage text nikaalna, chat messages se
// sirf last-video ka package banana, agla account chunna.
// Koi cookie/password/proxy/limit-bypass nahi — sirf user ke apne
// accounts ke beech uska khud ka kaam le jana hai.

const { segmentLastVideo } = require("./package-text");

// Package ke andar ye nishaan rehta hai taaki dusre account me paste hua
// package khud "limit aa gaya" samajh kar dobara trigger na ho jaye.
const PACKAGE_MARKER = "[APNA-HANDOFF-PACKAGE]";

// Sirf system wale pakke limit jumle. User ki apni baat ("limit aa gayi")
// par trigger nahi hoga.
const LIMIT_PATTERNS = [
  { kind: "video-limit", re: /you(?:'ve| have) reached your weekly video generation limit/i },
  { kind: "video-limit", re: /weekly video generation limit/i },
  { kind: "video-limit", re: /video generation limit (?:reached|hit|exceeded)/i },
  { kind: "usage-limit", re: /you(?:'ve| have) reached your (?:usage|message|daily|weekly|monthly) limit/i },
  { kind: "usage-limit", re: /(?:usage|message) limit (?:reached|hit|exceeded)/i },
  { kind: "usage-limit", re: /reached the (?:maximum|limit) (?:number of|for) (?:messages|requests)/i },
  { kind: "rate-limit", re: /rate limit (?:reached|exceeded|hit)/i },
  { kind: "rate-limit", re: /too many requests[^\n]{0,60}(?:try again|wait)/i },
  { kind: "quota", re: /quota (?:exceeded|reached|exhausted)/i },
  { kind: "usage-limit", re: /out of (?:credits|tokens|messages)[^\n]{0,40}(?:upgrade|reset|try again)/i },
];

function normalize(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Page ke text me limit message hai ya nahi.
 * @returns {{hit:boolean, kind:string|null, snippet:string|null, signature:string|null}}
 */
function detectLimit(pageText) {
  const text = String(pageText ?? "");
  for (const { kind, re } of LIMIT_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const at = m.index ?? 0;
    const snippet = normalize(text.slice(Math.max(0, at - 40), at + m[0].length + 120)).slice(0, 220);
    return {
      hit: true,
      kind,
      snippet,
      // Ek hi limit message baar-baar trigger na kare, isliye signature.
      signature: `${kind}:${normalize(m[0]).toLowerCase()}`,
    };
  }
  return { hit: false, kind: null, snippet: null, signature: null };
}

// Page par dikhne wala asli usage/limit text hi uthao — number khud mat banao.
const USAGE_PATTERNS = [
  /[^\n]{0,60}\b\d{1,3}\s*%\s*(?:used|remaining|left|of)[^\n]{0,60}/i,
  /[^\n]{0,60}\b\d[\d,]*\s*(?:\/|of)\s*\d[\d,]*\s*(?:tokens|credits|messages|videos)[^\n]{0,40}/i,
  /[^\n]{0,60}\b(?:tokens|credits|messages|videos)\s+(?:remaining|left|used)[^\n]{0,60}/i,
  /[^\n]{0,60}\blimit resets?\b[^\n]{0,80}/i,
  /[^\n]{0,60}\bresets?\s+(?:in|on|at)\b[^\n]{0,60}/i,
];

function extractUsage(pageText) {
  const lines = String(pageText ?? "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const found = [];
  for (const line of lines) {
    if (line.length > 160) continue;
    if (USAGE_PATTERNS.some((re) => re.test(line)) && !found.includes(line)) {
      found.push(line);
      if (found.length >= 3) break;
    }
  }
  return found;
}

/**
 * Agla account chuno: source ko chhod kar pehla jo LIMIT par nahi hai.
 * Sab limit par hon to null.
 */
function chooseTarget(accounts, statusById, sourceId) {
  const list = Array.isArray(accounts) ? accounts : [];
  return list.find((a) => a.id !== sourceId && statusById?.[a.id]?.state !== "limit") || null;
}

function clip(text, max) {
  const t = String(text ?? "").trim();
  return t.length > max ? t.slice(0, max) + "\n…(aage ka hissa kata gaya)" : t;
}

/**
 * Chat messages se auto package. Sirf last video wala hissa jaata hai
 * (segmentLastVideo), boundary na mile to aakhiri messages.
 */
function buildAutoPackage(input = {}) {
  const all = (Array.isArray(input.messages) ? input.messages : [])
    .map((m) => ({
      role: ["user", "assistant"].includes(m?.role) ? m.role : "chat",
      text: clip(m?.text ?? m?.content ?? "", 4000),
    }))
    .filter((m) => m.text && !m.text.includes(PACKAGE_MARKER));

  const seg = segmentLastVideo(all.map((m) => ({ role: m.role, content: m.text })));
  let picked = seg.messages.map((m) => ({ role: m.role, text: m.content }));
  if (!seg.boundaryFound && picked.length > 30) picked = picked.slice(-30);
  if (picked.length > 60) picked = picked.slice(-60);

  const images = (Array.isArray(input.images) ? input.images : [])
    .filter((im) => im && typeof im.url === "string" && /^https?:\/\//i.test(im.url))
    .slice(0, 12)
    .map((im) => ({ url: im.url, alt: clip(im.alt || "", 120) }));

  const sourceName = clip(input.sourceAccountName || "dusra account", 60);
  const lines = [
    PACKAGE_MARKER,
    `Bhai, main "${sourceName}" account me ek video bana raha tha, wahan limit aa gayi.`,
    "Neeche SIRF usi last video ki poori chat hai — mere instructions, changes aur script sab isme hai.",
    "Ise padh kar wahi video aage poori karo. Character aur voice reference photo / voice sample jaisi hi rakho.",
    "Video beech se resume nahi hogi, nayi banegi — par scene wahi se aage badhao jahan ruka tha.",
    "",
    "== LAST VIDEO KI CHAT (purani baatein hata di gayi hain) ==",
  ];
  if (picked.length) {
    for (const m of picked) {
      const who = m.role === "user" ? "MAINE KAHA" : m.role === "assistant" ? "MUSE NE KAHA" : "CHAT";
      lines.push("", `[${who}]`, m.text);
    }
  } else {
    lines.push("", "(Chat ka text apne aap nahi uth paya — user khud script bhejega.)");
  }

  if (images.length) {
    lines.push("", "== REFERENCE IMAGES (chat me mili) ==");
    images.forEach((im, i) => {
      lines.push(`- Photo ${i + 1}${im.alt ? ` (${im.alt})` : ""}: ${im.url}`);
    });
    lines.push("Ye photo package folder me download karke rakhi gayi hain.");
    lines.push("Agar photo attach na dikhe to user wahi photo haath se attach karega — character wahi rakhna hai.");
  } else {
    lines.push(
      "",
      "== REFERENCE IMAGES ==",
      "Chat se koi reference photo apne aap nahi mili.",
      "User character wali photo / voice sample haath se attach karega — wahi character, wahi voice rakhni hai."
    );
  }

  lines.push(
    "",
    "== AAGE KYA KARNA HAI ==",
    "Upar wali chat ke hisaab se wahi video poori banao. Kuch samajh na aaye to ek sawaal poochho, warna seedha kaam shuru karo."
  );

  return {
    text: clip(lines.join("\n"), 24000),
    manifest: {
      createdAt: new Date().toISOString(),
      auto: true,
      autoSend: input.autoSend !== false,
      sourceAccount: sourceName,
      limitKind: input.limitKind || null,
      boundaryFound: seg.boundaryFound,
      excludedCount: seg.excludedCount,
      messageCount: picked.length,
      images,
      target: { newChat: true },
    },
  };
}

module.exports = {
  PACKAGE_MARKER,
  LIMIT_PATTERNS,
  detectLimit,
  extractUsage,
  chooseTarget,
  buildAutoPackage,
};
