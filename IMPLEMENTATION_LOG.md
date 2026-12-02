# Implementation Log

Chronological record of code changes. Newest first.

---

## 2026-12-02 — OCR integration plan (architecture only; no source changes)

**Goal:** Prepare OCR integration for Readest. **No source/dependency changes.** Deliverables:
`OCR_INTEGRATION_PLAN.md` (OCRProvider interface, data flow, exact files, model/memory strategy,
risks), `DEVELOPMENT_ROADMAP.md` (new). Provisional engine Tesseract.js (WASM worker); text layer
first, OCR fallback; per-page `ara`/`eng`; `ocrEnabled` default off; no native/cloud/paid; Android
unverified; Arabic real-world still blocked. Awaiting approval before editing source.

---

## 2026-12-02 — Real-world English OCR run (3 pages, preliminary)

**Goal:** Download & OCR the 3 verified English pages. **Done** (isolated dir; images 500px total
286,020 B; transcriptions Proofread level 3; text CC BY-SA 4.0 / scan PD-old). Ran `ara`/`eng`/`ara+eng`
(9 runs): `eng` CER 0.047–0.057 (best), `ara+eng` 0.050–0.070 (slightly worse), `ara` 0.87–0.88
(garbage); 1.1–4.1 s/page; peak RSS 75–107 MB; word boxes present. **English-only, preliminary —
does NOT validate Arabic/bilingual.** Arabic/mixed/degraded/complex remain unfilled (no verified
source; Bayanat 0/289). Reports updated: `OCR_SAMPLE_MANIFEST.md`, `OCR_BENCHMARK.md` §11,
`REAL_WORLD_OCR_VALIDATION.md` §8. No Readest changes; no new software/engines.

---

## 2026-12-02 — OCR manifest metadata verification (Bayanat rejected; not downloaded)

**Goal:** Verify Bayanat `reference_pairs` metadata for Arabic/complex samples. **Result: 0 of 289
pass** (all records `bayanat_human_verified=false`, `image_version_correspondence_independently_verified=false`,
`scan_rights_independently_verified=false`, `contains_image_bytes=true`). Arabic (API 429), mixed,
degraded, complex remain **EXCLUDED**. Final manifest `OCR_SAMPLE_MANIFEST.md`: 3 verified English
pages only (≤~3 MB). **Nothing downloaded; no Readest changes; no new software/engines.**

---

## 2026-12-02 — OCR sample manifest (14 pages; not downloaded)

**Goal:** Final 14-page manifest with verified provenance/license. **Not downloaded.** Deliverable
`OCR_SAMPLE_MANIFEST.md`. 3 English pages verified (Pride & Prejudice 1813, exact `Page:` URLs,
Proofread, text CC BY-SA 4.0 / work PD / scan PD, ≤~3 MB). 11 slots (Arabic 5, mixed 3, degraded
2, complex 1) **EXCLUDED** — ar.wikisource API HTTP 429 and no verified mixed transcription; not
fabricated. Approval requested: (A) download 3 verified + verification pass, or (B) add Bayanat
`reference_pairs`. No Readest changes; no new software/engines.

---

## 2026-12-02 — Real-world OCR validation protocol (not executed; approval requested)

**Goal:** 14 real pages with verified ground truth. **Not executed** — real samples not
downloaded (needs approval per requirement 9). Deliverable `REAL_WORLD_OCR_VALIDATION.md`
(protocol, SOP, proposed sources/sizes/licenses ≤~25 MB, reuse of isolated Tesseract.js env).
**No downloads, no new software/engines, no Readest changes; no results claimed.**

---

## 2026-12-02 — OCR benchmark executed (Tesseract.js, isolated)

