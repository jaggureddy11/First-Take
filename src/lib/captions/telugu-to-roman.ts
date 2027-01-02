import type { TranscriptWord } from "@/lib/schemas/transcript";

/**
 * Common English words that Whisper often writes phonetically in Telugu script
 * during Tenglish speech. Keys are Telugu strings; values keep English spelling.
 */
const TELUGU_ENGLISH_LOANWORDS: Readonly<Record<string, string>> = {
  "వీడియో": "video",
  "వీడియోలు": "videos",
  "సబ్స్క్రైబ్": "subscribe",
  "సబ్‌స్క్రైబ్": "subscribe",
  "ఫోన్": "phone",
  "కెమెరా": "camera",
  "మైక్": "mic",
  "ఛానెల్": "channel",
  "ఛానల్": "channel",
  "లైక్": "like",
  "షేర్": "share",
  "కామెంట్": "comment",
  "కామెంట్స్": "comments",
  "యాప్": "app",
  "యాప్స్": "apps",
  "లింక్": "link",
  "యూట్యూబ్": "YouTube",
  "రీల్": "Reel",
  "రీల్స్": "Reels",
  "షార్ట్": "Short",
  "షార్ట్స్": "Shorts",
  "ఎడిట్": "edit",
  "ఎడిటింగ్": "editing",
  "టైమ్": "time",
  "సౌండ్": "sound",
  "లైట్": "light",
  "లైటింగ్": "lighting",
  "ఫేస్": "face",
  "సైజ్": "size",
  "కలర్": "color",
  "ఫాంట్": "font",
  "గ్రాఫిక్స్": "graphics",
  "టెంప్లేట్": "template",
  "యానిమేషన్": "animation",
  "మ్యూజిక్": "music",
  "ఎక్స్పోర్ట్": "export",
  "డౌన్లోడ్": "download",
  "అప్లోడ్": "upload",
  "సెట్టింగ్స్": "settings",
  "మొబైల్": "mobile",
  "ల్యాప్టాప్": "laptop",
  "స్క్రీన్": "screen",
  "కంప్యూటర్": "computer",
  "ఇంటర్నెట్": "internet",
  "సోషల్": "social",
  "మీడియా": "media",
  "ఇన్స్టాగ్రామ్": "Instagram",
  "అకౌంట్": "account",
  "ప్రొఫైల్": "profile",
  "పాస్వర్డ్": "password",
  "సపోర్ట్": "support",
  "హలో": "hello",
  "హాయ్": "hi",
  "ఓకే": "ok",
  "థాంక్స్": "thanks",
  "థాంక్యూ": "thank you",
  "ప్లీజ్": "please",
  "సారీ": "sorry",
  "వెల్కమ్": "welcome",
  "గుడ్": "good",
  "బ్యాడ్": "bad",
  "గ్రేట్": "great",
  "సూపర్": "super",
  "నైస్": "nice",
  "బెస్ట్": "best",
  "ఫస్ట్": "first",
  "నెక్స్ట్": "next",
  "లాస్ట్": "last",
  "స్టార్ట్": "start",
  "స్టాప్": "stop",
  "చెక్": "check",
  "టెస్ట్": "test",
  "టిప్స్": "tips",
  "ట్రిక్స్": "tricks",
  "స్టెప్": "step",
  "లిస్ట్": "list",
  "పాయింట్": "point",
  "పాయింట్స్": "points",
  "ఐడియా": "idea",
  "కంటెంట్": "content",
  "క్రియేటర్": "creator",
  "ఆడియన్స్": "audience",
  "వ్యూస్": "views",
  "ఫాలో": "follow",
  "ఫాలోవర్స్": "followers",
  "క్రియేట్": "create",
  "రికార్డ్": "record",
  "రికార్డింగ్": "recording",
  "క్యాప్షన్స్": "captions",
  "క్యాప్షన్": "caption",
  "సబ్టైటిల్స్": "subtitles",
  "వాయిస్": "voice",
  "ఆడియో": "audio",
  "క్వాలిటీ": "quality",
  "ఫ్రేమ్": "frame",
  "రేషియో": "ratio",
  "బ్రాండ్": "brand",
  "లోగో": "logo",
  "ఫ్రీ": "free",
  "ఓపెన్": "open",
  "సోర్స్": "source",
  "గూగుల్": "Google",
  "బెల్": "bell",
  "ఐకాన్": "icon",
  "క్లిక్": "click",
  "బటన్": "button",
  "టూల్": "tool",
  "టూల్స్": "tools",
  "సిస్టమ్": "system",
  "మోడల్": "model",
  "ప్రోగ్రామ్": "program",
  "ఫైల్": "file",
  "ఫోల్డర్": "folder",
  "ఇమేజ్": "image",
  "ఫోటో": "photo",
  "స్క్రిప్ట్": "script",
  "టాపిక్": "topic",
  "టైటిల్": "title",
  "హుక్": "hook",
  "అవుట్పుట్": "output",
  "ఇన్పుట్": "input",
  "స్పీడ్": "speed",
  "లెవెల్": "level",
  "డిస్క్రిప్షన్": "description",
  "బయో": "bio",
  "అప్డేట్": "update",
  "వెర్షన్": "version",
  "ఫీచర్": "feature",
  "ఫీచర్స్": "features",
  "టిప్": "tip",
  "ప్రాబ్లం": "problem",
  "సొల్యూషన్": "solution",
  "ఎగ్జాంపుల్": "example",
  "రిజల్ట్": "result",
  "మార్కెట్": "market",
  "బిజినెస్": "business",
  "వర్క్": "work",
  "జాబ్": "job",
  "మనీ": "money",
  "బడ్జెట్": "budget",
  "ప్రైస్": "price",
  "ప్లాన్": "plan",
  "స్టూడియో": "studio",
  "రివ్యూ": "review",
  "ట్యుటోరియల్": "tutorial",
  "గైడ్": "guide",
  "నోట్స్": "notes",
  "టెక్స్ట్": "text",
  "స్టైల్": "style",
  "లాంగ్వేజ్": "language",
  "ఇంగ్లీష్": "English",
  "తెలుగు": "Telugu",
  "హిందీ": "Hindi",
  "తమిళం": "Tamil",
  "కన్నడ": "Kannada",
  "ఇండియా": "India",
  "లైవ్": "live",
  "ఆన్లైన్": "online",
  "ఆఫ్లైన్": "offline",
  "డేటా": "data",
  "బ్యాక్గ్రౌండ్": "background",
  "సైడ్": "side",
  "రైట్": "right",
  "లెఫ్ట్": "left",
  "టాప్": "top",
  "బాటమ్": "bottom",
  "సెంటర్": "center",
  "మెయిన్": "main",
  "ఇంపార్టెంట్": "important",
  "సింపుల్": "simple",
  "ఈజీ": "easy",
  "ఫాస్ట్": "fast",
  "స్లో": "slow",
  "రియల్": "real",
  "యూజ్": "use",
  "సెలెక్ట్": "select",
  "సేవ్": "save",
  "డిలీట్": "delete",
  "కాపీ": "copy",
  "పేస్ట్": "paste",
  "జూమ్": "zoom",
  "క్రాప్": "crop",
  "కట్": "cut",
};

