// Package text builder — hamara apna code, koi dependency nahi.
// Manual v1: user fields bharta hai, ye ready Hinglish handoff text banata hai.
// Auto-read baad me judega to segmentLastVideo/buildPackageFromMessages
// (neeche, tested package-builder se adapt kiya) wahi kaam karega.
// Auto-send hamesha OFF: Send user khud dabayega.

const FILE_GROUPS = [
  ["referenceImages", "REFERENCE IMAGES"],
  ["voiceSamples", "VOICE SAMPLE"],
  ["stoppedVideo", "RUKI HUI VIDEO"],
  ["lastFrame", "LAST FRAME"],
  ["otherFiles", "AAUR FILES"],
];

function clean(v) {
  return String(v ?? "").trim();
}

function fileName(f) {
  return clean(f?.name) || "(bina naam file)";
}

function normalizeFiles(files) {
  const out = {};
  for (const [key] of FILE_GROUPS) {
    const list = Array.isArray(files?.[key]) ? files[key] : [];
    const seen = new Set();
    out[key] = [];
    for (const f of list) {
      const name = fileName(f);
      const dedupeKey = `${name}|${clean(f?.path)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out[key].push({ name, path: f?.path ?? null, size: f?.size ?? null });
    }
  }
  return out;
}

/**
 * Manual package: form fields + grouped files -> handoff text + manifest data.
 * Sirf last video ka kaam jaata hai, kyunki user wahi bharta hai.
 */
function buildManualPackage(input = {}) {
  const topic = clean(input.topic);
  const instructions = clean(input.instructions);
  const changes = clean(input.changes);
  const scriptWorkflow = clean(input.scriptWorkflow);
  const stoppedAt = clean(input.stoppedAt);
  const nextStep = clean(input.nextStep) ||
    "Isi video ko poora karo — wahi character, wahi voice, wahi scene aage badhao.";
  const files = normalizeFiles(input.files);

  const lines = [
    "Bhai, main ek video bana raha tha, dusre account me limit aa gayi.",
    "Neeche SIRF usi last video ka poora kaam hai. Ise padh kar wahi video aage poori karo.",
    "Character aur voice bilkul reference photo / voice sample jaisi rakho.",
    "Video beech se resume nahi hogi, nayi banegi — par scene wahi se aage badhao jahan ruka tha.",
  ];
  if (topic) lines.push("", "== VIDEO KA TOPIC ==", topic);
  if (instructions) {
    lines.push("", "== IS VIDEO KE LIYE JO KUCH BHI BATAYA GAYA (sab, ek bhi chhoote nahi) ==", instructions);
  }
  if (changes) {
    lines.push("", "== BEECH ME JO CHANGES / CORRECTIONS BOLE GAYE ==", changes);
  }
  if (scriptWorkflow) {
    lines.push("", "== SCRIPT / WORKFLOW ==", scriptWorkflow);
  }
  const att = [];
  for (const [key, title] of FILE_GROUPS) {
    if (!files[key].length) continue;
    att.push(`${title}:`, ...files[key].map((f) => `- ${f.name} (attach karni hai)`));
  }
  if (att.length) lines.push("", "== SAATH ATTACH KI GAYI FILES ==", ...att);
  if (stoppedAt) {
    lines.push("", "== VIDEO KAHAN RUKI / KYA DIKKAT AAYI ==", stoppedAt);
  }
  lines.push("", "== AAGE KYA KARNA HAI ==", nextStep);

  return {
    text: lines.join("\n"),
    manifest: {
      createdAt: new Date().toISOString(),
      topic: topic || null,
      autoSend: false,
      target: { newChat: true },
      files,
    },
  };
}

// ---- Auto-read ke liye taiyaar hissa (v1 me UI se juda nahi hai) ----

const VIDEO_START_PATTERNS = [
  /\[video start\]/i,
  /\b(nayi|new|dusri|ek aur|next)\b[^\n]{0,30}\bvideo\b/i,
  /\bvideo\b[^\n]{0,30}\b(bana|banao|banana|start|shuru)\b/i,
  /\btopic\s*:/i,
];

function textOf(msg) {
  return String(msg?.content ?? msg?.text ?? "").trim();
}

function isVideoStart(msg) {
  if (msg?.videoStart === true) return true;
  if (msg?.role !== "user") return false;
  return VIDEO_START_PATTERNS.some((re) => re.test(textOf(msg)));
}

function segmentLastVideo(messages, options = {}) {
  const list = Array.isArray(messages) ? messages : [];
  let start = -1;
  if (Number.isInteger(options.startIndex)) {
    start = Math.max(0, Math.min(options.startIndex, list.length));
  } else if (options.startMessageId != null) {
    start = list.findIndex((m) => m?.id === options.startMessageId);
  }
  if (start < 0) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (isVideoStart(list[i])) { start = i; break; }
    }
  }
  const boundaryFound = start >= 0;
  if (!boundaryFound) start = 0;
  return { messages: list.slice(start), startIndex: start, excludedCount: start, boundaryFound };
}

module.exports = { buildManualPackage, segmentLastVideo, normalizeFiles, FILE_GROUPS };
