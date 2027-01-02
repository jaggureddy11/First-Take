# Stage 3 Report — Caption & AI Edit Director Accuracy

**Date:** 2 January 2027
**Method:** Read-only benchmark via [benchmark-stage3.mjs](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/scripts/benchmark-stage3.mjs) on real recorded clips (zero user recordings modified) plus synthetic silence and 440 Hz tone clips.

## 1. Real Input Loudness Measured
| Clip | Mean Volume | Max Volume |
| :--- | :--- | :--- |
| `proj-20270101120611-56dc59/source.mp4` (`13.6 s`) | `-39.1 dB` | `-22.0 dB` |
| `take-2026-12-30T07-28-39-680Z-media.mp4` (`59.8 s`) | `-34.1 dB` | `0.0 dB` |
| `take-2026-12-30T08-00-02-831Z-media.mp4` (`600 s`) | `-31.8 dB` | `-5.7 dB` |

The silence guard (`maxDb < -42 || meanDb < -52`, measured **before** `loudnorm`) avoids false-rejecting quiet laptop mics while skipping pure silence without wasting credits.

## 2. `saaras:v4`: `codemix` vs `translit` vs `codemix + keyterms`
| Clip | Detected Lang | `codemix` | `translit` | `codemix + keyterms` | Takeaway |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `reel-1jan-13s` | `en-IN` | `3.01 s`, 34w | `1.62 s`, 34w | `5.00 s`, 34w | Identical output across all 3 |
| `take-intro-0-25s` | `en-IN` | `5.25 s`, 40w (`K. S.`) | `6.04 s`, 43w (`K S N`) | **`8.57 s`, 38w (`K.S.`)** | `codemix` + keyterms preserves exact acronyms (`translit` mangled `K.S.` → `K S N`) |
| `take-intro-25-50s` | `en-IN` | `9.22 s`, 38w | `4.53 s`, 39w | **`5.72 s`, 38w** | Clean `"software engineer intern"` & `"Android app development"` |
| `long-take-0-25s` | `te-IN` | `5.20 s`, 13w (Telugu + humming `"తనననన..."`) | `21.20 s`, 12w (Roman `"Em cheppanu ninnela..."`) | **`22.28 s`, 12w (clean Telugu, humming removed)** | Keeping `codemix` + TS transliteration + keyterms avoids humming hallucinations |
| `long-take-300-325s` | `en-IN` | `17.21 s`, 69w | `15.13 s`, 69w | **`4.63 s`, 69w** | Clean hesitant speech (`"uh"`, `"I I"`) |

**Selected default (`D-30`):** Keep **`mode="codemix"`** + pure-TS Roman transliteration on Indic-only tokens + user keyterms. `translit` remains rejected as default because it mangled acronyms (`K.S.` → `K S N`).

## 3. Non-Speech Honesty Check
- **5 s pure silence:** `0` words, empty string (`""`). Zero invented text.
- **5 s pure 440 Hz tone:** `0` words, empty string (`""`). Zero invented text.
- Added pre-`loudnorm` raw volume guard, `filterNonSpeechWords()` (strips `[music]`, `(singing in foreign language)`, `♪`, etc.), and honest `notice` banner on `/edit`.

## 4. Edit Director Benchmark: `sarvam-105b` vs `sarvam-105b-conversations` (5 real clips)
| Model | Valid JSON Rate | Avg Latency | Total Events | Word-Anchored | Ungrounded |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `sarvam-105b` | `0 / 5` (`0%`) | `2,159 ms` | — | — | — (`Unexpected end of JSON input`) |
| **`sarvam-105b-conversations`** | **`5 / 5` (`100%`)** | **`709 ms`** | `18` | **`18 / 18` (`100%`)** | **`0`** |

**Selected default (`D-30`):** Keep **`sarvam-105b-conversations`** (reads `SARVAM_CHAT_MODEL` dynamically).

## 5. Custom Dictionary & Chunk Seams
- `applyCustomDictionaryTracked()` logs every substitution (`from → to (count)`). `/edit` adds an **opt-in checkbox** (`Apply automatically on next caption run`, default `false`) so words are **never silently rewritten**.
- **Existing entry preserved pending user confirmation:** `.firsttake-data/dictionary.json` still contains `{"gunde": "undi"}` — untouched. Please confirm whether to keep or remove it.
- Chunk seams deduplicated via `dedupeChunkBoundaryWords()` with monotonic timestamps enforced; verified by unit tests in `tests/unit/sarvam-chunks.test.ts` (including post-cut timestamp remapping).

## 6. Open Human-in-the-Loop Item
- **Variant-insensitive WER & timing error** require human-corrected reference transcripts across **English, Tenglish, and Hinglish** (quiet, noisy, and fast speech). `computeVariantInsensitiveWer()` is implemented and ready in `scripts/benchmark-stage3.mjs`; no WER numbers are claimed until reference text is provided.
