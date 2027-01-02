import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Loads .env locally without printing or logging any secret values.
 */
function loadEnvSilent() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}

/**
 * Variant-insensitive token normalization for WER comparison on Indian-English / Hinglish / Tenglish.
 */
export function normalizeForWer(token) {
  return token
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/aa/g, "a")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/w/g, "v")
    .replace(/z/g, "j");
}

export function computeVariantInsensitiveWer(refText, hypText) {
  const ref = refText.trim().split(/\s+/).map(normalizeForWer).filter(Boolean);
  const hyp = hypText.trim().split(/\s+/).map(normalizeForWer).filter(Boolean);
  if (ref.length === 0) return { wer: hyp.length === 0 ? 0 : 1, refLen: 0, hypLen: hyp.length, edits: hyp.length };
  const dp = Array.from({ length: ref.length + 1 }, () => new Array(hyp.length + 1).fill(0));
  for (let i = 0; i <= ref.length; i++) dp[i][0] = i;
  for (let j = 0; j <= hyp.length; j++) dp[0][j] = j;
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= hyp.length; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const edits = dp[ref.length][hyp.length];
  return { wer: Number((edits / ref.length).toFixed(4)), refLen: ref.length, hypLen: hyp.length, edits };
}

function measureAudioVolume(wavPath) {
  const res = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-i", wavPath, "-af", "volumedetect", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  return String(res.stderr || "");
}

function parseVolDb(stderr) {
  const mean = /mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/.exec(stderr)?.[1];
  const max = /max_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/.exec(stderr)?.[1];
  return {
    meanDb: mean === "-inf" || !mean ? -100 : Number(mean),
    maxDb: max === "-inf" || !max ? -100 : Number(max),
  };
}

async function callStt({ wavPath, apiKey, mode, languageCode, keyterms = [] }) {
  const t0 = Date.now();
  const form = new FormData();
  form.append("model", "saaras:v4");
  form.append("language_code", languageCode);
  form.append("mode", mode);
  form.append("timestamp_granularity", "word");
  if (keyterms.length > 0) {
    form.append("keyterms", JSON.stringify(keyterms));
  }
  form.append("file", new Blob([fs.readFileSync(wavPath)], { type: "audio/wav" }), path.basename(wavPath));
  const res = await fetch("https://api.sarvam.ai/speech-to-text", {
    method: "POST",
    headers: { "api-subscription-key": apiKey },
    body: form,
  });
  const bodyText = await res.text();
  if (!res.ok) return { ok: false, status: res.status, elapsedMs: Date.now() - t0, error: bodyText.slice(0, 200) };
  const json = JSON.parse(bodyText);
  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    languageCode: json.language_code ?? null,
    transcript: json.transcript ?? "",
    words: Array.isArray(json.words) ? json.words : [],
  };
}

async function callPlannerModel({ model, apiKey, words }) {
  const t0 = Date.now();
  const compact = words
    .slice(0, 120)
    .map((w, i) => `w${i + 1}:${w.text}@${Number(w.start || 0).toFixed(1)}-${Number(w.end || 0).toFixed(1)}`)
    .join(" ");
  const validIds = new Set(words.slice(0, 120).map((_, i) => `w${i + 1}`));
  const sys =
    'Return ONLY raw JSON: {"summary":string,"events":[{"id":string,"type":"zoom"|"graphic"|"cta","anchor":{"kind":"words","sourceWordIds":string[]},"reason":string,"enabled":true,"scale"?:number,"template"?:string,"props"?:object,"ctaKind"?:string}]}. ' +
    "Anchor EVERY event to real word IDs from the transcript. Never invent words or numbers.";
  const res = await fetch("https://api.sarvam.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-subscription-key": apiKey },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 700,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: `Propose 2-4 restrained edits for:\n${compact}` },
      ],
    }),
  });
  const elapsedMs = Date.now() - t0;
  const text = await res.text();
  if (!res.ok) return { model, ok: false, status: res.status, elapsedMs, error: text.slice(0, 180) };
  try {
    const data = JSON.parse(text);
    const content = data.choices?.[0]?.message?.content || "";
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(content);
    const candidate = fenced ? fenced[1].trim() : content.trim();
    const s = candidate.indexOf("{");
    const e = candidate.lastIndexOf("}");
    const parsed = JSON.parse(s >= 0 && e > s ? candidate.slice(s, e + 1) : candidate);
    const events = Array.isArray(parsed.events) ? parsed.events : [];
    let anchored = 0;
    let ungrounded = 0;
    for (const ev of events) {
      const ids = ev?.anchor?.sourceWordIds;
      if (Array.isArray(ids) && ids.length > 0 && ids.every((id) => validIds.has(id))) {
        anchored += 1;
      } else {
        ungrounded += 1;
      }
    }
    return { model, ok: true, elapsedMs, events: events.length, anchored, ungrounded, summary: String(parsed.summary || "").slice(0, 120) };
  } catch (err) {
    return { model, ok: false, elapsedMs, error: `Invalid JSON: ${err.message}` };
  }
}