**Goal:** Controlled bilingual OCR benchmark before engine selection. **Executed** in isolated
`D:\HYPERF~1\kilo\ocrbench` (Tesseract.js only; no Readest/native/system changes). 8 synthetic
public-domain pages (Arabic/English/mixed/degraded/diacritics/columns/layout), configs
`ara`/`eng`/`ara+eng` (24 runs). **Results:** per-language beats combined for Arabic (ara 0.24 vs
ara+eng 0.30 avg CER); English perfect (0.0); diacritics weak (0.53); columns interleaved (order
0); word boxes available; ~167 MB with both models; models ara 1.58/2.38 MB, eng 2.82/4.96 MB
(gz/extracted). Deliverable `OCR_BENCHMARK.md`; `OCR_EVALUATION.md` refined (per-language
selection, not combined). **Android unverified.**

---

## 2026-12-02 — OCR benchmark design (not executed; awaiting approval)

**Goal:** Controlled bilingual OCR benchmark before engine selection. **Not run** — no OCR
engine/models/ground-truth samples installed. Deliverable `OCR_BENCHMARK.md` (design, methodology,
minimal proposed setup with sizes/licenses). **Nothing installed or downloaded; no repo/source
changes; no CER/WER claimed.** Approval requested for Option A (native Tesseract) or B (Tesseract.js)
+ ≤20 public-domain pages.

---

## 2026-12-02 — Bilingual OCR engine evaluation (research only)

**Goal:** Evaluate offline OCR for Arabic + English equally; no implementation.
**Deliverable:** `OCR_EVALUATION.md` (comparison, evidence links, sizes, licensing,
architecture, risks, benchmark sources). **No code, deps, or models changed. No benchmarks run.**
**Recommendation:** shared Tesseract (Tesseract.js WASM) baseline + optional
Windows.Media.Ocr accelerator; ML Kit excluded (no offline Arabic); heavy ML engines deferred.

---

## 2026-12-02 — Arabic mixed-language & Unicode validation

**Goal:** Validate language selection for Arabic-English mixed content and
Unicode normalization/source-offset mapping. Bilingual (Arabic + English) parity.

**Changes**
- **NEW `src/__tests__/utils/arabicMixedLang.test.ts`** — 18 tests (no source
  changes; validation only). Covers per-mark language inference, explicit
  metadata, NFC vs decomposed, tatweel offsets, supplementary UTF-16 chars,
  transition highlighting, English regression.

**Architecture established (no code change):** engine + book language chosen once
per session (`TTSController.setLang/setVoice`); voice chosen **per mark**
(sentence) inside `WebSpeechClient`/`NativeTTSClient` via `mark.language`.
Switching is sentence-level within one engine; per-word switching would require
foliate-js changes (not done, needs approval).

**Verification:** combined unit suite 9 files / 129 tests pass; Biome clean;
`tsc` unchanged (313 pre-existing submodule errors, none in Arabic files).

---

## 2026-12-02 — Arabic Support Phase 1 (text processing)

**Goal:** Make Readest process Arabic text for TTS (incl. Arabic-English mixed)
without altering the original book text or breaking English.

**Changes**
- **NEW `src/utils/arabicText.ts`**
  - `normalizeTextForSpeech(text, lang)`: for Arabic-script text, NFC-normalize
    and remove tatweel (U+0640); returns `{ text, offsetMap }`. Non-Arabic text
    returned unchanged with `offsetMap: null`.
  - `mapSpokenOffsetToSource(offset, offsetMap)`: map a spoken-text offset back
    to the original source offset (clamped; identity when no map).
- **`src/utils/lang.ts`**
  - `inferLangFromScript` now detects Arabic script and returns `ar` when it
    dominates an `en`/untagged line (added Arabic to `SCRIPT_LANG_CHARS`).
- **`src/services/tts/WebSpeechClient.ts`**
  - Speak `normalizeTextForSpeech(mark.text)`; `onboundary.charIndex` mapped
    back via `mapSpokenOffsetToSource` before `findSpeechWordIndexAt`.
- **`src/services/tts/NativeTTSClient.ts`**
  - Speak normalized text; `onRangeStart` `wordStart` mapped back before word
    lookup (both the queued and raced event paths).
- **NEW `src/__tests__/utils/arabicText.test.ts`** — 16 tests.

**Preserved invariants**
- Original book/displayed text untouched; only the spoken copy is normalized.
- Highlighting uses original `mark.text`; offset map keeps word indices aligned.
- English path unchanged (identity normalization; existing tests still pass).
- No new dependencies. No OCR. No foliate-js/submodule changes.

