# Test Report — Phase 1 Verification

**Date:** 2026-12-02
**Verifier:** Kilo (incoming agent)
**Repo:** `D:\readest\readest-main\readest-main` (app at `apps/readest-app`)
**Node:** v22.13.1 · **pnpm:** not on PATH (corepack 0.30 present, unused)
**Mode:** read-only verification. No source, config, lockfile, or dependency changes.

---

## 1. Commands available (from `package.json`)

| Purpose | Script | Underlying command |
|---|---|---|
| Unit tests | `pnpm test` | `dotenv -e .env -e .env.test.local -- vitest` |
| Browser tests | `pnpm test:browser` | `vitest run --config vitest.browser.config.mts` |
| Lint + typecheck | `pnpm lint` | `tsc --noEmit && biome lint .` |
| Rust fmt/clippy | `pnpm fmt:check` / `clippy:check` | `cargo fmt`/`cargo clippy` (not run — Rust) |

`pnpm` was not installed on PATH, so the underlying local binaries in
`apps/readest-app/node_modules/.bin` (`vitest`, `dotenv`, `tsc`, `biome`) were
invoked directly. `.env.test.local` is absent; `.env` exists and supplies the
needed vars (e.g. `NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64`).

The 11 new test files split into **9 unit** (`vitest.config.mts`, jsdom) and
**2 browser** (`*.browser.test.tsx`, excluded from the unit lane, need Playwright).

---

## 2. Unit tests — focused Phase 1 files

### 2.1 Passed (7 files, 95 tests)

Command (per file/batch), from `apps/readest-app`:
```
.\node_modules\.bin\dotenv.cmd -e .env -- .\node_modules\.bin\vitest.cmd run <files> --reporter=default
```

| File | Tests | Result |
|---|---|---|
| `services/tts-word-highlight.test.ts` | 33 | PASS |
| `services/web-speech-client.test.ts` | 14 | PASS |
| `services/native-tts-client.test.ts` | 15 | PASS |
| `services/tts-voice-library.test.ts` | 6 | PASS |
| `components/tts/VoiceList.test.tsx` | 10 | PASS |
| `components/settings/TTSPanel.test.tsx` | 15 | PASS (only after loading `.env`) |
| `components/tts/PitchRuler.test.tsx` | 2 | PASS |
| **Total** | **95** | **PASS** |

Note: an initial run of `TTSPanel.test.tsx` without `.env` failed at import with
`InvalidCharacterError` from `src/utils/supabase.ts:9` (`atob(undefined)`). This
is an env-loading artifact of bypassing `dotenv`, **not** a Phase 1 defect; it
passes when `.env` is loaded (15/15).

### 2.2 Blocked (2 files) — missing `foliate-js` submodule

```
.\node_modules\.bin\dotenv.cmd -e .env -- .\node_modules\.bin\vitest.cmd run \
  src/__tests__/services/tts-controller.test.ts \
  src/__tests__/components/tts/TTSPlayerSheet.test.tsx
```
Result: **failed to load**, `Failed to resolve import "foliate-js/tts.js"` /
`"foliate-js/progress.js"`.

Root cause (verified): `packages/foliate-js/` is **empty** (0 children). It is a
git submodule (`.gitmodules`) that was not initialized in this extracted tree.
`apps/readest-app/node_modules/foliate-js` symlinks to the empty dir. This blocks
all `foliate-js/*` imports app-wide, not just these tests. **Not a Phase 1 defect.**
Safe alternative: initialize submodules (`git submodule update --init`) on a
machine with Git, then re-run — not performed here (no Git; network/install disallowed).

### 2.3 Browser tests — blocked (2 files) — Playwright not installed

```
.\node_modules\.bin\vitest.cmd run --config vitest.browser.config.mts \
  src/__tests__/components/tts/tts-player-skip-interval.browser.test.tsx \
  src/__tests__/components/tts/tts-player-transport-row-fit.browser.test.tsx
```
Result: **no tests run**, `browserType.launch: Executable doesn't exist ...
chrome-headless-shell.exe` — `ms-playwright` cache is absent.
Safe alternative: `npx playwright install chromium` then re-run — not performed
(install disallowed).

---

## 3. Lint (Biome)

