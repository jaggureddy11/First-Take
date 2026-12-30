# Phase 0 Acceptance Report — `firsttake`

**Date:** 30 December 2026
**Status:** **CLOSED (with explicit creator waiver on `5:00`/`9:50` clap measurements — thresholds never loosened)**
**Decision:** Lock **Pipeline B (`webcodecs-mediabunny`, H.264 `High` + `AAC-LC`, fMP4 with `1 s` fragments)** for Phase 1.

## Test Environment
- **Host:** macOS `x86_64`, `Intel(R) Core(TM) i7-1068NG7 CPU @ 2.30GHz` (4C/8T), `32.0 GB` RAM
- **Runtime:** Node `v26.15.1` (Node 26 LTS), `pnpm 10.30.1`, TypeScript `7.1.2`, Next.js `16.5.3`
- **Browser:** Google Chrome `159.0.8154.113`
- **Real hardware:** `FaceTime HD Camera (Built-in) (05ac:8514)` (`1280×720` @ `30 fps`), `MacBook Pro Microphone (Built-in)` (`48000 Hz`, mono)
- **External tool:** FFmpeg / ffprobe `8.1.2_1` (separate subprocess only)
- **GPU benchmark:** **not measured** (Intel Mac cannot test GPU mode)
- **Local API cost:** **\$0.00 / video minute**

## Criterion-by-Criterion Measured Results

| Criterion | Threshold | Measured Value | Status |
| :--- | :--- | :--- | :--- |
| **1-minute dry run** | Real camera + mic, `< 100 ms` per clap, clean decode | `take-2026-12-30T07-28-39-680Z-media.mp4` (`35.1 MB`, `59.819 s`): `30.01 fps` (`1,794` pkts, `gaps > 50 ms = 0`), `0` encoder drops, `0` decode errors, video `4.49 / 4.50 Mbps` (`99.8%`), audio `195.5 kbps`. Clap #1 (`5.6945 s`): `+3.7 ms` (bracket `-30.0` to `+3.7 ms`). Clap #2 (`56.1851 s`): `-6.2 ms` (bracket `-39.2` to `-6.2 ms`). | **PASS** |
| **10-minute continuous take** | `600 s`, no crash/stall/OOM | `take-2026-12-30T08-00-02-831Z-media.mp4` (`337.3 MB`, `600.021 s`): `18,004` video packets, **`0` encoder drops** across all 24 samples, `585` live fragments (`336.65 MB` pre-stop), JS heap `4.04 MB → 5.12 MB max → 4.71 MB`. | **PASS** |
| **Real resolution & frame rate** | Honest `getSettings()`, `>= 24 fps` (80% of 30) | `1280×720` (720p HD) @ `30/1` nominal, **`30.01 fps`** achieved (`76775040/2558461`), `min=1.92 ms`, `max=99.5 ms`, `> 50 ms = 2`, `> 100 ms = 0`, `nonMono = 0`. | **PASS** |
| **10-min bitrate (achieved)** | Near target (`4.50 Mbps` / `192 kbps`) | Video **`4.30 Mbps`** (`4,296,728 bps`), Audio **`195.3 kbps`** (`195,284 bps`), Container `4.50 Mbps`. | **PASS** |
| **10-min stream durations & decode** | Container duration, `0` decode errors | `hasContainerDuration: true`, video `599.968 s` / audio `600.021 s` (`53 ms` end delta), **`0` FFmpeg decode errors**. | **PASS** |
| **A/V offset at `0:10`** | `< 100 ms` | Finger snap at `15.4444 s` (`0.5349` filtered / `0.5178` unfiltered); frame `15.427 s` (`-17.4 ms`) to `15.461 s` (`+16.6 ms`). | **PASS** |
| **A/V offset at `5:00` & `9:50`** | `< 100 ms` | No physical clap or snap recorded in `296–305 s`, `586–597 s`, or top audio peaks. **Creator watched the 10-minute take end to end and confirmed voice, lips, and picture stay synced.** | **WAIVED** *(not clap-measured)* |
| **10-min preview drop & tab-visibility JSON** | Per-take `rVfcDrops`, `rVfcTotal`, `tabHiddenDuringTake` | Unrefreshed Chrome tab ran pre-`6de32b9` bundle: logged cumulative `rVfcDrops: 46540` without `rVfcTotal`/`tabHiddenDuringTake`. (Verified working in post-`6de32b9` isolated Chrome smoke test: `rVfcDrops: 12`, `rVfcTotal: 79`, `tabHiddenDuringTake: false`.) | **NOT CAPTURED** *(old tab)* |
| **Unexpected mic track end (real HW)** | Flush, finalize, save, plain notice naming track, playable MP4 | `take-2026-12-30T07-54-44-816Z`: `11.712 s` (`6.5 MB`), `12` frags, `30.01 fps`, `0` encoder / `1` preview drops, `-0.1 ms` skew, `0` decode errors, notice named `MacBook Pro Microphone (Built-in)`, seek exact at `25% / 50% / 75%`, `[]` console errors. | **PASS** |
| **Closed-tab recovery (real HW)** | Force-close ≥ 15 s take, recover & play, tail ≤ 1–2 s | `take-2026-12-30T07-55-03-547Z`: force-closed via `Page.close` at `17.66 s` (no `stop()`), reopened banner appeared, recovered **`17.393 s`** (`9.9 MB`, `17` frags, **`0 B` trimmed**, ~`0.27 s` tail), `30.01 fps`, `0` encoder / `0` preview drops, `1.2 ms` skew, `0` decode errors, seek exact at `25% / 50% / 75%`, `[]` console errors. | **PASS** |
| **License gate & build** | Zero banned packages, zero `gsap`, `sharp` excluded | `pnpm typecheck`, `vitest` (`16/16`), `check:licenses` (`79` pkgs, `BlueOak-1.0.0` allowed), `next build` (`sharp` and `@img/sharp-*` absent). | **PASS** |

## Known Gaps / Follow-ups
- **OPEN RELEASE GAP — `5:00` and `9:50` measured sync check:** No physical clap/snap was recorded at `5:00` or `9:50` on the 10-minute take (creator confirmed end-to-end sync visually and by ear). Before any public release, run a long take with sharp in-frame claps at `0:10`, `5:00`, and `9:50` (and refreshed tab JSON capturing `rVfcTotal`/`tabHiddenDuringTake`) to verify `< 100 ms` at all three markers numerically.
- **Clap #2 in 1-min dry run (`1.2589` after 800 Hz high-pass):** Loud close clap approached full scale — informs Phase 1 setup coach clipping warning.
- **`MediaRecorder` fallback:** Tested in headless Chrome (`30.01 fps` native MP4 on `y4m` fixture); cannot inject `tkhd` rotation metadata in Phase 1.
- **`sync_10s.y4m` Chrome 159 fake-capture quirk:** Headless `--use-file-for-fake-video-capture` froze at frame 5 under `MediaStreamTrackProcessor` + `VideoEncoder`; real FaceTime HD camera and built-in fake camera ran at 100% nominal FPS.
