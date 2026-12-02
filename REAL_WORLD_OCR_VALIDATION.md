# Real-World OCR Validation — Protocol & Source Proposal (NOT YET EXECUTED)

**Date:** 2026-12-02
**Status:** **Protocol prepared. NOT executed. No real-world samples downloaded.** The existing
isolated Tesseract.js environment (`D:\HYPERF~1\kilo\ocrbench`, Tesseract.js already installed)
will be reused. **No Readest source/dependency/lockfile changes. No new software or OCR engines.**
**Ground-truth rule:** only **independently verified transcriptions** are used. Synthetic text and
OCR output are **never** ground truth. Pages without trustworthy transcription are marked
**unsuitable**, not invented.

> **Approval needed (requirement 9):** downloading 14 real page images + their verified text
> requires network downloads beyond the current approval. Exact proposed sources, sizes, and
> licenses are in §4. **Nothing has been downloaded. Awaiting approval.**

---

## 1. Page plan (14 pages)

| # | Category | Target source type | Ground-truth basis |
|---|---|---|---|
| 1–5 | Real Arabic scanned pages (different fonts/typesetting) | Arabic Wikisource `Page:` scans (PD works) | Proofread/Validated Wikisource text (`pagequality` 3–4) |
| 6–8 | English scanned pages | English Wikisource `Page:` scans (PD works) | Proofread/Validated Wikisource text |
| 9–11 | Mixed Arabic-English | Bilingual/quote pages on Wikisource with proofread text | Proofread text containing both scripts |
| 12–13 | Degraded / low-resolution | Naturally poor PD scans, OR a verified page deterministically degraded (downscale+JPEG) | Verified transcription of the source page |
| 14 | Complex layout (footnotes/columns) | PD page with footnotes and/or columns | Proofread text incl. notes |

If a category cannot be filled with **verified** text (e.g., no proofread mixed page found), that
slot is marked **unsuitable** and the report says so — never fabricated.

## 2. Ground-truth verification SOP

1. Use only pages whose Wikisource transcription is marked **Proofread (level 3)** or
   **Validated (level 4)**; record the pagequality level.
2. Cross-check the transcription against a second proofread source when available; otherwise
   record it as single-source proofread (still independent of OCR).
3. Store the reference text verbatim (no normalization) plus a normalized copy for scoring.
4. Record for each page: source URL, license, page number, image provenance (Commons/IA file +
   license), and verification level. Any page failing verification → **unsuitable**.

## 3. Reproducible procedure (to run after approval)

Reuse the isolated env; **do not** install anything new.
```
# 1. Download approved samples into the isolated dir (commands in §4)
# 2. Render/degrade where needed (existing render approach; real images used as-is otherwise)
# 3. Run the existing runner, extended to read a real-sample manifest:
node benchmark_real.js   # same metrics as benchmark.js, configs ara/eng/ara+eng
```
Metrics (identical to the synthetic benchmark, plus real-world additions):
- **CER/WER raw + normalized**, computed **separately for Arabic and English** spans (split each
  page’s reference/OCR by script so Arabic and English scores are not averaged together).
- **Reading order** (line/paragraph sequence) and **footnote handling** (footnote text present and
  placed after body).
- **Word-box quality:** manual inspection of **5 boxes per page** (or all if fewer), scored
  correct/partial/wrong against the rendered word position — **qualitative**, labeled as such.
- **Time/page** (model loaded) and **peak RSS** per config.
- **Failure cases**: language-specific errors (Arabic letter confusion, harakat loss, Latin
  misread inside Arabic, column interleave, footnote misplacement).

## 4. Proposed sources, sizes, licenses (for approval — nothing downloaded)

**Arabic (5):** Arabic Wikisource `Page:` namespace, proofread/validated pages from public-domain
works (e.g., classical Arabic texts). Image: Wikimedia Commons file (PD scan).
Text: `https://ar.wikisource.org/w/index.php?title=Page/<NAME>&action=raw`.
License: transcription **CC BY-SA 4.0**; underlying work **Public Domain**; scan **PD/Commons**.
Est. size: **0.2–2 MB per page image**, **< 15 KB** text each.