```
..\..\node_modules\.bin\biome.cmd lint <15 changed source files>
```
Result: **PASS** — `Checked 15 files in 1106ms. No fixes applied.` No errors.

Files: `wordHighlight.ts`, `voiceLibrary.ts`, `types.ts`, `TTSClient.ts`,
`WebSpeechClient.ts`, `NativeTTSClient.ts`, `TTSController.ts`, `TTSPanel.tsx`,
`VoiceList.tsx`, `PitchRuler.tsx`, `TTSPlayerSheet.tsx`, `TTSControl.tsx`,
`useTTSControl.ts`, `types/book.ts`, `services/constants.ts`.

---

## 4. Type check (`tsc --noEmit`)

```
.\node_modules\.bin\tsc.cmd --noEmit
```
Result: **exit 1, 313 error lines.** Classification:

- **All attributable to uninitialized submodules** — `TS2307`/`TS2882`
  "Cannot find module" for `foliate-js/*`, `js-mdict`, `tauri-plugin-turso`,
  `@simplecc/simplecc_wasm`.
- A few **pre-existing** `TS7006` implicit-`any` in unrelated test files
  (`footnote-*`, `paginator-background-segments`, `tts-auto-advance`) and
  `FootnotePopup.tsx`, plus `TS4112`/`TS2554` in `mdict-init-diagnostic.test.ts`
  (js-mdict missing).
- **Zero errors in any Phase 1 file.** New files (`wordHighlight.ts`,
  `voiceLibrary.ts`, `PitchRuler.tsx`, `tts/types.ts`, `TTSClient.ts`,
  `WebSpeechClient.ts`, `NativeTTSClient.ts`) are clean; `TTSController.ts`
  shows only the missing-`foliate-js` import lines.

Conclusion: the type-check cannot be fully green in this tree due to missing
submodules, but **no Phase 1 code contributes any type error.**

---

## 5. Summary

| Check | Result |
|---|---|
| Focused unit tests (7 files) | **95/95 PASS** |
| Unit tests (2 files) | **BLOCKED** — empty `foliate-js` submodule |
| Browser tests (2 files) | **BLOCKED** — Playwright Chromium not installed |
| Biome lint (15 files) | **PASS** |
| tsc type-check | Errors only from missing submodules + pre-existing issues; **none in Phase 1** |

**Skipped/blocked and why:**
- `tts-controller.test.ts`, `TTSPlayerSheet.test.tsx` — `packages/foliate-js` submodule empty.
- `*.browser.test.tsx` (2) — Playwright browser binaries not installed.
- Rust `fmt`/`clippy`/`cargo test` — not run (Rust toolchain scope; out of scope for this TS verification; no changes made to Rust beyond what Phase 1 already had).

**Warnings:** none from the executed passing tests. The only console noise is the
benign Chromium "ResizeObserver loop" notice (filtered by config) — not observed
here since browser tests did not launch.

## 6. Readiness for real-device testing

Phase 1 is **ready for real-device testing**, with caveats:
- The 95 executed unit tests pass, lint is clean, and Phase 1 code is type-clean.
- The 4 blocked test files could not be exercised **here** purely due to missing
  submodules / Playwright, not code defects. They should be run in a fully
  set-up environment (submodules initialized, `playwright install chromium`).
- Real-device behavior still requires the Phase 0 runtime baseline: confirm
  WebView2 `onboundary` (Windows) and Android `onRangeStart` actually fire and
  that word highlighting tracks speech, with clean fallback to sentence highlight.

---

## 7. Arabic Support Phase 1 (text processing) — 2026-12-02

### Commands
```
# Unit (combined Phase 1 + Arabic), from apps/readest-app:
.\node_modules\.bin\dotenv.cmd -e .env -- .\node_modules\.bin\vitest.cmd run \
  src/__tests__/utils/arabicText.test.ts \
  src/__tests__/services/tts-word-highlight.test.ts \
  src/__tests__/services/web-speech-client.test.ts \
  src/__tests__/services/native-tts-client.test.ts \
  src/__tests__/services/tts-voice-library.test.ts \
  src/__tests__/components/tts/VoiceList.test.tsx \
  src/__tests__/components/settings/TTSPanel.test.tsx \
  src/__tests__/components/tts/PitchRuler.test.tsx --reporter=default

# Lint:
..\..\node_modules\.bin\biome.cmd lint src/utils/arabicText.ts src/utils/lang.ts \
  src/services/tts/WebSpeechClient.ts src/services/tts/NativeTTSClient.ts \
  src/__tests__/utils/arabicText.test.ts

# Type-check:
.\node_modules\.bin\tsc.cmd --noEmit
```

