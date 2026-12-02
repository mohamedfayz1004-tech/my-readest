# OCR Benchmark — Results (Tesseract.js, Bilingual Arabic + English)

**Date:** 2026-12-02
**Status:** **Executed.** Tesseract.js only (Option B), fully isolated in `D:\HYPERF~1\kilo\ocrbench`
(outside the Readest repo). **No Readest source/package/lockfile changes. No native Tesseract.
No system-wide changes. Android NOT tested (no device).**
**Ground truth:** synthetic pages rendered from **public-domain text** with built-in Windows GDI+
(Uniscribe shaping) — the reference is the exact logical text rendered, so it is verified by
construction. This is a **synthetic** benchmark, not real scans (see Limitations).

---

## 1. Environment & exact procedure

- **Machine:** Windows, Intel Core i7 10th-gen U, 16 GB RAM, integrated GPU.
- **Runtime:** Node v22.13.1; `tesseract.js` installed in the isolated dir (`npm i tesseract.js`,
  13 packages, 0 vulnerabilities). Models downloaded by Tesseract.js (gzip) into the isolated
  `models/` cache. **Nothing installed in the Readest project.**
- **Sample rendering:** `render_samples.ps1` (PowerShell + System.Drawing) reads `samples.json`
  (UTF-8) and draws each page; low-res samples are downscaled to 55% and saved as JPEG q35.
- **Runner:** `benchmark.js` (Node) — for each language config it creates a worker
  (`createWorker(lang, 1, { cachePath, gzip:true, logger })`), recognizes every sample with
  `{ blocks: true }`, records metrics, then terminates the worker.
- **Exact commands:**
  ```
  # isolated dir
  npm init -y
  npm install tesseract.js
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File render_samples.ps1
  node benchmark.js
  ```
- **Configs:** `ara`, `eng`, `ara+eng` — each run on **all 8 samples** (24 recognize calls).

## 2. Samples (8 pages, public-domain text; ≤20 limit respected)

| id | Content | Type | Reference lines |
|---|---|---|---|
| eng_clean | Austen, *Pride & Prejudice* (PD) | English clean | 1 |
| ara_clean | al-Mutanabbi (PD, 10th c.) | Arabic clean | 1 |
| mixed_clean | Arabic + English mixed | Mixed | 1 |
| ara_diacritics | Arabic with harakat | Diacritized | 1 |
| eng_lowres | English, 55% + JPEG q35 | Degraded | 2 |
| ara_lowres | Arabic, 55% + JPEG q35 | Degraded | 1 |
| ara_columns | Two Arabic columns | Multi-column | 2 |
| page_footnote | Arabic header + body + footnote + page no. | Layout | 4 |

## 3. Model & runtime sizes (actual bytes)

| Model | Compressed (.gz) | Extracted (.traineddata) |
|---|---|---|
| `ara` (best_int) | **1,661,906 B (~1.58 MB)** | **2,495,395 B (~2.38 MB)** |
| `eng` (best_int) | **2,952,873 B (~2.82 MB)** | **5,199,098 B (~4.96 MB)** |
| Tesseract.js core (WASM) | ~4 MB (not re-measured; from package) | — |

## 4. Methodology

- **CER** = Levenshtein(S,D,I)/N_ref on NFC, whitespace-collapsed text. **WER** analogous on
  whitespace tokens. Reported **raw** (diacritics/tatweel kept) and **normalized** (tatweel
  removed, alef/yaa folded, Arabic-Indic digits → ASCII). Raw and normalized were **identical**
  on these samples except `page_footnote` (0.0175 vs 0.0175) — normalization did not change
  scores here.
- **Reading order:** reference lines matched against OCR lines; `orderAccuracy` = fraction of
  matched line pairs in increasing position. Meaningful only where OCR line segmentation is
  comparable (the `page_footnote` layout sample). Single-column samples score 0 on
  `lineRecall` because Tesseract re-wraps lines differently from the reference — a **metric
  limitation**, not an OCR failure.
- **Word boxes:** counted from `data.blocks` words (TSV-equivalent). **Availability only** —
  box accuracy was **not** verified (no verified box ground truth).
- **Time:** `performance.now()` around `recognize` (model already loaded). Cold load measured
  separately. **Peak RAM:** `process.memoryUsage().rss` max during each config phase.

## 5. Results — CER (raw) per sample

| Sample | ara | eng | ara+eng |
|---|---|---|---|
| eng_clean | 0.9402 | **0.0000** | **0.0000** |
| eng_lowres | 0.9176 | **0.0000** | **0.0000** |
| ara_clean | **0.0000** | 0.8793 | **0.0000** |
| ara_lowres | **0.0577** | 0.8654 | 0.1154 |
| ara_diacritics | **0.5319** | 0.9362 | 0.5957 |
| ara_columns | **0.3514** | 0.8468 | 0.4324 |
| page_footnote | **0.0175** | 0.8421 | **0.0175** |
| mixed_clean | **0.4839** | 0.7204 | 0.6667 |

### Averages (raw CER)
| Group | ara | eng | ara+eng |
|---|---|---|---|
| Arabic pages (6) | **0.2404** | 0.8817 | 0.3046 |
| English pages (2) | 0.9289 | **0.0000** | **0.0000** |
| Mixed (1) | **0.4839** | 0.7204 | 0.6667 |
| Diacritics (1) | **0.5319** | 0.9362 | 0.5957 |
| Columns (1) | **0.3514** | 0.8468 | 0.4324 |

**WER (raw)** follows the same pattern (e.g. ara_clean 0 for ara/ara+eng; eng_clean 0 for
eng/ara+eng; mixed ara 2.81 vs ara+eng 3.88 vs eng 4.19).