**English (3):** English Wikisource `Page:` namespace, proofread/validated PD works.
Text: `https://en.wikisource.org/w/index.php?title=Page/<NAME>&action=raw`.
License: transcription **CC BY-SA 4.0**; work **PD**; scan **PD/Commons**.
Est. size: **0.2–2 MB** image, **< 15 KB** text each.

**Mixed (3):** Wikisource pages whose proofread text contains both Arabic and English (e.g.,
Arabic poetry with an English translation, or an Arabic work quoting Latin terms). Same licenses.
If no proofread mixed page is found → mark **unsuitable**. Est. **0.2–2 MB** each.

**Degraded (2):** either a naturally low-quality PD scan (Wikisource/Internet Archive) with
proofread text, **or** a verified page degraded deterministically (55% + JPEG q35) with the
verified text retained as ground truth (labeled “degraded from verified page”). Est. **0.1–1 MB** each.

**Complex layout (1):** a PD page with footnotes and/or columns and proofread text (incl. notes).
Est. **0.3–2 MB**.

**Total proposed download:** **≤ ~25 MB** (14 images + text), **no large datasets**, **no new
engines**. All licenses above are permissive for research use with attribution (CC BY-SA 4.0 for
transcriptions; PD works/images).

> If you prefer a single packaged source, the **Bayanat Labs Arabic Document Atlas
> `reference_pairs`** (289 page renders + validated body text, CC BY-SA 4.0) can supply the Arabic
> and complex-layout pages with verified text; it is a HuggingFace dataset (download only the
> selected pages, not the whole set). Est. **0.2–2 MB per page**.

## 5. What is measured vs estimated vs qualitative

- **Measured (after run):** CER/WER (raw+normalized, per language), time/page, peak RSS, word-box
  presence, reading-order/footnote metrics.
- **Qualitative:** word-box correctness (manual 5/page), failure-case descriptions.
- **Estimated (before run):** download sizes, runtime expectations.
- **Not claimed:** Android compatibility/performance (no device).

## 6. Limitations

- Real scans vary; 14 pages is a small, non-representative sample (directional, not conclusive).
- Ground truth depends on Wikisource proofreading quality; verification level recorded per page.
- Word-box accuracy is manual/qualitative, not a large annotated set.
- Single machine (i7-U/16 GB); Android unverified.

## 7. Request for approval

Approve the **≤ ~25 MB** download of the 14 pages from the sources in §4 (Wikisource proofread
pages + optional Bayanat `reference_pairs`), to be stored only in the isolated
`D:\HYPERF~1\kilo\ocrbench` dir. **No new software, no new engines, no Readest changes.** On
approval I will download, verify transcriptions, run `ara`/`eng`/`ara+eng`, and fill this report
with **actual** results.

---

## 8. Execution status (2026-12-02) — English subset only

- **Downloaded & run:** 3 English pages (Pride & Prejudice 1813, Wikisource Proofread level 3),
  images 500px, total 286,020 B. Transcriptions verified (`pagequality level="3"`); licenses
  recorded separately (text CC BY-SA 4.0; scan PD-old). Bayanat `reference_pairs`: 0/289 pass.
- **Preliminary result (English-only):** `eng` CER ~0.047–0.057 (best); `ara+eng` ~0.050–0.070
  (slightly worse); `ara` ~0.87–0.88 (garbage). Time 1.1–4.1 s/page; peak RSS 75–107 MB; word
  boxes present. Full numbers in `OCR_BENCHMARK.md` §11.
- **Not done:** Arabic (5), mixed (3), degraded (2), complex (1) — **no verified source**
  (ar.wikisource API 429; Bayanat failed). Ground-truth standard **not** lowered; **no synthetic
  pages** substituted.
- **Overall bilingual real-world validation is NOT complete.** Only the English subset is done.