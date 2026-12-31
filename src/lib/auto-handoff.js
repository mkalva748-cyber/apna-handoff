// Auto handoff ka dimag — pure logic, koi Electron/DOM nahi, isliye test hota hai.
// Kaam: limit message pehchanna, usage text nikaalna, chat messages se
// sirf last-video ka package banana, agla account chunna.
// Koi cookie/password/proxy/limit-bypass nahi — sirf user ke apne
// accounts ke beech uska khud ka kaam le jana hai.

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
  const free = list.filter((a) => a.id !== sourceId && statusById?.[a.id]?.state !== "limit");
  // Pehle pakka OK wala, phir unknown (login page par atka ho sakta hai).
  return free.find((a) => statusById?.[a.id]?.state === "ok") || free[0] || null;
}

function clip(text, max) {
  const t = String(text ?? "").trim();
  return t.length > max ? t.slice(0, max) + "\n…(aage ka hissa kata gaya)" : t;
}

// ---- v3: saaf extraction ----
// Asli test me package me purani baatein, "You:"/"Muse:"/"See more" kachra
// gaya aur photo attach hi nahi hui. Neeche wala hissa wahi theek karta hai:
// role text ke prefix se bhi pehchano, UI kachra saaf karo, limit se peeche
// jaakar sirf last video wala hissa rakho, package chhota aur hisso me baanto.

const UI_JUNK_LINES = [
  /^see (more|less)$/i,
  /^show (more|less)$/i,
  /^upgrade( now)?$/i,
  /^(copy|share|edit|retry|regenerate|like|dislike)$/i,
  /^\d{1,2}:\d{2}\s*(am|pm)?$/i,
  /^(today|yesterday|aaj|kal)$/i,
];