## 6. Reading order, word boxes, time, memory

- **Reading order:** `page_footnote` → `orderAccuracy 1.0` (ara and ara+eng), `lineRecall 0.75`.
  `ara_columns` → `orderAccuracy 0.0`: Tesseract.js **interleaved the two columns** (no layout
  analysis), a real limitation for multi-column pages.
- **Word boxes:** available on **every** sample/config (4–23 words). Accuracy not scored.
- **Time/page (ms, model loaded):** ara ~99–585 (Arabic pages avg ~254); eng ~208–1524
  (outlier `ara_columns` 1524); ara+eng ~254–872. Cold load: ara 1146 ms, eng 1633 ms,
  ara+eng 437 ms (models already cached).
- **Peak RAM (phase max RSS):** ara **136 MB**, eng **153 MB**, ara+eng **167 MB** (both models
  loaded). Acceptable on 16 GB; low-end Android unverified.

## 7. Findings

1. **Per-language single models beat the combined model for Arabic.** `ara` avg CER 0.24 vs
   `ara+eng` 0.30 on Arabic pages; `ara+eng` is worse on mixed (0.67 vs 0.48), diacritics
   (0.60 vs 0.53) and columns (0.43 vs 0.35). **Do not default to `ara+eng`.**
2. **English is perfect** with `eng` and `ara+eng` (CER 0.0); `ara` alone is useless on English.
3. **Arabic clean pages are perfect** with `ara`/`ara+eng` (CER 0.0); degraded Arabic is good
   with `ara` (0.058) but worse combined (0.115).
4. **Diacritics remain weak** for all (best `ara` 0.53) — expected; harakat need a
   diacritic-aware engine if required.
5. **Multi-column reading order fails** with default Tesseract.js (columns interleaved) — a
   layout/segmentation step is required.
6. **Word boxes are available** on all outputs (TSV/blocks), enabling highlight mapping.
7. **Memory with both models ~167 MB**; cold load < 1.7 s; per-page 0.1–1.5 s on this CPU.

## 8. Architecture assessment (measured where noted)

| Capability | Result |
|---|---|
| Web Worker background | Yes (Node worker; browser Web Worker equivalent) |
| Cancellation | Yes (worker terminate) |
| Progress reporting | Yes (logger `recognizing text` progress) |
| Word-level boxes | **Yes, available on all samples** (accuracy unverified) |
| Per-page caching | Yes (app-level sidecar; not in this benchmark) |
| Arabic-English mixed | Per single-language run; `ara+eng` available but **degrades Arabic** |
| Both models memory | **~167 MB peak** (measured) |
| Windows stability | Stable for 24 runs (Android unverified) |

## 9. Limitations

- **Synthetic pages**, not real scans; ground truth exact by construction but image realism
  (noise, skew, bleed) is limited to downscale+JPEG.
- **Reading-order metric** only meaningful on the layout sample; single-column line-wrap
  mismatch depresses `lineRecall`.
- **Word-box accuracy not verified** (no verified boxes).
- **Diacritics** under-tested (one page) and weak.
- **Android not tested**; low-end CPU/RAM unverified.
- Models are `best_int` (Tesseract.js default); `fast`/`best` tiers not compared.
- One machine, one run; no statistical repetition.

## 10. Recommendation (evidence-based)

- **Tesseract.js is a viable shared offline baseline** for Windows (and, by design, Android/Web),
  with word boxes, workers, progress, and ~167 MB with both models.
- **Select the model per page/segment** (`ara` for Arabic, `eng` for English) rather than
  `ara+eng`, which measurably degrades Arabic. Keep the PDF text layer as fallback/correction.
- **Add a layout/reading-order step** for multi-column pages (Tesseract.js default interleaves).
- **Diacritics** require a diacritic-aware engine if Quran/poetry accuracy is needed.
- **Android performance remains unverified** until tested on a device.
- This **confirms** the `OCR_EVALUATION.md` choice (Tesseract family baseline; ML Kit excluded;
  Windows.Media.Ocr optional accelerator) and **refines** it: per-language selection, not
  combined.

---

## 11. Preliminary English-only REAL-WORLD validation (2026-12-02)

**Scope:** 3 real scanned English pages (Pride & Prejudice 1813, Wikisource Proofread level 3),
downloaded into the isolated dir (images 500px, total 286 KB). **This does NOT validate Arabic OCR
or bilingual performance** — it is English-only and preliminary.

| Config | CER raw (p212 / p299 / p37) | WER raw | Time/page | Peak RSS |
|---|---|---|---|---|
| `eng` | **0.055 / 0.057 / 0.047** | 0.28 / 0.31 / 0.25 | 1.1–1.8 s | 90 MB |
| `ara+eng` | 0.070 / 0.057 / 0.050 | 0.36 / 0.31 / 0.26 | 2.7–4.1 s | 107 MB |
| `ara` | 0.87 / 0.88 / 0.88 (garbage) | 4.4–4.7 | 2.7–3.8 s | 75 MB |

Findings (English-only, real scans):
- **`eng` is best** on real English scans (CER ~5%); **`ara+eng` slightly worse** (not better);
  **`ara` fails** (garbage), confirming per-language selection over combined.
- Real scans are slower than synthetic (more words/page) and `ara`/`ara+eng` ~2–4 s/page here.
- Word boxes present on all (153–175 words).

**Arabic / mixed / degraded / complex real-world pages remain UNVALIDATED** (no verified source;
see `OCR_SAMPLE_MANIFEST.md` and `REAL_WORLD_OCR_VALIDATION.md`). The bilingual real-world
validation is **not complete**.