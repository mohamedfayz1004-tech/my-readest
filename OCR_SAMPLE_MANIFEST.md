# OCR Sample Manifest — Final (3 English DOWNLOADED; Arabic gap remains)

**Date:** 2026-12-02
**Status:** 3 verified English pages **downloaded** into the isolated dir
(`D:\HYPERF~1\kilo\ocrbench\samples\real`). **No Arabic/mixed/degraded/Bayanat samples downloaded.**
No Readest changes, no new software/engines.
**Ground-truth standard unchanged:** only human-proofread transcriptions used; no synthetic text.

## Downloaded (3 English, verified)

| # | Category | Book / page | Image (500px, actual) | Transcription (raw, actual) | Status | License — text | License — image |
|---|---|---|---|---|---|---|---|
| 1 | English | *Pride and Prejudice* (1813), vol. 3, p. 212 | eng_p212.jpg — **102,536 B** | eng_p212.txt — 994 B | Proofread (`pagequality level="3"`) | CC BY-SA 4.0 | Public Domain (Commons PD-old) |
| 2 | English | *Pride and Prejudice* (1813), vol. 3, p. 299 | eng_p299.jpg — **92,752 B** | eng_p299.txt — 902 B | Proofread (`level="3"`) | CC BY-SA 4.0 | Public Domain (PD-old) |
| 3 | English | *Pride and Prejudice* (1813), vol. 2, p. 37 | eng_p37.jpg — **90,732 B** | eng_p37.txt — 950 B | Proofread (`level="3"`) | CC BY-SA 4.0 | Public Domain (PD-old) |

- **Total image download: 286,020 B (~0.27 MB)** — well under the 3 MB estimate and the 25 MB cap.
- Exact-page correspondence: Wikisource `Page:` = transcription of that exact scan (ProofreadPage).
- Licenses recorded separately (text CC BY-SA 4.0; scan PD). Image is the 500px thumbnail (Wikimedia
  now restricts thumbnail sizes; 1024px rejected with HTTP 400).

## Preliminary results (English-only; see OCR_BENCHMARK.md §11)

| Config | CER raw (p212/p299/p37) | WER raw | Time/page | Peak RSS |
|---|---|---|---|---|
| `eng` | 0.055 / 0.057 / 0.047 | 0.28 / 0.31 / 0.25 | 1.1–1.8 s | 90 MB |
| `ara+eng` | 0.070 / 0.057 / 0.050 | 0.36 / 0.31 / 0.26 | 2.7–4.1 s | 107 MB |
| `ara` | 0.87 / 0.88 / 0.88 (garbage) | 4.4–4.7 | 2.7–3.8 s | 75 MB |

**Label:** PRELIMINARY ENGLISH-ONLY real-world validation. **Does NOT validate Arabic OCR or
bilingual performance.** `eng` is best on English; `ara+eng` is slightly worse; `ara` fails on English.

## Remaining source gap (Arabic / mixed / degraded / complex — NOT filled)

| Category | Count | Status |
|---|---|---|
| Arabic | 5 | **Unfilled** — ar.wikisource API HTTP 429; Bayanat `reference_pairs` 0/289 pass verification. |
| Mixed AR/EN | 3 | **Unfilled** — no verified page-level bilingual transcription. Kept separate; Arabic-only not labeled mixed. |
| Degraded | 2 | **Unfilled** — no verified source. |
| Complex (footnotes/columns) | 1 | **Unfilled** — no verified source. |

The ground-truth verification standard has **not** been lowered and **no synthetic pages** are
substituted. Filling these slots requires a verified source (a successful ar.wikisource
verification pass, or another independently verified source you nominate).

## Overall status
**Bilingual real-world validation is NOT complete.** Only the English subset (3 pages) is done.