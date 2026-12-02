# OCR Engine Evaluation — Bilingual Arabic + English (Research Only)

**Date:** 2026-12-02
**Status:** Evaluation/research only. **No OCR implemented. No packages/models installed.
No application source modified. No benchmarks were run** — all performance figures are
either quoted from cited public tests or clearly labeled **ESTIMATE**.
**Bilingual requirement:** Arabic and English are weighted **equally**. A solution that
is strong in only one language is treated as insufficient.

---

## 1. Executive summary

- **No single "easy" engine is excellent at both Arabic and English offline on Windows +
  Android today.** The accurate Arabic engines (Surya, PaddleOCR, EasyOCR, cloud VLMs) are
  heavy Python/ML stacks or online; the light offline engines (Tesseract, Windows.Media.Ocr)
  are good at English and *usable* at Arabic.
- **ML Kit (Android) is disqualified for this project**: its on-device Text Recognition v2
  supports Latin/Chinese/Devanagari/Japanese/Korean **only** — **no Arabic offline**.
- **Recommended architecture:** a **shared Tesseract-family engine** (Tesseract.js WASM in a
  Web Worker, self-hosted `ara` + `eng` models) as the cross-platform baseline, behind a
  provider interface, with **Windows.Media.Ocr as an optional Windows accelerator** where the
  Arabic language pack is installed. **Native Tesseract / PaddleOCR / EasyOCR / Surya are not
  recommended for the first integration** (build/runtime cost, low-end Android).
- **Do not use `ara+eng` combined mode as the default**: independent testing shows adding
  `eng` to Arabic *lowers* Arabic accuracy (67.0% vs 78.3% letters). Detect page/segment
  language and run the matching single model, with fallback to the PDF text layer.

---

## 2. Comparison table

Ratings: **H**igh / **M**edium / **L**ow / **—** not applicable. Accuracy cells are
**relative, evidence-based**, not a controlled benchmark (see §3 for sources).

| Criterion | Tesseract (native) | Tesseract.js (WASM) | Windows.Media.Ocr | ML Kit (Android) | PaddleOCR | EasyOCR | Surya |
|---|---|---|---|---|---|---|---|
| 1. Arabic accuracy | M (best model ~84% letters on scans) | M (same models) | M–H (good on clean print) | **— (no Arabic)** | L–M (reported 81% but ~33% CER in independent test) | L (18.7% CER) | **H** (~3.9% CER) |
| 2. English accuracy | H | H | H | H | H | H | H |
| 3. Arabic diacritics | L (harakat weak) | L | M | — | M | M | M–H |
| 4. Mixed AR/EN page | M (per-language run) | M | M | — | M | M | H |
| 5. Multi-column order | M (needs layout) | M | M (line/word boxes) | — | M | M | H |
| 6. Tables/footnotes/headers | L–M | L–M | M | — | M | M | H |
| 7. Historical Arabic scans | L–M | L–M | M | — | L–M | M | H |
| 8. Word-level boxes | **H** (TSV) | **H** (TSV) | **H** (BoundingRect) | — | H | H | H |
| 9. Offline | H | H (self-hosted) | H | H (but no Arabic) | H | H | H |
| 10. Windows | H | H | **H (native)** | — | M (Python) | M (Python) | M (Python) |
| 11. Android | M (native build) | **H (WebView/WASM)** | — | H (no Arabic) | L (Python) | L (Python) | L (Python) |
| 12. CPU/RAM | M | M–H (WASM) | **L** | L | H | H | H |
| 13. Install size | M (engine+models) | M (WASM ~4 MB + models) | **L (OS)** | L | H | H | H |
| 14. Speed (low/mid HW) | H | M | **H** | H | L | M | L |
| 15. License | Apache-2.0 | Apache-2.0 | OS (Windows) | Apache-2.0 (terms) | Apache-2.0 | Apache-2.0 | GPL-3.0/Apache mix |
| 16. Maintenance | H (mature) | H | M (OS-tied) | H | H | M | M |

---

## 3. Evidence & official documentation