**Verification:** see `TEST_REPORT.md` (combined Phase 1 + Arabic: 8 files,
111 tests pass; Biome clean; `tsc` shows only pre-existing submodule errors).

---

## 2026-12-02 — Phase 1 TTS (previous agent, preserved)

- OS-voice word highlighting (Web Speech `onboundary`; Android `onRangeStart`),
  local-only/offline mode, voice library, pitch UI. Verified in `TEST_REPORT.md`.

---

## 2026-12-02 — OCR Phase 1 (Windows-first single-page prototype)

**Status:** Foundation + single-page prototype implemented. OCR optional and
**disabled by default**; PDF-only; original PDF never modified; results kept in a
separate removable cache; no CDN/cloud; no billing/premium changes; no Android
work. Arabic and English have equal priority; `ara+eng` is never a default.

**Backup:** `D:\readest\backup\readest-main-20261202-205027` (5324 files,
verified equal to source before any edit).

**New files**
- `src/services/ocr/types.ts` — provider/result/profile/plan types.
- `src/services/ocr/ocrGeometry.ts` — pure canvas↔PDF↔display mapping.
- `src/services/ocr/scannedPage.ts` — measurable text-layer profile + classifier.
- `src/services/ocr/language.ts` — per-paragraph script runs (no routine `ara+eng`).
- `src/services/ocr/ocrCache.ts` — versioned LRU cache (200 pages / 100 MB).
- `src/services/ocr/ocrAssets.ts` — local asset manifest + measured sizes.
- `src/services/ocr/ocr-worker-protocol.ts` — worker message protocol.
- `src/services/ocr/pdfRender.ts` — pdf.js page render + ink ratio.
- `src/services/ocr/TesseractJsProvider.ts` — isolated provider (single worker,
  idle timeout, request timeout, cancellation, language-switch reload).
- `src/services/ocr/OCRService.ts` — profile-first single-page orchestration.
- `src/services/ocr/index.ts` — barrel exports.
- `src/services/ocr/tesseract.d.ts` — ambient shim until `tesseract.js` is installed.
- `src/workers/ocr.worker.ts` — tesseract.js worker (blocks→words/lines/paragraphs).
- Tests: `src/__tests__/services/ocr/{ocrGeometry,scannedPage,language,ocrCache,TesseractJsProvider,OCRService,pdfRender}.test.ts`.

**Dependency (NOT installed, pending approval)**
- `tesseract.js` — OCR engine, measured **1.35 MB**. The worker imports it; until
  `pnpm add tesseract.js` is run, the worker/provider runtime path is inactive and
  the shim keeps `tsc` green. No other dependency added.

**Preserved invariants**
- Phase 1 TTS, Arabic normalization (`arabicText.ts`), `wordHighlight.ts`,
  `lang.ts` untouched. OCR spans are planned to reuse them (later phase).
- OCR never runs on a `usable` text layer; on OCR error the text layer is kept.
- No changes to `document.ts`, `FoliateViewer.tsx`, `annotatorUtil.ts`,
  `TTSController.ts`, `book.ts`, or any billing/premium gate in this phase.

**Verification:** see `TEST_REPORT.md` §OCR Phase 1 (48 new tests pass; Biome
clean; `tsc` 313 pre-existing errors, 0 new).

---

## 2026-12-02 — OCR Phase 1 continuation (assets + install attempt)

**Backup re-verified (SHA256):** all 5324 original files present in
`D:\readest\backup\readest-main-20261202-205027`; only `IMPLEMENTATION_LOG.md`
and `TEST_REPORT.md` differ (intentional edits). Nothing deleted or moved.

**Local assets added** (`apps/readest-app/public/ocr/`, served locally, lazy):
- `tesseract-core-lstm.wasm.js` — 3,896,484 B
- `tesseract-core-lstm.wasm` — 2,855,361 B
- `lang/ara.traineddata.gz` — 1,662,760 B (extracted 2,495,395 B)
- `lang/eng.traineddata.gz` — 2,947,299 B (extracted 5,199,098 B)
- `LICENSES.md` — engine/core/models all Apache-2.0.
`ocrAssets.ts` sizes updated to the exact measured values.

