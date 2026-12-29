# Model Weight Licenses & Sizes (`docs/MODEL_LICENSES.md`)

**Verified:** 30 December 2026 via Hugging Face API (`?blobs=true`), cloned repos in `research/`, and Ollama library metadata.  
**Rule:** Never auto-download model weights. Every download must display exact size, source, and license before fetching. Models marked **Not Allowed** or **Unlicensed** must never ship as defaults.

---

## 1. Speech-to-Text (ASR)

| Model | Use | Size | License | Gated / Account Needed | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `openai/whisper-large-v3-turbo` | Base Whisper weights | 1.51 GB | `MIT` | No | **Approved** |
| `openai/whisper-large-v3` | Base Whisper weights (full decoder) | ~3.09 GB (GGML f16 = 2.88 GB) | `Apache-2.0` | No | **Approved** |
| `openai/whisper-medium` / `whisper-small` | Smaller fallback Whisper | GGML 1.43 GB / 465 MB | `Apache-2.0` | No | **Approved** |
| `ggerganov/whisper.cpp` `ggml-large-v3-turbo-q5_0.bin` | CPU / Intel Mac default | **547.4 MB** (0.535 GB) | `MIT` | No | **Approved (Mac default candidate)** |
| `ggerganov/whisper.cpp` `ggml-large-v3-turbo-q8_0.bin` | Higher-precision CPU | **833.7 MB** (0.814 GB) | `MIT` | No | **Approved** |
| `ggerganov/whisper.cpp` `ggml-large-v3-turbo.bin` | Unquantized turbo CPU | **1.55 GB** (1.513 GB) | `MIT` | No | **Approved** |
| `ggerganov/whisper.cpp` `ggml-large-v3-q5_0.bin` | Full decoder quantized | **1.03 GB** (1.007 GB) | `MIT` | No | **Approved (Indic benchmark)** |
| `ggerganov/whisper.cpp` `ggml-large-v3.bin` | Full decoder unquantized | **2.95 GB** (2.882 GB) | `MIT` | No | **Approved (Indic benchmark)** |
| `ggerganov/whisper.cpp` `ggml-medium-q5_0.bin` / `ggml-small.bin` | Low-RAM CPU fallback | **514.2 MB** / **465.0 MB** | `MIT` | No | **Approved** |
| `deepdml/faster-whisper-large-v3-turbo-ct2` | GPU (`faster-whisper`) | 1.51 GB | `MIT` | No | **Approved (GPU default candidate)** |
| `mobiuslabsgmbh/faster-whisper-large-v3-turbo` | GPU (`faster-whisper`) | 1.51 GB | `MIT` | No | **Approved (alt)** |
| `Systran/faster-whisper-large-v3` | GPU full decoder | ~3.0 GB | `MIT` | No | **Approved (GPU Indic benchmark)** |
| `ai4bharat/indic-conformer-600m-multilingual` | Indic benchmark (NeMo) | 0.08 GB config/shard* | `MIT` | **Yes (`auto` HF gate)** | **Benchmark only** (direct E2E link listed in `IndicConformerASR/README.md`) |
| `ai4bharat/indicconformer_stt_{hi,kn,te,ta}_hybrid_ctc_rnnt_large` | Indic benchmark (NeMo) | 0.49 GB each | `MIT` | **Yes (`auto` HF gate)** | **Benchmark only** (note: `kn`/`hi`/`te`/`ta` require AI4Bharat NeMo fork) |

*\*Exact full `.nemo` download size for the 600M multilingual checkpoint should be checked against the E2E link before downloading (HF API only counted visible `.safetensors`/`.bin`/`.pt`/`.onnx`/`.nemo` siblings).*

---

## 2. Forced Word Alignment (WhisperX / wav2vec2) — Indic Focus

> [!WARNING]
> WhisperX's own defaults are **not** all permissively licensed, and **no ungated permissively licensed Kannada (`kn`) wav2vec2 aligner was found on Hugging Face**. Meta's MMS models (`facebook/mms-1b-all`, `facebook/mms-300m`) are **`CC-BY-NC-4.0` (non-commercial)** and must **not** be used.