### Tesseract (native) / Tesseract.js
- Official model docs (tessdata_best / fast / main; LSTM-only for v4+):
  https://tesseract-ocr.github.io/tessdoc/Data-Files.html
- `ara.traineddata` (tessdata_best) binary size **22,200,727 bytes (~22 MB)**:
  https://github.com/tesseract-ocr/tessdata_best/blob/main/ara.traineddata
- `script/Arabic.traineddata` (tessdata_best) **26,863,319 bytes (~27 MB)**:
  https://github.com/tesseract-ocr/tessdata_best/blob/main/script/Arabic.traineddata
- Tesseract.js performance/assets (English ~2.95 MB LSTM, core ~3.95 MB; caching; self-host):
  https://github.com/naptha/tesseract.js/blob/master/docs/performance.md
- Tesseract.js v5 loads LSTM-only by default; language data from `4.0.0_best_int`:
  https://github.com/naptha/tesseract.js/issues/806
- **Independent Arabic accuracy test (Tesseract 5.5.4, 12 books 1902–2020, 45,772 letters):**
  eng 0.0%, `ara+eng` fast 67.0%, script/Arabic 73.2%, `ara` fast 78.3%, `ara` tessdata 78.8%,
  `ara` best **84.0%**; screenshots/photos `ara` best **99.5%**; diacritics not scored:
  https://brasspage.com/tesseract-arabic/

### Windows.Media.Ocr
- `OcrResult` (Lines → Words), `OcrWord.BoundingRect` (pixel word boxes):
  https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrresult
  https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrword.boundingrect
- Offline, on-device, word positions; sample overlays word boxes:
  https://learn.microsoft.com/en-us/samples/microsoft/windows-universal-samples/ocr/
- Arabic listed as **Supported** (with English) and RTL shaping handled:
  https://www.dynamsoft.com/web-twain/docs/extended-usage/ocr.html
- Requires the Arabic language pack installed in Windows settings.

### ML Kit Text Recognition v2 (Android)
- Supported languages (Latin, Chinese, Devanagari, Japanese, Korean **only**):
  https://developers.google.com/ml-kit/vision/text-recognition/v2/languages
- Overview ("any Chinese, Devanagari, Japanese, Korean and Latin character set"):
  https://developers.google.com/ml-kit/vision/text-recognition/v2
- **Arabic is not on-device** (cloud only) — confirmed by multiple sources:
  https://stackoverflow.com/questions/62513732/flutter-mlkit-arabic-text-detector
  https://textdet.com/guides/text-detection-android-ios (verified 2026-10-31: "Cyrillic, Arabic, Hebrew, Greek and Thai do not appear")

### PaddleOCR
- Arabic model `arabic_PP-OCRv5_mobile_rec`, **7.6 MB**, Baidu-reported **81.27%** accuracy:
  https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/module_usage/text_recognition.en.md
- Supported languages (Arabic via PP-OCRv5; detector `PP-OCRv5_server_det` ~84.3 MB):
  https://paddleocr.dev/languages
- **Independent Arabic test (PaddleOCR 3.7): 33.5% CER, blank-page bug on 15/49 scans**:
  https://arelion.dev/arabic-ocr/

### EasyOCR
- 80+ languages incl. Arabic; PyTorch-based:
  http://github.com/JaidedAI/EasyOCR
- Independent Arabic test: **18.7% CER** (arelion), 61.4% accuracy (deep.sa):
  https://arelion.dev/arabic-ocr/ · https://deep.sa/compare/arabic-ocr/en

### Surya (reference for the accuracy ceiling)
- Best free engine in independent test (~3.9% CER) but ~14.7 s/page, Python/PyTorch:
  https://arelion.dev/arabic-ocr/

### General bilingual/Arabic OCR context
- KITAB-Bench (Arabic OCR benchmark; VLMs beat EasyOCR/PaddleOCR/Surya by ~60% CER):
  https://arxiv.org/pdf/2502.14949
- OpenITI/Kraken for classical Arabic-script (high-90s on selected texts):
  https://arxiv.org/pdf/1703.09550

