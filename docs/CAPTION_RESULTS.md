# Caption Results — Apex `-l en` vs `-l hi` & WER Status

## Word Error Rate (WER)
- **User corrections:** Not provided yet (`My test results: [what worked, what broke]` placeholder was blank). Reply with your corrected text when ready and we will compute exact WER (excluding spelling variants).
- **Real take (`proj-20261230100645-fe15f5`, 25 s normalized):** Confirmed **Telugu** (`-l te`: `గుండి పోరాదే గుండనిదేలే...`).

## Hinglish Apex (`ggml-hindi2hinglish-apex-q5_1.bin`, Apache-2.0) — `-l en` vs `-l hi`

| Clip | `-l en` | `-l hi` | Winner |
| :--- | :--- | :--- | :--- |
| Real Telugu take (25 s norm) | `nan` (`15.97 s`) | `nan` (`13.32 s`) | Neither (Apex is Hindi/Hinglish-only) |
| Clean EN clip (`12.1 s`, ref: `"Here are 3 mistakes beginners make when recording video. First, um, ignore the window behind you. Second, record too quietly. Subscribe for more simple tips."`) | `"Are 3 mistakes beginners make when recording video. First, U M ignore the window behind you. Second, record too quietly. Subscribe for more simple tips."` | `"Ear 3 mistakes beginners make when recording video. First, UM, ignore the window behind you. Second, record too quietly. Subscribe for more simple tips."` | **`-l en`** (kept `"Are"` cleanly; `"Ear"` dropped two words in `-l hi`) |

**Decision:** Changed `hinglish` in `src/lib/schemas/transcript.ts` to `whisperCode: "en"`. Still needs verification on a real Hinglish clip.
