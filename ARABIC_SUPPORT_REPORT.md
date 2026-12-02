# Arabic Support Report — Phase 1 (Text Processing)

**Date:** 2026-12-02
**Scope:** Arabic text processing for TTS (no OCR). Read-only verification of the
existing pipeline first, then a minimal, dependency-free implementation that
preserves the original book text and existing English behaviour.

---

## 1. Investigation findings

- **No prior Arabic TTS handling existed.** The only Arabic-aware code is UI
  direction (`src/utils/rtl.ts`, `getDirFromLanguage`) and caseless-script UI
  rules (`src/utils/lang.ts` `isCaselessLang`) — both pre-existing and unrelated
  to TTS text processing.
- **Language inference gap:** `inferLangFromScript` (`src/utils/lang.ts`)
  detected Hebrew and CJK but **not Arabic**. Arabic text tagged `en` (common in
  EPUBs/PDFs) was read by an English voice.
- **Text extraction & sentence segmentation live in the `foliate-js` submodule**
  (`packages/foliate-js`, empty/uninitialized here). That layer is out of scope
  and must not be modified. The app receives per-sentence `TTSMark.text` via
  `parseSSMLMarks` (`src/utils/ssml.ts`).
- **Word-highlight offset chain:** engine boundary (offset into the **spoken**
  text) → word index via `extractSpeechWords(mark.text)` +
  `findSpeechWordIndexAt` (`src/services/tts/wordHighlight.ts`); the controller
  (`TTSController.prepareSpeakWords`/`dispatchSpeakWord`) maps the word index to
  the **displayed** range via `computeWordOffsets`. Spoken text and `mark.text`
  must therefore stay offset-aligned.

## 2. What was implemented

| Area | Change |
|---|---|
| Safe normalization | New `src/utils/arabicText.ts`: `normalizeTextForSpeech(text, lang)` NFC-normalizes Arabic-script text and drops tatweel (U+0640), returning a normalized string plus a precise normalized→source offset map. Non-Arabic text is returned unchanged (identity, no map). |
| Diacritics / tatweel | Harakat (pronunciation-bearing) are **kept**; only cosmetic tatweel is removed for speech. Clusters left as orphan marks after tatweel removal are dropped. |
| Arabic punctuation / boundaries | Unchanged: `parseSSMLMarks`/`isValidMark` already treat Arabic punctuation as `\p{P}`; segmentation remains in foliate-js. |
| Arabic-English mixed | Normalization touches only Arabic script; Latin words, digits, abbreviations pass through verbatim. |
| Bidi | Left to the rendering engine (logical-order text); no control characters injected, so meaning is never altered. |
| Numerals / dates / abbreviations | Preserved as-is (no digit conversion). |
| Language inference | `inferLangFromScript` now returns `ar` when Arabic script dominates an `en`/untagged line. |
| Offset mapping for highlight | `mapSpokenOffsetToSource(offset, map)` translates engine offsets back to original `mark.text`; both TTS clients use it before word lookup. |

### Files changed
- **NEW** `apps/readest-app/src/utils/arabicText.ts`
- `apps/readest-app/src/utils/lang.ts` (Arabic in `inferLangFromScript`)
- `apps/readest-app/src/services/tts/WebSpeechClient.ts` (normalize spoken text; map `onboundary.charIndex` back)
- `apps/readest-app/src/services/tts/NativeTTSClient.ts` (normalize spoken text; map `onRangeStart` offsets back)
- **NEW** `apps/readest-app/src/__tests__/utils/arabicText.test.ts`

## 3. How Arabic text is processed

1. `parseSSMLMarks` yields `mark.text` (original, from the book) and `mark.language`.
2. Before synthesis, `normalizeTextForSpeech(mark.text, mark.language)` produces
   the spoken text (NFC + tatweel removed) and an `offsetMap`.
3. The engine speaks the normalized text and reports word boundaries as offsets
   into it.
4. `mapSpokenOffsetToSource` converts each boundary offset back to the original
   text; `findSpeechWordIndexAt` resolves the original word index.
5. The controller highlights the matching range in the **original** displayed text.

## 4. How original-text highlighting is preserved