---

## 4. Arabic & English support details

- **Arabic is genuinely supported** by: Tesseract (`ara`), Windows.Media.Ocr (Arabic pack),
  PaddleOCR (`ar`), EasyOCR (`ar`), Surya. **Not** by ML Kit on-device.
- **English is supported by all** (including ML Kit).
- **Diacritics (harakat):** weak in Tesseract; better in Windows.Media.Ocr / Surya. If
  Quran/poetry/quoted-law accuracy matters, score with harakat and prefer an engine that
  preserves them.
- **Mixed pages:** run **per-language single models** (detect script per page/segment), not
  `ara+eng` (which degrades Arabic). Keep the PDF's existing text layer as fallback/correction.
- **Reading order / columns:** Tesseract needs layout help; Windows.Media.Ocr gives line/word
  boxes; Surya/PaddleOCR handle layout best but are heavy. A bilingual document model must
  keep per-word boxes + a column/reading-order field.

---

## 5. Sizes (verifiable where cited; otherwise ESTIMATE)

| Component | Size | Source / note |
|---|---|---|
| Tesseract `ara` best traineddata | ~22 MB (22,200,727 B) | GitHub tessdata_best |
| Tesseract `script/Arabic` best | ~27 MB (26,863,319 B) | GitHub tessdata_best |
| Tesseract `ara` fast (Tesseract.js) | ~1.6 MB | EasyInvoiceOCR 2026 |
| Tesseract `eng` fast (Tesseract.js) | ~2.8–2.95 MB | tesseract.js docs/issue |
| Tesseract.js WASM core (SIMD+LSTM) | ~3.8–4.7 MB | tesseract.js docs |
| Windows.Media.Ocr | OS-provided (0 extra) | Windows 10+ |
| ML Kit (per script, bundled) | ~4 MB/script/arch | Google docs (no Arabic) |
| PaddleOCR Arabic rec | 7.6 MB (+ ~84 MB detector) | PaddleOCR docs |
| EasyOCR / Surya | 100s of MB (PyTorch stack) | ESTIMATE |

**Runtime asset strategy:** self-host `ara` + `eng` (fast or best_int), fetch on demand,
cache; never load into the initial bundle.

---

## 6. CPU / RAM / speed (ESTIMATES — not benchmarked here)

- **Windows.Media.Ocr:** lowest CPU/RAM, ~0.3 s/page (quoted, Apple/Windows-class). ESTIMATE:
  <1 s/page on the i7-10th-gen U.
- **Tesseract (native) / Tesseract.js:** moderate; quoted ~0.6–1.1 s/page (native best) and
  slower under WASM. ESTIMATE: 1–3 s/page WASM on the i7-U; RAM ~200–500 MB per worker.
- **PaddleOCR / EasyOCR / Surya:** high CPU/RAM (hundreds of MB to GB), 3–16 s/page. ESTIMATE:
  not viable on low-end Android.
- **ML Kit:** low, real-time — but **no Arabic**, so N/A.
> These are estimates/quoted values, **not** measurements from this machine. Benchmark before
> committing (see §11).

---

## 7. Licensing & redistribution

| Engine | License | Notes |
|---|---|---|
| Tesseract / Tesseract.js | Apache-2.0 | Permissive; models same repo. |
| Windows.Media.Ocr | OS API (Windows) | No bundling; requires OS + language pack. |
| ML Kit | Apache-2.0 + Google terms | Closed model; metrics disclosure; no Arabic offline. |
| PaddleOCR | Apache-2.0 | Models Apache-2.0. |
| EasyOCR | Apache-2.0 | Models vary. |
| Surya | GPL-3.0 / Apache mix | GPL is a **copyleft risk** for a distributed app. |
> Readest is AGPL-3.0; Apache-2.0 components are compatible. GPL-3.0 (Surya) is compatible
> with AGPL but adds obligations — avoid for the first integration.

---

## 8. Compatibility