| Language | Candidate Model | Size | License (HF card) | Gated | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **English (`en`)** | `facebook/wav2vec2-base-960h` | ~0.36 GB | `Apache-2.0` | No | **Approved** |
| **English (`en`)** | `jonatasgrosman/wav2vec2-large-xlsr-53-english` | ~1.18 GB | `Apache-2.0` | No | **Approved** |
| **Hindi (`hi`)** | `theainerd/Wav2Vec2-large-xlsr-hindi` *(WhisperX default)* | 2.35 GB | **`None` (undeclared!)** | No | **Do NOT use** |
| **Hindi (`hi`)** | `Harveenchadha/vakyansh-wav2vec2-hindi-him-4200` | 0.35 GB | `MIT` | No | **Approved (default `hi` candidate)** |
| **Hindi (`hi`)** | `infinitejoy/wav2vec2-large-xls-r-300m-hindi` | 1.18 GB | `Apache-2.0` | No | **Approved (alt)** |
| **Hindi (`hi`)** | `Harveenchadha/hindi_base_wav2vec2` | 0.35 GB | `Apache-2.0` | No | **Approved (alt)** |
| **Hindi (`hi`)** | `ai4bharat/indicwav2vec-hindi` | — | `Apache-2.0` | **Yes (`auto`)** | Optional (requires HF account) |
| **Telugu (`te`)** | `anuragshas/wav2vec2-large-xlsr-53-telugu` *(WhisperX default)* | 1.18 GB | `Apache-2.0` | No | **Approved (default `te` candidate)** |
| **Telugu (`te`)** | `Anujgr8/wav2vec2-base-Telugu-large` | 0.35 GB | `Apache-2.0` | No | **Approved (alt)** |
| **Telugu (`te`)** | `Harveenchadha/vakyansh-wav2vec2-telugu-tem-100` | 0.35 GB | **`None` (undeclared!)** | No | **Do NOT use** |
| **Tamil (`ta`)** | `Harveenchadha/vakyansh-wav2vec2-tamil-tam-250` | 0.35 GB | `MIT` | No | **Approved (default `ta` candidate)** |
| **Tamil (`ta`)** | `Amrrs/wav2vec2-large-xlsr-53-tamil` | 1.18 GB | `Apache-2.0` | No | **Approved (alt)** |
| **Tamil (`ta`)** | `anuragshas/wav2vec2-xlsr-53-tamil` | 1.18 GB | `Apache-2.0` | No | **Approved (alt)** |
| **Kannada (`kn`)** | `Harveenchadha/vakyansh-wav2vec2-kannada-knm-560` | 0.35 GB | **`None` (undeclared!)** | No | **Do NOT use** |
| **Kannada (`kn`)** | `addy88/wav2vec2-kannada-stt` (and other HF search hits) | 0.35 GB | **`None` (undeclared!)** | No | **Do NOT use** |
| **Kannada (`kn`)** | `ai4bharat/indicwav2vec-{kannada,telugu,tamil}` | — | HTTP 401 (unavailable/private) | Yes | **Unavailable** |
| **Kannada (`kn`)** | `facebook/mms-1b-all` / `facebook/mms-300m` | 27.18 GB / 1.18 GB | **`CC-BY-NC-4.0`** | No | **Not allowed (non-commercial)** |
| **Kannada (`kn`) fallback** | Whisper cross-attention word timestamps (`large-v3-turbo` / `large-v3`) | (already included in ASR) | `MIT` / `Apache-2.0` | No | **Approved default for `kn`** (benchmark accuracy & drift in Phase 2) |
| **Diarization (excluded)** | `pyannote/speaker-diarization-*` | — | Gated / `CC-BY-4.0` or custom | Yes (HF token) | **Excluded** (do not enable) |

---

## 3. VAD, Denoising & On-Device Vision