const TE_INDEP_VOWELS: Readonly<Record<string, string>> = {
  "\u0C05": "a", "\u0C06": "aa", "\u0C07": "i", "\u0C08": "ee",
  "\u0C09": "u", "\u0C0A": "oo", "\u0C0B": "ru", "\u0C0C": "lu",
  "\u0C0E": "e", "\u0C0F": "ee", "\u0C10": "ai",
  "\u0C12": "o", "\u0C13": "oo", "\u0C14": "au",
};

const TE_VOWEL_SIGNS: Readonly<Record<string, string>> = {
  "\u0C3E": "aa", "\u0C3F": "i", "\u0C40": "ee",
  "\u0C41": "u", "\u0C42": "oo", "\u0C43": "ru", "\u0C44": "ruu",
  "\u0C46": "e", "\u0C47": "e", "\u0C48": "ai",
  "\u0C4A": "o", "\u0C4B": "o", "\u0C4C": "au",
};

const TE_CONSONANTS: Readonly<Record<string, string>> = {
  "\u0C15": "k", "\u0C16": "kh", "\u0C17": "g", "\u0C18": "gh", "\u0C19": "ng",
  "\u0C1A": "ch", "\u0C1B": "chh", "\u0C1C": "j", "\u0C1D": "jh", "\u0C1E": "ny",
  "\u0C1F": "t", "\u0C20": "th", "\u0C21": "d", "\u0C22": "dh", "\u0C23": "n",
  "\u0C24": "t", "\u0C25": "th", "\u0C26": "d", "\u0C27": "dh", "\u0C28": "n",
  "\u0C2A": "p", "\u0C2B": "ph", "\u0C2C": "b", "\u0C2D": "bh", "\u0C2E": "m",
  "\u0C2F": "y", "\u0C30": "r", "\u0C31": "r", "\u0C32": "l", "\u0C33": "l",
  "\u0C34": "zh", "\u0C35": "v", "\u0C36": "sh", "\u0C37": "sh", "\u0C38": "s",
  "\u0C39": "h",
};