- **Windows:** Tesseract (native or WASM) ✓, Windows.Media.Ocr ✓ (native, best), PaddleOCR/EasyOCR/Surya
  possible but heavy, ML Kit ✗.
- **Android:** Tesseract.js (WASM in WebView) ✓, native Tesseract (build effort) ~, ML Kit ✓ but
  **no Arabic**, PaddleOCR/EasyOCR/Surya ✗ (Python, too heavy).
- **Web:** Tesseract.js ✓.

---

## 9. Advantages / disadvantages

- **Tesseract.js (WASM):** + one shared engine for Win/Android/Web, no native build, word boxes,
  offline, Apache-2.0. − WASM slower, ~4 MB core + multi-MB models, Arabic diacritics weak.
- **Native Tesseract:** + faster, full TSV boxes. − native build/packaging per platform.
- **Windows.Media.Ocr:** + fastest/lightest on Windows, native word boxes, Arabic supported. −
  Windows-only, needs language pack, OS-tied maintenance.
- **ML Kit:** + fast, real-time. − **no Arabic offline** → disqualified.
- **PaddleOCR / EasyOCR / Surya:** + best Arabic accuracy (Surya). − heavy Python/ML, high
  CPU/RAM, slow on low-end, packaging complexity (Surya GPL).

---

## 10. Recommended architecture

**One shared engine family (Tesseract) + optional platform accelerator**, behind a provider
interface (`OCRProvider { recognizePage(image, lang) → { words:[{text,box}], lines, order } }`):

1. **Baseline (all platforms): Tesseract.js in a Web Worker**, self-hosted `ara` + `eng`
   (best_int), page-by-page, **off the main thread** (UI never blocks), with **progress +
   cancellation**, **sidecar cache** keyed by book hash + page + OCR version, **original page
   images preserved**, and **fallback to the PDF text layer** when OCR is empty/low-confidence.
2. **Windows accelerator (optional, Phase 2, needs approval): Windows.Media.Ocr** when the
   Arabic pack is present (faster, native boxes). Selected via the same provider interface.
3. **Excluded:** ML Kit (no Arabic). **Deferred:** native Tesseract, PaddleOCR, EasyOCR, Surya
   (revisit only if accuracy/perf targets demand, with approval for the dependency/build cost).

**Shared vs platform-specific:** prefer **one shared engine (Tesseract family)** for a
consistent bilingual document model and lower maintenance; add **platform-specific engines only
as accelerators** where they clearly beat the baseline on the bilingual bar (Windows.Media.Ocr).
This avoids per-platform divergence while not blocking the fast Windows path.

---

## 11. Recommended implementation path (for a later, approved phase)

1. Add `OCRProvider` interface + `TesseractJsProvider` (worker, self-hosted models, progress/cancel).
2. Page detection: render page at sufficient DPI; detect "no/insufficient text layer".
3. Sidecar cache (book hash + page + version); preserve original images; never mutate the PDF.
4. Feed OCR words into the existing TTS text pipeline + search + annotation; draw highlights from
   word boxes; keep a `column`/`readingOrder` field and per-word language (`ar`/`en`).
5. Fallback/correction to the PDF text layer; expose "OCR this page/chapter/book" with progress.
6. **Benchmark** on the i7-U/16 GB machine and a mid-range Android device before/after enabling
   Windows.Media.Ocr; measure CER for Arabic and English separately on mixed pages.
7. Only then evaluate native Tesseract / Surya if targets are unmet (separate approval).

---

## 12. Major risks & unknowns

- **Arabic accuracy is the binding constraint.** Tesseract ~84% letters (best) on historical
  scans is *usable but not great*; diacritics are weak. Surya is better but too heavy for now.
- **WASM speed/memory** on low-end Android is unverified (ESTIMATE only).
- **Windows.Media.Ocr Arabic quality** depends on the installed language pack and print quality;
  not benchmarked here.
- **Mixed-page language detection** must be per page/segment; a single misclassification sends a
  page to the wrong model.
