// Arabic-script text normalization for speech synthesis.
//
// The reader always displays the book's original text and TTS must never alter
// it. Some engines mispronounce or stall on Arabic presentation features — most
// notably tatweel (U+0640), a purely cosmetic elongation — and on decomposed
// Unicode. This module builds a normalized string to hand the engine together
// with a map from each normalized character back to its offset in the source,
// so the word boundaries an engine reports (offsets into the spoken text) can be
// resolved against the original text the controller highlights.
//
// Meaningful diacritics (harakat) are preserved: they carry pronunciation. Only
// tatweel and canonical composition are applied, neither of which changes
// meaning. Non-Arabic text is returned untouched so existing English behaviour
// is preserved exactly.

const ARABIC_SCRIPT = /[\p{Script=Arabic}]/u;
const TATWEEL = /\u0640/gu;
const ONLY_MARKS = /^[\p{M}]+$/u;

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export interface SpeechText {
  // The text to synthesize. Identical to the input when nothing changed.
  text: string;
  // Maps a character index in `text` to its offset in the original string.
  // `null` when `text` is the original (no mapping needed).
  offsetMap: number[] | null;
}

const isArabicLang = (lang?: string) =>
  !!lang && lang.split('-')[0]!.toLowerCase() === 'ar';

// NFC-normalize Arabic-script text and drop tatweel, keeping a precise
// character-offset map back to the source. Non-Arabic text is returned
// untouched. A grapheme that is only tatweel (and any combining marks left
// dangling by its removal) is dropped so no orphan mark reaches the engine.
export const normalizeTextForSpeech = (text: string, lang?: string): SpeechText => {
  if (!text || (!isArabicLang(lang) && !ARABIC_SCRIPT.test(text))) {
    return { text, offsetMap: null };
  }
  let normalized = '';
  const offsetMap: number[] = [];
  for (const { segment, index } of graphemeSegmenter.segment(text)) {
    const withoutTatweel = segment.replace(TATWEEL, '');
    if (!withoutTatweel || ONLY_MARKS.test(withoutTatweel)) continue;
    const composed = withoutTatweel.normalize('NFC');
    normalized += composed;
    // Every character of a grapheme maps to the grapheme's source offset: a
    // boundary inside the cluster still resolves to the same source word.
    for (let i = 0; i < composed.length; i++) offsetMap.push(index);
  }
  if (normalized === text) return { text, offsetMap: null };
  offsetMap.push(text.length); // end-of-text sentinel
  return { text: normalized, offsetMap };
};

// Translate a character offset in the spoken (normalized) text back to the
// original text. Falls back to the input when no map exists or the offset is
// out of range, so a boundary is never lost.
export const mapSpokenOffsetToSource = (offset: number, offsetMap: number[] | null): number => {
  if (!offsetMap || offsetMap.length === 0) return offset;
  if (offset <= 0) return offsetMap[0] ?? 0;
  const last = offsetMap.length - 1;
  if (offset >= last) return offsetMap[last] ?? offset;
  return offsetMap[offset] ?? offset;
};