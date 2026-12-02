# OCR Integration Plan — Readest (Revised, NOT implemented)

**Date:** 2026-12-02 (revised)
**Status:** Plan only. **No source modified, no deps added, no native Tesseract.**
Provisional engine: **Tesseract.js** (WASM in a Web Worker). Evidence: English = preliminary
real-world; Arabic = synthetic only; mixed/Android = unverified. **Not production-ready; Arabic
accuracy not verified.**

---

## 1. PDF text-layer usability test (measurable; presence/absence is NOT the criterion)

Extract the text layer via pdf.js `page.getTextContent()` and compute a `TextLayerProfile`:
- `charCount` (non-whitespace), `wordCount`, `itemCount`
- `alnumRatio`, `replacementRatio` (U+FFFD), `controlRatio` (C0/C1/PUA)
- `scriptFrac` (fraction of letters in the book’s expected script(s))
- `bboxCoverage` (union area of item boxes / page area)
- `orderScore` (Kendall τ between item order and geometric top→bottom, LTR/RTL sort)

Classify (thresholds versioned, in `scannedPage.ts`):
| Class | Rule (example defaults) |
|---|---|
| **empty** | `itemCount==0` or `charCount < 20` |
| **corrupted** | `replacementRatio > 0.05` or `controlRatio > 0.10` or `alnumRatio < 0.5` |
| **sparse** | `bboxCoverage < 0.05` or `wordCount < 15` **while** rendered ink ratio `> 0.02` |
| **misordered** | `orderScore < 0.6` |
| **usable** | none of the above |

OCR fallback triggers **only** for empty/corrupted/sparse/misordered. A page with a short but valid
text layer (e.g., a title page) stays on the text layer. Ink ratio = fraction of non-white pixels in
a 64px thumbnail render.

## 2. Coordinate mapping (exact)

Define one module `src/services/ocr/ocrGeometry.ts` (pure, tested). Symbols: PDF user space (points,
origin bottom-left), canvas backing px (origin top-left), CSS/viewport px, device pixel ratio `DPR`,
render scale `S` (canvas px per CSS px), rotation `R∈{0,90,180,270}`, cropBox `C`.

- **Render:** `viewport = page.getViewport({ scale: S*DPR, rotation: R })` (pdf.js applies cropBox).
  Canvas size = `viewport.width × viewport.height`. OCR runs on canvas backing px.
- **canvas → PDF points:** `p_pdf = viewport.convertToPdfPoint(x_px, y_px)` (handles R and crop).
- **PDF points → viewport CSS px (display):** `p_css = displayViewport.convertToViewportPoint(x_pdf,y_pdf)`
  where `displayViewport = page.getViewport({ scale: displayScale, rotation: displayRotation })`.
- **OCR word box → Overlayer:** build the synthetic text-layer span at `p_css` (display viewport), so
  Overlayer highlights a **DOM range** (no manual px math); the span carries `data-ocr-word=i`.
- Rotation/crop/zoom/DPR are all inside pdf.js viewport; `DPR` only affects canvas backing, not CSS.
- Tests: R=0/90/180/270; crop offsets; DPR=1/1.5/2/3; zoom 0.5–3; round-trip canvas→pdf→canvas.

## 3. Mixed-language processing (no per-page single-lang assumption; no routine `ara+eng`)

- OCR returns per-word `text` + `bbox`. Compute per-word Unicode script (`Arabic`/`Latin`/other).
- Group words into **lines/paragraphs** by geometry (y-overlap, x-gap), then per paragraph compute
  `arabicFrac`. Plan **runs** (`planLangRuns`):
  - `arabicFrac ≥ 0.6` → `ara`; `≤ 0.2` → `eng`; `0.2–0.6` (mixed) → **split by script runs** and
    OCR each run with its own model (crop to run bbox), not `ara+eng`.
  - `ara+eng` only if the user explicitly overrides or region split fails.
- Store per-word `script` + `dir` (`rtl`/`ltr`); process in **logical order**, never reorder.
- Tests: Arabic paragraph with English sentence; English paragraph with Arabic phrase; number/date
  tokens; mixed line with both scripts.

## 4. TTS integration (OCR words → existing mark pipeline; offsets → boxes)

- Inject a synthetic text layer: one `<span data-ocr-word=i>` per OCR word, in **reading order**,
  positioned via §2. `doc.body.textContent` then contains the OCR text, so existing foliate `TTS`
  and `parseSSMLMarks` work unchanged.
- **Mark↔word:** mark index `i` = OCR word `i` (same order). Engine boundary `charIndex` → word index
  via existing `extractSpeechWords(mark.text)` + `findSpeechWordIndexAt` (unchanged).
- **Word→box:** word index → OCR word → span → Overlayer range (existing highlight path).
- **Arabic:** OCR Arabic text passes through `src/utils/arabicText.ts` (NFC + tatweel) before
  synthesis; `mapSpokenOffsetToSource` maps spoken offsets back to original OCR word offsets.
  English untouched. Existing Arabic/word-boundary work preserved.