const TE_VIRAMA = "\u0C4D";
const TE_ANUSVARA = "\u0C02";
const TE_VISARGA = "\u0C03";
const TE_CANDRABINDU = "\u0C01";

const DEVA_INDEP_VOWELS: Readonly<Record<string, string>> = {
  "\u0905": "a", "\u0906": "aa", "\u0907": "i", "\u0908": "ee",
  "\u0909": "u", "\u090A": "oo", "\u090B": "ri",
  "\u090F": "e", "\u0910": "ai", "\u0913": "o", "\u0914": "au",
};

const DEVA_VOWEL_SIGNS: Readonly<Record<string, string>> = {
  "\u093E": "aa", "\u093F": "i", "\u0940": "ee",
  "\u0941": "u", "\u0942": "oo", "\u0943": "ri",
  "\u0947": "e", "\u0948": "ai", "\u094B": "o", "\u094C": "au",
};

const DEVA_CONSONANTS: Readonly<Record<string, string>> = {
  "\u0915": "k", "\u0916": "kh", "\u0917": "g", "\u0918": "gh", "\u0919": "ng",
  "\u091A": "ch", "\u091B": "chh", "\u091C": "j", "\u091D": "jh", "\u091E": "ny",
  "\u091F": "t", "\u0920": "th", "\u0921": "d", "\u0922": "dh", "\u0923": "n",
  "\u0924": "t", "\u0925": "th", "\u0926": "d", "\u0927": "dh", "\u0928": "n",
  "\u092A": "p", "\u092B": "ph", "\u092C": "b", "\u092D": "bh", "\u092E": "m",
  "\u092F": "y", "\u0930": "r", "\u0932": "l", "\u0935": "v",
  "\u0936": "sh", "\u0937": "sh", "\u0938": "s", "\u0939": "h",
  "\u0958": "q", "\u0959": "kh", "\u095A": "g", "\u095B": "z",
  "\u095C": "r", "\u095D": "rh", "\u095E": "f",
};

function hasTeluguScript(text: string): boolean {
  return /[\u0C00-\u0C7F]/.test(text);
}