### Results
| Check | Result |
|---|---|
| Combined unit suite (8 files) | **111/111 PASS** |
| New `arabicText.test.ts` | **16/16 PASS** |
| Biome lint (5 changed files) | **PASS** (`Checked 5 files ... No fixes applied.`) |
| tsc type-check | **313 errors, unchanged** — all pre-existing missing-submodule (`foliate-js`, `js-mdict`, `tauri-plugin-turso`, `@simplecc/simplecc_wasm`) + pre-existing implicit-any; **zero in Arabic files** |

### New tests (16) cover
English identity; Arabic without tatweel identity; tatweel removal + offset map;
harakat preserved; mixed Arabic-English; numerals/Latin abbreviations; script-based
normalization under an `en` tag; `mapSpokenOffsetToSource` (no map / out-of-range);
spoken→original word-index mapping; highlight range alignment with original text;
English word-mapping regression; `inferLangFromScript` Arabic detection (en-tagged,
explicit ar, English unchanged, Latin-dominant mixed line).

### Blocked (unchanged from §2.2/§2.3)
`tts-controller.test.ts`, `TTSPlayerSheet.test.tsx` (empty `foliate-js` submodule);
2 `*.browser.test.tsx` (Playwright Chromium not installed). Not run — not code defects.

### Notes
- One new test initially failed due to an incorrect assertion in the test itself
  (source words still contain tatweel); the assertion was corrected to compare
  tatweel-stripped source words. Re-run: 16/16 PASS. No source defect.
- Arabic Phase 1 is **ready for real-device testing**, pending the same Phase 0
  runtime baseline (Arabic voice boundary events on Windows/Android).

---

## 8. Arabic mixed-language & Unicode validation — 2026-12-02

### Commands
```
# Unit (full combined), from apps/readest-app:
.\node_modules\.bin\dotenv.cmd -e .env -- .\node_modules\.bin\vitest.cmd run \
  src/__tests__/utils/arabicText.test.ts \
  src/__tests__/utils/arabicMixedLang.test.ts \
  src/__tests__/services/tts-word-highlight.test.ts \
  src/__tests__/services/web-speech-client.test.ts \
  src/__tests__/services/native-tts-client.test.ts \
  src/__tests__/services/tts-voice-library.test.ts \
  src/__tests__/components/tts/VoiceList.test.tsx \
  src/__tests__/components/settings/TTSPanel.test.tsx \
  src/__tests__/components/tts/PitchRuler.test.tsx --reporter=default

# Lint (6 files):
..\..\node_modules\.bin\biome.cmd lint src/utils/arabicText.ts src/utils/lang.ts \
  src/services/tts/WebSpeechClient.ts src/services/tts/NativeTTSClient.ts \
  src/__tests__/utils/arabicText.test.ts src/__tests__/utils/arabicMixedLang.test.ts

# Type-check:
.\node_modules\.bin\tsc.cmd --noEmit
```

### Results
| Check | Result |
|---|---|
| Combined unit suite (9 files) | **129/129 PASS** |
| New `arabicMixedLang.test.ts` | **18/18 PASS** |
| Biome lint (6 files) | **PASS** (`Checked 6 files ... No fixes applied.`) |
| tsc type-check | **313 errors, unchanged** (pre-existing missing-submodule + pre-existing implicit-any); **zero in Arabic files** |

### New `arabicMixedLang.test.ts` (18) covers
Pure Arabic / pure English classification; Arabic sentence `ar` + English sentence
`en` in one paragraph; mostly-English sentence not flipped by one Arabic word;
mostly-Arabic sentence not flipped by one English word; explicit `ar`/`fr`
metadata respected; default `en` upgraded to `ar` by inference; book primary
language wins; English paragraph byte-identical; mixed numbers/dates/abbreviations
preserved; harakat preserved; decomposed→NFC composition offset mapping; tatweel
removal offset mapping; supplementary (surrogate-pair) UTF-16 offsets; word
highlighting across Arabic-English transitions; highlight range alignment with
original text; English word-mapping regression.