- Tests: OCR Arabic TTS word highlight; OCR English TTS; mixed paragraph; offset round-trip.

## 5. Highlighting (RTL, mixed, diacritics, punctuation, Unicode)

- Overlayer highlights **DOM ranges**; spans get `dir="rtl"` for Arabic runs, `dir="ltr"` for Latin,
  so RTL/mixed render correctly via CSS bidi (logical order preserved).
- Word spans use **grapheme clusters** (`Intl.Segmenter`) so diacritics/combining marks and
  surrogate pairs (emoji) are never split; punctuation stays attached to its word span.
- Diacritics are preserved in the span (never stripped from display).
- Regression tests: RTL word highlight; mixed-direction line; diacritized word (single cluster);
  trailing punctuation; emoji surrogate pair; English LTR unchanged.

## 6. Fallback & failure handling (OCR never breaks normal use)

- OCR is **optional, default off**, PDF-only. Every OCR path is wrapped: on error/timeout/worker
  crash → log, mark page “OCR unavailable”, **keep the original text layer / normal viewing/TTS**.
- OCR results are stored **separately** (cache) and removable; the original PDF is **never** mutated
  or rewritten. If layer injection fails, remove the layer and continue.
- Worker crash → recreate on next request; cancellation → terminate, no side effects.

## 7. Resource management

- **Worker lifecycle:** one OCR worker, created on first use, reused; **idle timeout 60s → terminate**
  to free memory; recreated on demand.
- **Models:** lazy per language; **at most one language loaded** — switching language terminates the
  worker (unload) then reloads, capping memory.
- **Cancellation:** `AbortSignal` → terminate worker; page marked cancelled.
- **Cache:** IndexedDB/Cache API, LRU, **max 200 pages / 100 MB**, keyed `bookHash+page+ocrVersion`;
  cleared on version bump.
- **Memory pressure:** on `memorypressure`/low `navigator.deviceMemory` → terminate worker + disable
  OCR with a message. Windows: 75–167 MB acceptable. Android: conservative (one model, lower DPI),
  **unverified**.

## 8. Packaging (bundle vs lazy local assets; actual sizes)

Actual measured: `tesseract.js` **1.35 MB**; `tesseract.js-core` **43.17 MB** (all variants; **one
variant ≈ 6.4 MB**: `*-lstm.wasm.js` 3.72 MB + `.wasm` 2.72 MB); models **7.34 MB extracted**
(`ara` 2.38 + `eng` 4.96) / **4.4 MB gz** (1.58 + 2.82).

| Option | App size impact | Offline-first | Notes |
|---|---|---|---|
| A. Bundle all | +~15 MB (1 variant + models) | Works first-run | Larger install; simple |
| B. **Lazy local assets** (recommended) | +0 bundle; assets in `public/ocr` served locally | Offline after install; first OCR reads local assets | Smaller initial; Tauri must bundle `public/ocr` (no CDN) |

**Recommendation:** Option B (lazy local assets, one core variant), no CDN, assets shipped in the
Tauri bundle. `tesseract.js` is the only npm dep (1.35 MB).

## 9. Platform verification (Windows impl; Android separate)

- **Windows:** implement + validate on the i7-U/16 GB machine (OCR a scanned page, time, memory,
  highlight, TTS).
- **Android:** **not claimed.** Exact test before any support claim: physical mid-range device
  (e.g., 4 GB RAM) + a low-end device (2–3 GB), install the Tauri build, OCR a scanned PDF page,
  confirm WebView WASM works, measure time/peak memory, confirm no crash/OOM, confirm TTS + highlight
  + cancellation. Only after passing on both → claim Android support.

## 10. Files to modify (future) & delivery order

New: `src/services/ocr/{types.ts,ocrGeometry.ts,scannedPage.ts,TesseractJsProvider.ts,OCRService.ts,ocrCache.ts}`,
`src/workers/ocr.worker.ts`, `src/services/ocr/ocr-worker-protocol.ts`, `src/app/reader/utils/ocrTextLayer.ts`,
`public/ocr/*`, tests under `src/__tests__/services/ocr/*` + `src/__tests__/workers/ocr-*`.
Edit: `src/libs/document.ts` (`renderPageToCanvas`), `FoliateViewer.tsx`, `annotatorUtil.ts`/`globalAnnotations.ts`,
`useTTSControl.ts`/`TTSController.ts`, `src/types/book.ts` (`ocrEnabled=false`), `TTSPanel.tsx`/new `OCRPanel.tsx`,
`package.json` (+`tesseract.js`).

Order: scaffold provider+worker+assets (flag, unused) → geometry+scanned test → render API → OCR layer+highlight →
TTS/search+Arabic reuse → cache/progress/cancel/settings → unit+worker tests + Windows manual (Android unverified).