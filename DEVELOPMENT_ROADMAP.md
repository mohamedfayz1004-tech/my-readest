# Development Roadmap — Readest (Bilingual Arabic + English, Offline-First)

**Updated:** 2026-12-02
**Guiding rule:** Arabic and English have **equal priority**. No paid/cloud dependencies.
Preserve existing architecture and prior work. Do not claim unverified platform/accuracy.

## Status legend
✅ done · 🧪 tested (unit) · 📝 preliminary real-world · ⏳ pending · ❌ blocked · ❓ unverified

## Phase 0 — Baseline & audits
- ✅ Project audit (`PROJECT_AUDIT.md`), continuation handoff, test report.
- ✅ Phase 1 TTS verification (111 unit tests green; `foliate-js` submodule empty blocks 4 files).

## Phase 1 — TTS & Arabic text processing
- ✅ OS-voice word highlighting (Web Speech `onboundary`; Android `onRangeStart`).
- ✅ Local-only/offline mode, voice library, pitch UI.
- ✅ Arabic text normalization (`utils/arabicText.ts`): NFC + tatweel, offset map, diacritics kept.
- ✅ Arabic script inference (`utils/lang.ts`), mixed-language sentence-level switching.
- 🧪 129 unit tests (incl. 16 Arabic + 18 mixed/Unicode). English regression green.

## Phase 2 — OCR research & benchmark
- ✅ Engine evaluation (`OCR_EVALUATION.md`): Tesseract.js provisional; ML Kit excluded (no Arabic).
- ✅ Synthetic benchmark (`OCR_BENCHMARK.md`): per-language beats `ara+eng` for Arabic.
- 📝 Preliminary English-only real-world (3 pages, `OCR_BENCHMARK.md` §11).
- ❓ Arabic real-world — **blocked** (no verified source; Bayanat 0/289; ar.wikisource 429).
- ❓ Mixed / degraded / complex real-world — pending verified sources.
- ❓ Android OCR — unverified (no device).

## Phase 3 — OCR integration (planned, not started)
- ⏳ `OCRProvider` + `TesseractJsProvider` + Web Worker + self-hosted assets (behind flag).
- ⏳ Text-layer **usability test** (empty/corrupted/sparse/misordered) — not presence/absence.
- ⏳ `ocrGeometry.ts` (PDF↔canvas↔viewport; rotation/crop/zoom/DPR) + `renderPageToCanvas`.
- ⏳ Scanned detection + OCR text-layer injection + word-box highlight + reading order.
- ⏳ Mixed-language **region runs** (per paragraph/script; `ara+eng` only on override).
- ⏳ TTS/search integration reusing `arabicText.ts`; mark↔word↔box offset mapping.
- ⏳ Highlighting for RTL/mixed/diacritics/punctuation/Unicode (grapheme-safe) + regressions.
- ⏳ Resource mgmt: one worker, one model, idle-terminate, abort, LRU cache (200 pages/100 MB),
  memory-pressure disable. Packaging: **lazy local assets** (one core variant), no CDN.
- ⏳ `ocrEnabled` toggle (default off, PDF-only). Unit + worker tests; **Windows manual only**;
  Android requires the device test in plan §9 before any support claim.
- See `OCR_INTEGRATION_PLAN.md`.

## Phase 4 — Arabic real-world validation (blocked on sources)
- ⏳ Obtain independently verified Arabic/mixed/complex samples (do not lower standard, no synthetic).
- ⏳ Re-run `ara`/`eng`/`ara+eng`; report per-language CER/WER.

## Phase 5 — Platform hardening
- ❓ Android device testing (OCR + TTS + memory).
- ⏳ Windows background/tray (audit Phase 2).
- ⏳ Performance/stability passes.

## Cross-cutting
- Equal Arabic/English regression tests for every change.
- No native Tesseract, no cloud/paid OCR, no billing/premium changes.
- Keep OCR isolated behind `OCRProvider`; preserve TTS/Arabic Phase 1 work.