| Model | Use | Size | License | Status |
| :--- | :--- | :--- | :--- | :--- |
| `silero_vad_16k_op15.onnx` / `silero_vad.onnx` | Pause & speech detection | **1.2 MB** / **2.1 MB** | `MIT` | **Approved** |
| `DeepFilterNet3_onnx.tar.gz` | Optional noise removal | **7.6 MB** | Dual `MIT` / `Apache-2.0` | **Approved (opt-in)** |
| `DeepFilterNet3_ll_onnx.tar.gz` | Optional low-latency denoise | **34.7 MB** | Dual `MIT` / `Apache-2.0` | **Approved (opt-in)** |
| MediaPipe `face_landmarker.task` (fp16) | Framing coach & reframe | **~3.76 MB** | `Apache-2.0` | **Approved** |
| MediaPipe `selfie_segmenter.tflite` / landscape | Optional background checks | **~250 KB** | `Apache-2.0` | **Approved** |

---

## 4. Local LLM Edit Planner (Ollama — Apache-2.0 Only)

Host benchmark target: macOS Intel `Core i7-1068NG7` (4C/8T), **32.0 GB RAM**, **CPU only** (`ollama` is not yet installed on this Mac — do not install or pull weights without user confirmation).

| Ollama Tag / HF Repo | License (Verified on HF API) | BF16 Size (HF) | Ollama Default Quant Size (approx.) | Notes for This Mac (32 GB Intel CPU) |
| :--- | :--- | :--- | :--- | :--- |
| `qwen3:4b` (`Qwen/Qwen3-4B`) | `Apache-2.0` | 7.49 GB | **2.5 GB** (`Q4_K_M`) | Small baseline candidate — fast on CPU |
| `qwen3:8b` (`Qwen/Qwen3-8B`) | `Apache-2.0` | 15.26 GB | **5.2 GB** (`Q4_K_M`) | Mid-size candidate — balanced CPU speed/quality |
| `qwen3:14b` (`Qwen/Qwen3-14B`) | `Apache-2.0` | 27.51 GB | **9.3 GB** (`Q4_K_M`) | Upper CPU bound; likely slow on Intel i7-1068NG7 |
| `qwen3.5:4b` (`Qwen/Qwen3.5-4B`) | `Apache-2.0` | 8.68 GB | **~4.0–5.3 GB** | Newer hybrid architecture (verify exact Ollama manifest before pull) |
| `qwen3.5:9b` (`Qwen/Qwen3.5-9B`) | `Apache-2.0` | 17.98 GB | **~6.6 GB** (`Q4_K_M`) | Newer mid-size candidate (verify exact Ollama manifest before pull) |
| `Qwen/Qwen3.5-2B` / `Qwen/Qwen3.5-0.8B` | `Apache-2.0` | <5 GB | ~1–2 GB | Ultra-light CPU fallback options if 4B is too slow |
| `Qwen/Qwen3.5-35B-A3B` / `Qwen/Qwen3.6-35B-A3B` | `Apache-2.0` | 66.97 GB | ~20–22 GB (`Q4_K_M`) | MoE (3B active) — fits tightly in 32 GB RAM; verify exact Ollama tag & free RAM before testing |
| `Qwen/Qwen4-35B-A3B` *(2026-12-08)* | `Apache-2.0` | 105.84 GB (FP8: 56.03 GB) | Check Ollama availability | Latest Qwen4 MoE (3B active); GPU / high-RAM server tier unless compact Q4 quant exists |
| `Qwen/Qwen3.5-27B` / `Qwen/Qwen3.6-27B` / `Qwen/Qwen3.8-27B` | `Apache-2.0` | 51.75 GB | >16 GB | Too heavy for Intel CPU interactive edit planning; GPU profile only |
| `Qwen/Qwen3-ASR-0.6B-hf` *(bonus note)* | `Apache-2.0` | 1.46 GB | — | Candidate to watch for future ASR benchmarks (unverified on Indic) |
| `Qwen2.5-3B` / `Qwen2.5-72B` | **Qwen Research / non-Apache-2.0** | — | — | **Not allowed** |
| `Llama 3.1` | **Llama 3.1 Community License** | — | — | **Not allowed** |
| `Gemma 3` | **Gemma Terms of Use** | — | — | **Not allowed** |

**Explicit download policy:** No model above may be downloaded automatically. Before pulling any tag, display the exact tag, manifest byte size, and `Apache-2.0` license confirmation, then benchmark JSON schema compliance (Zod pass rate, latency, RAM peak, and zero invented quotes) on our EDL test prompt.