- **Reading order for multi-column/RTL** needs a layout step; word boxes alone don't give order.
- **Licensing:** Surya GPL is a distribution consideration; Tesseract/Windows.Media.Ocr are clean.
- **No benchmarks were run**; all numbers are quoted or estimated and must be validated.

---

## 13. Public-domain benchmark sources (for later; not downloaded)

- **Arabic:** Arabic Wikisource public-domain works (CC BY-SA 4.0 transcription):
  https://huggingface.co/datasets/Bayanat-Labs/arabic-wikisource-pd
- **Arabic page images + reference pairs:** Bayanat Labs Arabic Document Atlas (institution
  public-domain images; CC BY 4.0 / CC BY-SA 4.0):
  https://www.bayanatlabs.com/open/arabic-document-atlas
- **Arabic (NYU):** Arabic Collections Online (public-domain assertion).
- **Arabic research benchmark:** KITAB-Bench (8,809 samples) — https://arxiv.org/pdf/2502.14949
- **English:** Project Gutenberg (public domain) and Internet Archive scanned books.
- **Mixed AR/EN:** construct a small set from the above + typeset bilingual pages; score Arabic
  and English CER separately, and score reading order on multi-column pages.

> No datasets were downloaded and no dependencies installed, per the task restrictions.

---

## 14. Bottom line

Use **Tesseract (Tesseract.js WASM) as the shared bilingual baseline** with
**Windows.Media.Ocr as an optional Windows accelerator**; **exclude ML Kit** (no offline Arabic);
**defer** the heavy ML engines. This is the only path that keeps Arabic and English on equal
footing, stays offline, preserves word coordinates, and fits Windows + Android without large new
dependencies — pending real benchmarks and your approval before implementation.

---

## 15. Benchmark update (2026-12-02) — recommendation refined, not changed

A controlled Tesseract.js benchmark was executed (isolated, synthetic public-domain pages; see
`OCR_BENCHMARK.md` for full method and numbers). Key measured outcomes:

- **Per-language single models beat the combined model for Arabic.** On Arabic pages, `ara` avg
  CER **0.24** vs `ara+eng` **0.30**; `ara+eng` also worse on mixed (0.67 vs 0.48), diacritics
  (0.60 vs 0.53), columns (0.43 vs 0.35). **Do not default to `ara+eng`.**
- **English is perfect** with `eng`/`ara+eng` (CER 0.0); `ara` alone fails on English (0.93).
- **Arabic clean pages perfect** with `ara` (0.0); degraded Arabic good with `ara` (0.058).
- **Diacritics weak** for all (best `ara` 0.53) — a diacritic-aware engine is needed if required.
- **Multi-column order fails** with default Tesseract.js (columns interleaved) — a layout step is
  required.
- **Word boxes available** on all outputs (accuracy unverified).
- **Memory ~167 MB** with both models loaded; cold load ≤1.7 s; per page 0.1–1.5 s on the i7-U.
- **Models (actual):** `ara` 1.58 MB gz / 2.38 MB extracted; `eng` 2.82 MB gz / 4.96 MB extracted.

**Refined recommendation:** keep the Tesseract-family shared baseline and the ML-Kit exclusion,
but **select the model per page/segment** (not combined), **add a reading-order/layout step** for
multi-column pages, and treat diacritics as a known gap. Android remains unverified. No change to
the engine family; only the configuration guidance is tightened.

## Integration validation update (2026-12-02)

- **Real Edge worker verified:** local core + `eng` + `ara` load; English page recognized
  (784 chars, 153 word boxes); missing model → 404 error propagated; no CDN traffic.
- **Node timing (this machine):** init 339 ms, recognition 1.24–1.53 s/page, model switch
  247 ms, RSS 88–90 MB.
- **Not validated:** real Arabic accuracy (no verified sample), PDF/reader integration,
  TTS/highlight handoff, Windows production build (other submodules empty).
- **Configuration requirements discovered:** `workerPath`/`corePath`/`langPath` must be
  absolute same-origin URLs; `cacheMethod: 'none'` for deterministic model-failure tests;
  cross-origin isolation (COOP/COEP) is recommended for WASM threads.