function hasDevanagariScript(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

function transliterateAbjad(
  input: string,
  indepVowels: Readonly<Record<string, string>>,
  vowelSigns: Readonly<Record<string, string>>,
  consonants: Readonly<Record<string, string>>,
  virama: string,
  anusvara: string,
  visarga: string,
  candrabindu: string,
  dropTrailingInherentA: boolean,
): string {
  let out = "";
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch in indepVowels) {
      out += indepVowels[ch]!;
    } else if (ch in consonants) {
      const base = consonants[ch]!;
      const next = chars[i + 1];
      if (next === virama) {
        out += base;
        i += 1;
      } else if (next && next in vowelSigns) {
        out += base + vowelSigns[next]!;
        i += 1;
      } else if (dropTrailingInherentA && (next === undefined || /[\s.,!?;:'"()\-]/.test(next))) {
        out += base;
      } else {
        out += base + "a";
      }
    } else if (ch === anusvara) {
      const next = chars[i + 1];
      // Bilabial consonants (p, b, m, ph, bh) take "m"; others typically take "n"
      if (next && /[\u0C2A-\u0C2E\u092A-\u092E]/.test(next)) out += "m";
      else if (next === undefined || /[\s.,!?;:]/.test(next)) out += "m";
      else out += "n";
    } else if (ch === candrabindu) {
      out += "n";
    } else if (ch === visarga) {
      out += "h";
    } else if (ch in vowelSigns) {
      out += vowelSigns[ch]!;
    } else if (ch === virama || ch === "\u200C" || ch === "\u200D" || ch === "\u093C") {
      // skip stray joiners / virama / nukta
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Transliterates a single Telugu or Devanagari word to readable Roman script,
 * preserving punctuation and restoring common English loanwords.
 */
export function transliterateWordToRoman(word: string): string {
  const m = /^([^\p{L}\p{M}\p{N}]*)([\s\S]*?)([^\p{L}\p{M}\p{N}]*)$/u.exec(word);
  const lead = m?.[1] ?? "";
  const core = m?.[2] ?? word;
  const trail = m?.[3] ?? "";
  if (!core) return word;

  if (core in TELUGU_ENGLISH_LOANWORDS) {
    return `${lead}${TELUGU_ENGLISH_LOANWORDS[core]!}${trail}`;
  }
  const stripped = core.replace(/[\u200C\u200D]/g, "");
  if (stripped in TELUGU_ENGLISH_LOANWORDS) {
    return `${lead}${TELUGU_ENGLISH_LOANWORDS[stripped]!}${trail}`;
  }

  let roman = core;
  if (hasTeluguScript(roman)) {
    roman = transliterateAbjad(
      roman,
      TE_INDEP_VOWELS,
      TE_VOWEL_SIGNS,
      TE_CONSONANTS,
      TE_VIRAMA,
      TE_ANUSVARA,
      TE_VISARGA,
      TE_CANDRABINDU,
      false,
    );
  }
  if (hasDevanagariScript(roman)) {
    roman = transliterateAbjad(
      roman,
      DEVA_INDEP_VOWELS,
      DEVA_VOWEL_SIGNS,
      DEVA_CONSONANTS,
      "\u094D",
      "\u0902",
      "\u0903",
      "\u0901",
      true,
    );
  }
  return `${lead}${roman}${trail}`;
}

/**
 * Removes runaway Whisper hallucination loops and spreads collapsed word timestamps
 * (e.g., 13 words jammed inside 0.04 s) evenly inside their available window.
 */
export function sanitizeWhisperWords(rawWords: readonly TranscriptWord[]): TranscriptWord[] {
  if (rawWords.length === 0) return [];

  // 1. Collapse runaway repetition loops (> 3 consecutive identical words or > 3x repeated 2-4 word n-gram)
  const deduped: TranscriptWord[] = [];
  for (const w of rawWords) {
    const norm = w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (!norm) {
      deduped.push(w);
      continue;
    }
    const len = deduped.length;
    if (len >= 2) {
      const prev1 = deduped[len - 1]!.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      const prev2 = deduped[len - 2]!.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (norm === prev1 && norm === prev2) {
        continue; // Drop 3rd+ identical consecutive word
      }
    }
    deduped.push(w);
  }

  // Collapse repeated 3..6-word phrases appearing 3+ times in a row
  const cleaned: TranscriptWord[] = [];
  let i = 0;
  while (i < deduped.length) {
    let skipped = false;
    for (let n = 6; n >= 3; n--) {
      if (i + n * 2 <= deduped.length && cleaned.length >= n) {
        const prevSlice = cleaned
          .slice(-n)
          .map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""))
          .join(" ");
        const curSlice = deduped
          .slice(i, i + n)
          .map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""))
          .join(" ");
        if (prevSlice.length > 0 && prevSlice === curSlice) {
          i += n;
          skipped = true;
          break;
        }
      }
    }
    if (!skipped) {
      cleaned.push(deduped[i]!);
      i += 1;
    }
  }

  // 2. Fix collapsed timestamps: when >= 3 consecutive words share <= 0.06s total span,
  // redistribute them smoothly until the next valid timestamp (or +0.25s/word).
  const fixed: TranscriptWord[] = cleaned.map((w, idx) => ({ ...w, id: `w${idx + 1}` }));
  let j = 0;
  while (j < fixed.length) {
    const start = fixed[j]!.startSec;
    let k = j + 1;
    while (k < fixed.length && fixed[k]!.endSec - start <= 0.06) {
      k += 1;
    }
    const burstLen = k - j;
    if (burstLen >= 3) {
      const nextStart = k < fixed.length ? fixed[k]!.startSec : start + burstLen * 0.25;
      const span = Math.max(burstLen * 0.12, Math.min(burstLen * 0.45, nextStart - start));
      const step = span / burstLen;
      for (let t = 0; t < burstLen; t++) {
        fixed[j + t]!.startSec = Number((start + t * step).toFixed(2));
        fixed[j + t]!.endSec = Number((start + (t + 1) * step).toFixed(2));
      }
    }
    j = k;
  }

  return fixed;
}