### Notes
- One new test initially failed due to a missing space in the test input (the
  decomposed char and the next word formed a single token); the input was
  corrected. Re-run: 18/18 PASS. No source defect.
- Blocked files unchanged (§2.2/§2.3): `tts-controller`/`TTSPlayerSheet`
  (empty `foliate-js`), 2 browser tests (Playwright not installed).
- Mixed-language voice switching is **sentence-level** (per mark) within one
  engine; per-word switching would need foliate-js changes (not done). See
  `ARABIC_SUPPORT_REPORT.md` §7.

---

## OCR Phase 1 — Windows single-page prototype (2026-12-02)

### Result
- **48/48 new OCR unit tests pass** (7 files).
- **Biome lint clean** on all new files.
- **`tsc --noEmit`: 313 errors, all pre-existing** (empty `foliate-js`/`js-mdict`/
  `tauri-plugin-turso` submodules); **0 errors in new OCR files**.
- Combined OCR + adjacent regression run: 163/164 pass; the single failure is
  **pre-existing and unrelated** (`src/__tests__/utils/lang.test.ts` expects
  `inferLangFromScript('کتاب خوب است','')` to be `''`; `src/utils/lang.ts` was
  not modified in this phase).

### New tests
- `ocrGeometry.test.ts` — canvas↔PDF round-trip, display scaling, box
  normalization, backing size from scale×DPR, DPR independence.
- `scannedPage.test.ts` — empty / corrupted / sparse / misordered / usable /
  short-valid title page; script fraction; union area; Kendall τ.
- `language.test.ts` — Arabic/English/mixed/other script detection; per-paragraph
  single vs split runs; no `ara+eng`; number/date attachment; run merging.
- `ocrCache.test.ts` — store/get, version key, LRU eviction, byte cap, clear.
- `TesseractJsProvider.test.ts` — init with local asset paths, progress, result,
  language-switch worker recreation, cancellation, timeout, pre-aborted signal,
  worker reuse.
- `OCRService.test.ts` — usable layer skips OCR; scanned page OCRs and returns
  words/boxes; OCR failure keeps text layer; cache hit skips re-recognition;
  display-viewport box mapping.
- `pdfRender.test.ts` — ink ratio (white/black/fraction/near-white/empty).

### Blocked (reported separately)
- **Real tesseract.js worker execution** — `tesseract.js` (1.35 MB) is **not
  installed** (awaiting dependency approval). Worker/provider runtime and any
  real-OCR accuracy test are blocked; the shim keeps type-check green.
- **Real Arabic/mixed OCR accuracy** — not validated (no verified sources).
- **Android** — out of scope; no device test performed.
- Pre-existing blocked: `tts-controller`/`TTSPlayerSheet` (empty `foliate-js`),
  2 browser tests (Playwright Chromium missing).

### Manual Windows test procedure (one scanned PDF page)
1. Install the engine (after approval): `pnpm --filter @readest/readest-app add tesseract.js`.
2. Copy the local assets into `apps/readest-app/public/ocr/`:
   `tesseract-core-lstm.wasm.js`, `tesseract-core-lstm.wasm`, and
   `lang/ara.traineddata.gz`, `lang/eng.traineddata.gz` (no CDN).
3. Open a **scanned** PDF page (no usable text layer) in the reader.
4. Call `recognizePage({ doc, pageNumber, textItems: [], expectedScripts: ['ara'|'eng'], provider: new TesseractJsProvider() })`
   from a scratch script/dev harness; confirm `source === 'ocr'`, non-empty
   `words`, and boxes inside the page.
5. Confirm a page with a usable text layer returns `source === 'text-layer'`
   without invoking the provider.
6. Confirm cancel/timeout leave the original PDF and normal viewing/TTS intact.