function cleanMessageText(raw) {
  let text = String(raw ?? "").replace(/\r\n?/g, "\n");
  // Role prefix ("You:" / "Muse:" / "Assistant:") hatao — role alag se milta hai.
  text = text.replace(/^\s*(you|user|me|maine kaha)\s*:\s*/i, "");
  text = text.replace(/^\s*(muse|assistant|ai|model)\s*:\s*/i, "");
  const lines = text.split("\n").map((l) => l.trimEnd());
  const kept = [];
  for (const line of lines) {
    const t = line.trim();
    if (UI_JUNK_LINES.some((re) => re.test(t))) continue;
    // File-card ki aakhiri do line ("Ganganagar script" / "TXT") kachra hai.
    if (/^(txt|md|pdf|docx?|mp3|mp4|jpe?g|png)$/i.test(t)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function inferRole(msg) {
  if (msg?.role === "user" || msg?.role === "assistant") return msg.role;
  const raw = String(msg?.text ?? msg?.content ?? "").trim();
  if (/^(you|user|me|maine kaha)\s*:/i.test(raw)) return "user";
  if (/^(muse|assistant|ai|model)\s*:/i.test(raw)) return "assistant";
  return "chat";
}

const VIDEO_INSTRUCTION_PATTERNS = [
  /\b(video|reel|clip|short)\b[^\n]{0,60}\b(bna|bana|banao|banwa|banana|create|make|kar de|kardo|chahiye|start|shuru)\b/i,
  /\b(bna|bana|banao|banwa|create|make)\b[^\n]{0,40}\b(video|reel|clip|short)\b/i,
  /\b(nayi|new|dusri|ek aur|next)\b[^\n]{0,30}\b(video|reel)\b/i,
  /\[video start\]/i,
];

function isVideoInstruction(m) {
  if (detectLimit(m.text).hit) return false; // limit message khud boundary nahi
  if (!VIDEO_INSTRUCTION_PATTERNS.some((re) => re.test(m.text))) return false;
  if (m.role === "user") return true;
  // Asli page par role na mile to chhota instruction-jaisa message bhi
  // boundary hai (lamba assistant plan/script boundary nahi banta).
  return m.role === "chat" && m.text.length <= 220;
}

const SCRIPT_PATTERNS = [
  /\bscript\b/i, /\bprompt\b/i, /\bscene\s*\d/i, /\bdialogue\b/i,
  /\bvoiceover\b/i, /\bshot\s*\d/i,
];
function isScriptMessage(m) {
  return m.role !== "user" && m.text.length >= 120 &&
    SCRIPT_PATTERNS.some((re) => re.test(m.text));
}

/**
 * Messages saaf karke sirf last video wala hissa nikalo.
 * Limit message se peeche jao: user ka woh pehla instruction jahan se
 * ye video shuru hui, wahan se shuru karo, usse pehle ki baatein kaato.
 * Limit ke baad ka script/status bhi rakho (script aksar limit ke baad banta hai).
 */
function extractLastVideo(rawMessages) {
  const seen = new Set();
  const all = (Array.isArray(rawMessages) ? rawMessages : [])
    .map((m) => ({ role: inferRole(m), text: cleanMessageText(m?.text ?? m?.content ?? "") }))
    .filter((m) => {
      if (!m.text || m.text.includes(PACKAGE_MARKER)) return false;
      if (seen.has(m.text)) return false;
      seen.add(m.text);
      return true;
    });

  let limitIndex = -1;
  for (let i = all.length - 1; i >= 0; i--) {
    if (detectLimit(all[i].text).hit) { limitIndex = i; break; }
  }
  const beforeLimitEnd = limitIndex >= 0 ? limitIndex : all.length;

  let start = -1;
  // Pehle user ka instruction; role na mile tabhi chat wala chhota instruction.
  for (let i = beforeLimitEnd - 1; i >= 0; i--) {
    if (all[i].role === "user" && isVideoInstruction(all[i])) { start = i; break; }
  }
  if (start < 0) {
    for (let i = beforeLimitEnd - 1; i >= 0; i--) {
      if (isVideoInstruction(all[i])) { start = i; break; }
    }
  }
  const boundaryFound = start >= 0;
  if (!boundaryFound) {
    // Video instruction na mile to limit se pehle ke aakhiri user message se lo.
    for (let i = beforeLimitEnd - 1; i >= 0; i--) {
      if (all[i].role === "user") { start = i; break; }
    }
  }
  if (start < 0) start = Math.max(0, all.length - 10);

  const picked = all.slice(start).filter((m, i) => start + i !== limitIndex);
  return {
    messages: picked,
    startIndex: start,
    excludedCount: start,
    boundaryFound,
    limitIndex,
    limitText: limitIndex >= 0 ? all[limitIndex].text : null,
  };
}

/**
 * Chat messages + attach hui files se saaf, chhota auto package.
 * Hisse: Topic / Mere instructions / Changes / Script / Plan / Kahan ruki /
 * Attach hui files. Purani chat aur UI kachra bahar.
 */
function buildAutoPackage(input = {}) {
  const seg = extractLastVideo(input.messages);
  const picked = seg.messages;

  const userMsgs = picked.filter((m) => m.role === "user");
  const firstInstruction = userMsgs[0]?.text || "";
  const changeMsgs = userMsgs.slice(1);
  const scriptMsgs = picked.filter(isScriptMessage);
  const planMsgs = picked.filter(
    (m) => m.role !== "user" && !isScriptMessage(m) &&
      // Limit ke baad wala status plan nahi hai, wo "kahan ruki" me jayega.
      !/limit[^\n]{0,40}(lagi|aa gayi|reset)/i.test(m.text.slice(0, 300)) &&
      !/dusre (muse )?account par[^\n]{0,60}paste/i.test(m.text.slice(0, 200))
  );
  const statusMsg = picked.find(
    (m) => m.role !== "user" && !isScriptMessage(m) &&
      /limit[^\n]{0,40}(lagi|aa gayi|reset)/i.test(m.text.slice(0, 300))
  );

  const images = (Array.isArray(input.images) ? input.images : [])
    .filter((im) => im && typeof im.url === "string" && /^https?:\/\//i.test(im.url))
    .slice(0, 12)
    .map((im) => ({ url: im.url, alt: clip(im.alt || "", 120) }));
  const attachedFiles = (Array.isArray(input.attachedFiles) ? input.attachedFiles : [])
    .map((f) => (typeof f === "string" ? f : f?.name)).filter(Boolean).slice(0, 20);
  const failedFiles = (Array.isArray(input.failedFiles) ? input.failedFiles : [])
    .map((f) => (typeof f === "string" ? f : f?.name)).filter(Boolean).slice(0, 20);
  const extractedFiles = (Array.isArray(input.files) ? input.files : [])
    .map((f) => (typeof f === "string" ? f : f?.name)).filter(Boolean).slice(0, 20);

  const sourceName = clip(input.sourceAccountName || "dusra account", 60);
  const lines = [
    PACKAGE_MARKER,
    `Bhai, main "${sourceName}" account me ek video bana raha tha, wahan limit aa gayi.`,
    "Neeche SIRF usi last video ka kaam hai. Ise padh kar wahi video aage poori karo.",
    "Character aur voice attach ki gayi reference photo / voice sample jaisi hi rakho.",
    "Video beech se resume nahi hogi, nayi banegi — par scene wahi se aage badhao jahan ruka tha.",
  ];

  if (firstInstruction) {
    lines.push("", "== VIDEO KA TOPIC / MERA PEHLA INSTRUCTION ==", clip(firstInstruction, 600));
  }
  if (changeMsgs.length) {
    lines.push("", "== BEECH ME BOLE GAYE CHANGES / EXTRA BAATEIN ==");
    for (const m of changeMsgs) lines.push("- " + clip(m.text, 800));
  }
  if (scriptMsgs.length) {
    lines.push("", "== SCRIPT / PROMPT (poora) ==");
    for (const m of scriptMsgs.slice(0, 2)) lines.push(clip(m.text, 6000));
  }
  if (planMsgs.length) {
    lines.push("", "== JO PLAN BANA THA ==", clip(planMsgs.map((m) => m.text).join("\n\n"), 2500));
  }

  lines.push("", "== VIDEO KAHAN RUKI ==");
  lines.push("Video bante-bante weekly video limit aa gayi, isliye video wahan nahi ban payi.");
  if (statusMsg) lines.push(clip(statusMsg.text.split("\n").slice(0, 3).join("\n"), 500));

  lines.push("", "== SAATH ATTACH KI GAYI FILES ==");
  if (attachedFiles.length) {
    for (const name of attachedFiles) lines.push(`- ${name} (is message ke saath attach hai)`);
    lines.push("Inhi files ko character / voice / last frame ka reference rakho.");
  }
  if (failedFiles.length) {
    for (const name of failedFiles) {
      lines.push(`- ${name} (attach nahi ho payi — user package folder se haath se attach karega)`);
    }
  }
  if (!attachedFiles.length && !failedFiles.length) {
    if (extractedFiles.length) {
      for (const name of extractedFiles) lines.push(`- ${name} (package folder me hai)`);
    } else if (images.length) {
      images.forEach((im, i) => {
        lines.push(`- Photo ${i + 1}${im.alt ? ` (${im.alt})` : ""}: ${im.url}`);
      });
      lines.push("Photo attach na dikhe to user wahi photo haath se attach karega.");
    } else {
      lines.push("Chat se koi reference photo / video / audio apne aap nahi mila.");
      lines.push("User character wali photo / voice sample haath se attach karega — wahi character, wahi voice rakhni hai.");
    }
  }

  lines.push(
    "",
    "== AAGE KYA KARNA HAI ==",
    "Upar wale instruction, changes aur script ke hisaab se wahi video poori banao. Kuch samajh na aaye to ek sawaal poochho, warna seedha kaam shuru karo."
  );

  // Package ke andar asli system limit jumla na rahe, warna dusre account
  // me package khud limit samajh kar dobara trigger ho sakta hai.
  const safeText = lines.join("\n")
    .replace(/you(?:'ve| have) reached your weekly video generation limit/gi, "weekly video limit aa gayi")
    .replace(/weekly video generation limit/gi, "weekly video limit");
  return {
    text: clip(safeText, 24000),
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
      files: extractedFiles,
      attachedFiles,
      failedFiles,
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
  cleanMessageText,
  inferRole,
  extractLastVideo,
};