export interface AppliedReplacement {
  from: string;
  to: string;
  count: number;
}

/**
 * Applies user custom dictionary replacements (case-insensitive whole-word match)
 * and tracks every replacement made so the UI never silently rewrites words.
 */
export function applyCustomDictionaryTracked(
  words: readonly TranscriptWord[],
  dictionary: Readonly<Record<string, string>>,
): { words: TranscriptWord[]; applied: AppliedReplacement[] } {
  const entries = Object.entries(dictionary);
  if (entries.length === 0) return { words: [...words], applied: [] };
  const lowerMap = new Map<string, { from: string; to: string }>();
  for (const [k, v] of entries) {
    const key = k.trim().toLowerCase();
    if (key && v.trim()) lowerMap.set(key, { from: k.trim(), to: v.trim() });
  }
  const counts = new Map<string, AppliedReplacement>();
  const nextWords = words.map((w) => {
    const m = /^([^\p{L}\p{M}\p{N}]*)([\s\S]*?)([^\p{L}\p{M}\p{N}]*)$/u.exec(w.text);
    const lead = m?.[1] ?? "";
    const core = m?.[2] ?? w.text;
    const trail = m?.[3] ?? "";
    const hit = lowerMap.get(core.toLowerCase());
    if (!hit) return w;
    const k = hit.from.toLowerCase();
    const cur = counts.get(k);
    if (cur) cur.count += 1;
    else counts.set(k, { from: hit.from, to: hit.to, count: 1 });
    return { ...w, text: `${lead}${hit.to}${trail}` };
  });
  return { words: nextWords, applied: Array.from(counts.values()) };
}

/**
 * Applies user custom dictionary replacements (case-insensitive whole-word match)
 * to transcribed words.
 */
export function applyCustomDictionary(
  words: readonly TranscriptWord[],
  dictionary: Readonly<Record<string, string>>,
): TranscriptWord[] {
  return applyCustomDictionaryTracked(words, dictionary).words;
}