- The book file and the displayed DOM text are **never modified**.
- Word extraction for highlighting always uses the **original** `mark.text`.
- Only the text handed to the engine is normalized; the offset map guarantees a
  boundary in the spoken text resolves to the same word in the original text
  (verified by the "maps every spoken word back to the same original word index"
  and "keeps highlight ranges aligned with the original displayed text" tests).

## 5. Test results

Command (from `apps/readest-app`):
```
.\node_modules\.bin\dotenv.cmd -e .env -- .\node_modules\.bin\vitest.cmd run <files> --reporter=default
```
Combined Phase 1 + Arabic unit suite: **8 files, 111 tests, all PASS**
(includes the 16 new Arabic tests). See `TEST_REPORT.md` for the full record.

## 6. Remaining limitations

- Full sentence segmentation and text extraction remain in `foliate-js`
  (submodule not initialized here); not modified.
- Arabic diacritics are intentionally preserved; engines that ignore harakat
  will not benefit from them.
- Real-device verification of Arabic voice word boundaries (WebView2
  `onboundary`, Android `onRangeStart`) is still pending (Phase 0 runtime
  baseline).
- OCR (scanned/image Arabic PDFs) is explicitly out of scope for this phase.

---

## 7. Mixed-language & Unicode validation (2026-12-02)

### Architecture (established by inspection, not assumed)
- **Engine + book language are chosen once per session** at the controller level
  (`TTSController.setLang`/`setVoice`, `ttsLang`). This selects the engine and a
  default voice for the book's language.
- **Voice is selected per mark (sentence) inside each system-voice client:**
  `WebSpeechClient.speakWithMarks` calls `getVoice(mark.language)` per mark;
  `NativeTTSClient.speakMark` calls `getVoiceIdFromLang(mark.language)` per mark.
  `mark.language` comes from `parseSSMLMarks` → `inferLangFromScript`.
- **Granularity is therefore the mark (sentence), not the word.** A single
  Arabic (or Latin) character does **not** flip a whole mixed sentence: inference
  compares Arabic-word count vs Latin-word count and only switches when one
  script dominates. Verified by tests.
- **Explicit metadata is respected:** `parseSSMLLang` honours a non-English
  `xml:lang` (e.g. `fr`) even over Arabic script; a default `en` declaration is
  upgraded to `ar` by script inference, and the book's primary language wins over
  a default `en`. Verified by tests.
- **Per-segment voice switching is supported within one engine** (Arabic and
  English sentences in the same book each get a voice for their own language),
  **provided an installed voice exists for that language**; otherwise the engine
  falls back to its default voice. Cross-engine switching per sentence is **not**
  performed (the controller commits to one engine per session).

### UTF-16 / offset consistency
- JS string offsets, `Intl.Segmenter` indices, Web Speech `charIndex`, and
  Android `onRangeStart` offsets are all **UTF-16 code units**. Supplementary
  characters (surrogate pairs, e.g. emoji) count as 2 units everywhere; verified
  by a test that checks word starts around an emoji.
- NFC composition of decomposed Arabic (e.g. alef + combining hamza → U+0623)
  maps the composed character back to the original source offset; the following
  word still resolves to its original offset. Verified by test.
- Tatweel removal is within-word (no whitespace change), so it never merges or
  splits words; the offset map keeps boundaries aligned. Verified by tests.

### Bilingual guarantee
- English-only normalization is identity (byte-identical); English word mapping
  is unchanged (regression tests). Arabic normalization only touches Arabic
  script. Both languages are preserved; neither is optimized at the other's
  expense.

### Architectural limitation (no change made)
True **per-word / intra-sentence** language switching (Arabic and English words
in one sentence each read by their own voice) would require the text source to
emit per-segment `<lang>` marks — that lives in the `foliate-js` submodule
(empty here, must not be modified). Options (require approval, not implemented):
1. Accept sentence-level switching (current behaviour).
2. Pre-process marks in the app to split a sentence into script runs and assign
   per-run languages (new logic, needs design + tests).
3. Modify foliate-js to emit finer-grained lang marks (submodule change).
No architectural change was made; awaiting approval.