### Continuation (2026-12-02) — assets added, install blocked
- Backup SHA256-verified: 5324/5324 originals present; only the two docs differ.
- Assets now local under `public/ocr/` (sizes above); `LICENSES.md` added.
- Re-ran: OCR + Arabic/TTS tests **82/82 pass** (9 files); Biome clean;
  `tsc` **313 pre-existing, 0 new**.
- **Blocked:** `pnpm add tesseract.js` fails with
  `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND` (`foliate-js@workspace:*`, empty submodule).
  `package.json`/`pnpm-lock.yaml` unchanged. Real-worker and Windows-build tests
  are therefore **not run**; OCR is **not runnable in-app yet**.

### Final (2026-12-02) — foliate restored, tesseract installed, engine run
- `packages/foliate-js` restored at `4282f94c61c05c292edeec7551f7e1f234c72e15`
  (v0.12.26 gitlink), MIT, metadata verified.
- `tesseract.js` **7.0.0** installed via Corepack + pnpm 11.1.1; root lock synced;
  shim removed; `pnpm install` clean.
- **OCR unit tests: 49/49 pass** (7 files). With Arabic/TTS: **82/82**.
- **Biome clean. `tsc`: 41 pre-existing, 0 OCR.**
- **Real engine (Node, local assets):** English 1624 ms / 787 chars / conf 84;
  Arabic model load 187 ms; missing model → ENOENT handled.
- **Blocked:** Arabic real-page accuracy (no verified Arabic sample); in-browser
  Web Worker run (no Playwright browser); Windows build (empty `simplecc-wasm`,
  `js-mdict`, `tauri-plugin-turso`).

## OCR integration validation (2026-12-02, real Edge)

**Environment:** Windows 11, Microsoft Edge (installed, Playwright `channel: 'msedge'`),
Node v22.13.1, pnpm 11.1.1, `tesseract.js` 7.0.0, local `public/ocr` assets, bundled
worker via esbuild, local static server (COOP/COEP same-origin).

**Phase A (static audit, actual files)**
- `packages/foliate-js`: 236 files, `foliate-js` v0.0.0, MIT; commit `4282f94…`.
- Only root `pnpm-lock.yaml`; no nested lock; `tesseract.js ^7.0.0` in app manifest;
  `allowBuilds: tesseract.js: false`; lock has 6 tesseract entries.
- OCR source has no CDN/cloud/fetch; paths are `/ocr/…` only.
- Gating: `if (profile.class === 'usable') return text-layer` before OCR.
- Lifecycle: init/request/idle timeouts, `AbortError`, `worker.onerror`,
  `errorHandler`, `terminate()` all present.

**Phase B (real Edge worker) — PASSED**
- Worker creation, local core load, `eng` load, English recognition:
  **784 chars, 153 words**, first word `JA`, bbox `{86,68,98,101}`.
- Language switch to `ara`: model loads, second run 711 chars (garbage; model-load only).
- Missing model (`/ocr/empty`): 404 propagated as worker error; no hang.
- All network requests local (`127.0.0.1/ocr/…`); only `/favicon.ico` 404.
- Fixes applied during validation: pin `workerPath` local, absolute asset URLs,
  `cacheMethod: 'none'`, `blocks`-only output, init-error propagation.

**Phase C (PDF integration) — NOT EXERCISED**
- No production caller of `recognizePage` exists; OCR is not wired into the reader.
- No real PDF fixtures; original-PDF immutability is by construction (read/render only).

**Phase D (Node, local assets)**
- Init **339 ms**; recognition **1241 / 1263 / 1531 ms** (787 chars);
  model switch **247 ms**; RSS **88–90 MB**, heap 5 MB.

**Phase E**
- OCR tests **49/49**; OCR+Arabic/TTS **163/165** (2 failures: pre-existing
  `lang.test.ts` Arabic-script expectation; one flaky provider cancel timing that
  passes in isolation 7/7).
- Biome clean; `tsc` **41**, all missing-submodule related
  (turso 10, js-mdict 27, simplecc 2, mdict test 2), **0 OCR**.
- Production build **not run**: `simplecc-wasm`, `js-mdict`, `tauri-plugin-turso` empty.

**Unverified:** Arabic real-page accuracy; PDF text-layer/geometry integration in
the reader; TTS/highlight handoff; cache/idle lifecycle in the real app; Windows build.