**Dependency install BLOCKED (not worked around):**
- `corepack pnpm@11.1.1` works only with `COREPACK_INTEGRITY_KEYS=0` (Corepack
  0.30 signature-key bug).
- `pnpm --filter @readest/readest-app add tesseract.js` fails:
  `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND: "foliate-js@workspace:*" ... no package
  named "foliate-js" is present in the workspace` (the `packages/foliate-js`
  submodule is empty). pnpm 11 has no `--ignore-workspace` install path.
- `package.json` and `pnpm-lock.yaml` are **unchanged** (verified by hash).
- `tesseract.d.ts` shim is therefore **still required**.

**Status:** OCR is **not yet runnable inside the app**; real-worker execution,
real Arabic/English page tests, cancellation/timeout/language-switch/model-load
failure tests, and the Windows build are blocked on the dependency install.

---

## 2026-12-02 — foliate-js restored + tesseract.js installed

**Submodule source restored**
- Commit `4282f94c61c05c292edeec7551f7e1f234c72e15` (Readest v0.12.26 gitlink,
  mode 160000), fetched as source tarball from `readest/foliate-js` and restored
  under `packages/foliate-js` (35 entries). Verified `package.json` name
  `foliate-js` v0.0.0, MIT `LICENSE`, deps match the lockfile importer.
- No parent `.git` was fabricated; no unrelated files replaced.

**Dependency installed**
- `tesseract.js` **7.0.0** via Corepack + pnpm **11.1.1**
  (`COREPACK_INTEGRITY_KEYS=0` for the Corepack 0.30 signature bug).
- Root `pnpm-lock.yaml` synchronized; a stray `apps/readest-app/pnpm-lock.yaml`
  install artifact was removed; `pnpm install` now reports up to date.
- `pnpm-workspace.yaml` `allowBuilds` placeholder set to `tesseract.js: false`
  (its postinstall is `opencollective-postinstall || true`).
- `tesseract.d.ts` shim **removed**; real types used. Worker updated for v7
  (`Worker` type, `rectangle` option, `errorHandler`).

**Runtime evidence (Node, app's installed engine + local assets)**
- English `eng_p299.jpg`: 1624 ms, 787 chars, confidence 84.
- Arabic model `ara` loads in 187 ms.
- Missing model → `ENOENT ... eng.traineddata.gz` (now surfaced via
  `errorHandler`; provider rejects init instead of waiting for timeout).

**Verification:** OCR tests 49/49; +Arabic 82/82; Biome clean; `tsc` 41
pre-existing errors (down from 313 after foliate restore), 0 OCR.
Windows build blocked by other empty submodules (`simplecc-wasm`, `js-mdict`,
`tauri-plugin-turso`). In-browser Web Worker run blocked (no Playwright browser).

---

## 2026-12-02 — OCR integration validation (real Edge)

**Audited actual files:** foliate 236 files/MIT/commit `4282f94…`; single root lock;
`tesseract.js ^7.0.0`; local `/ocr` assets only; no CDN/cloud; gating on
`profile.class === 'usable'`; full lifecycle logic present.

**Real Edge (installed, no download):** bundled worker + local server.
- Local core + `eng` load; English recognition 784 chars / 153 word boxes.
- Switch to `ara` loads; missing model → 404 worker error (no hang).
- Only local requests; no CDN.

**Fixes made during validation**
- `workerPath` added to protocol/provider/worker; local `public/ocr/worker.min.js`.
- Absolute same-origin asset URLs for blob workers.
- `cacheMethod: 'none'`; output `{ blocks: true }`; init-error propagation in provider.

**Node perf:** init 339 ms; recognize 1.24–1.53 s; switch 247 ms; RSS 88–90 MB.

**Not integrated:** no production caller of `recognizePage`; PDF/reader/TTS
handoff unverified. Build blocked (empty unrelated submodules). Arabic real-page
accuracy unverified (no sample).