async function main() {
  loadEnvSilent();
  const apiKey = (process.env.SARVAM_API_KEY || "").trim();
  if (!apiKey) throw new Error("SARVAM_API_KEY missing in .env");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ft-bench3-"));
  const clips = [
    {
      name: "reel-1jan-13s",
      src: ".firsttake-data/projects/proj-20270101120611-56dc59/source.mp4",
      ss: 0,
      dur: 13.6,
      keyterms: ["firsttake", "resume", "experience"],
    },
    {
      name: "take-intro-0-25s",
      src: path.join(os.homedir(), "Downloads/take-2026-12-30T07-28-39-680Z-media.mp4"),
      ss: 0,
      dur: 25,
      keyterms: ["Jagadishwar Reddy", "Bengaluru", "K.S. Institute of Technology", "CBS Services", "MyMatrix"],
    },
    {
      name: "take-intro-25-50s",
      src: path.join(os.homedir(), "Downloads/take-2026-12-30T07-28-39-680Z-media.mp4"),
      ss: 25,
      dur: 25,
      keyterms: ["Android", "software engineer", "freelance"],
    },
    {
      name: "long-take-0-25s",
      src: path.join(os.homedir(), "Downloads/take-2026-12-30T08-00-02-831Z-media.mp4"),
      ss: 0,
      dur: 25,
      keyterms: ["firsttake"],
    },
    {
      name: "long-take-300-325s",
      src: path.join(os.homedir(), "Downloads/take-2026-12-30T08-00-02-831Z-media.mp4"),
      ss: 300,
      dur: 25,
      keyterms: ["firsttake"],
    },
  ];

  // Also generate pure silence and pure 440Hz tone to test non-speech honesty.
  const silenceWav = path.join(tmp, "silence.wav");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "5", silenceWav]);
  const toneWav = path.join(tmp, "tone.wav");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=5", "-ar", "16000", "-ac", "1", toneWav]);

  console.log("=== 1. CODEMIX vs TRANSLIT vs CODEMIX+KEYTERMS (REAL CLIPS) ===");
  const transcriptsForPlanner = [];
  for (const c of clips) {
    if (!fs.existsSync(c.src)) {
      console.log(`SKIP missing clip: ${c.name}`);
      continue;
    }
    const rawWav = path.join(tmp, `${c.name}-raw.wav`);
    const wav = path.join(tmp, `${c.name}.wav`);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(c.ss), "-t", String(c.dur), "-i", c.src, "-vn", "-ac", "1", "-ar", "16000", rawWav]);
    const vol = parseVolDb(measureAudioVolume(rawWav));
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", rawWav, "-af", "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11", "-c:a", "pcm_s16le", wav]);

    const cm = await callStt({ wavPath: wav, apiKey, mode: "codemix", languageCode: "unknown" });
    const tr = await callStt({ wavPath: wav, apiKey, mode: "translit", languageCode: "unknown" });
    const cmk = await callStt({ wavPath: wav, apiKey, mode: "codemix", languageCode: "unknown", keyterms: c.keyterms });

    console.log(
      JSON.stringify({
        clip: c.name,
        rawMeanDb: vol.meanDb,
        rawMaxDb: vol.maxDb,
        codemix: { ok: cm.ok, lang: cm.languageCode, ms: cm.elapsedMs, words: cm.words?.length, text: cm.transcript?.slice(0, 140) },
        translit: { ok: tr.ok, lang: tr.languageCode, ms: tr.elapsedMs, words: tr.words?.length, text: tr.transcript?.slice(0, 140) },
        codemixKeyterms: { ok: cmk.ok, lang: cmk.languageCode, ms: cmk.elapsedMs, words: cmk.words?.length, text: cmk.transcript?.slice(0, 140) },
      }),
    );

    if (cmk.ok && cmk.words.length > 0) {
      transcriptsForPlanner.push({ name: c.name, words: cmk.words });
    }
  }

  console.log("=== 2. NON-SPEECH CHECK (SILENCE & PURE TONE) ===");
  const silRes = await callStt({ wavPath: silenceWav, apiKey, mode: "codemix", languageCode: "unknown" });
  const toneRes = await callStt({ wavPath: toneWav, apiKey, mode: "codemix", languageCode: "unknown" });
  console.log(JSON.stringify({ silence: { ok: silRes.ok, words: silRes.words?.length, text: silRes.transcript }, tone: { ok: toneRes.ok, words: toneRes.words?.length, text: toneRes.transcript } }));

  console.log("=== 3. PLANNER BENCHMARK: sarvam-105b vs sarvam-105b-conversations ===");
  for (const t of transcriptsForPlanner.slice(0, 5)) {
    const rA = await callPlannerModel({ model: "sarvam-105b", apiKey, words: t.words });
    const rB = await callPlannerModel({ model: "sarvam-105b-conversations", apiKey, words: t.words });
    console.log(JSON.stringify({ clip: t.name, sarvam105b: rA, sarvam105bConversations: rB }));
  }

  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
