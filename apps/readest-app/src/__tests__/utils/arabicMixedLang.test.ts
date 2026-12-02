import { describe, expect, it } from 'vitest';
import { mapSpokenOffsetToSource, normalizeTextForSpeech } from '@/utils/arabicText';
import { inferLangFromScript } from '@/utils/lang';
import { parseSSMLLang } from '@/utils/ssml';
import {
  computeWordOffsets,
  extractSpeechWords,
  findSpeechWordIndexAt,
} from '@/services/tts/wordHighlight';

const TATWEEL = '\u0640';
// Arabic alef + combining hamza above (decomposed) == U+0623 (precomposed).
const ALEF_HAMZA_DECOMPOSED = 'ا\u0654';
const ALEF_HAMZA_PRECOMPOSED = '\u0623';

describe('language detection is per-mark and script-balanced', () => {
  it('classifies a pure Arabic paragraph as ar', () => {
    expect(inferLangFromScript('مرحبا بالعالم كيف حالك', 'en')).toBe('ar');
  });

  it('classifies a pure English paragraph as en', () => {
    expect(inferLangFromScript('The quick brown fox jumps over the lazy dog', 'en')).toBe('en');
  });

  it('keeps an Arabic sentence ar and an English sentence en within one paragraph', () => {
    // Simulates two marks (sentences) foliate would emit for a mixed paragraph.
    const arabicSentence = 'مرحبا بالعالم';
    const englishSentence = 'This is an English sentence.';
    expect(inferLangFromScript(arabicSentence, 'en')).toBe('ar');
    expect(inferLangFromScript(englishSentence, 'en')).toBe('en');
  });

  it('does not flip a mostly-English sentence to ar for one Arabic word', () => {
    // Latin words dominate: the sentence stays English.
    expect(inferLangFromScript('The word مرحبا means hello in Arabic', 'en')).toBe('en');
  });

  it('does not flip a mostly-Arabic sentence to en for one English word', () => {
    // Arabic words dominate: the sentence is Arabic.
    expect(inferLangFromScript('مرحبا بالعالم hello', 'en')).toBe('ar');
  });
});

describe('explicit language metadata is respected', () => {
  it('keeps an explicit ar declaration', () => {
    expect(parseSSMLLang('<speak xml:lang="ar">مرحبا</speak>', 'en')).toBe('ar');
  });

  it('keeps an explicit non-English declaration over Arabic script', () => {
    // Explicit fr is not overridden by script inference.
    expect(parseSSMLLang('<speak xml:lang="fr">مرحبا</speak>', 'en')).toBe('fr');
  });

  it('lets script inference upgrade a default en declaration to ar', () => {
    expect(parseSSMLLang('<speak xml:lang="en">مرحبا بالعالم</speak>', 'en')).toBe('ar');
  });

  it('respects the book primary language over a default en declaration', () => {
    expect(parseSSMLLang('<speak xml:lang="en">مرحبا</speak>', 'ar')).toBe('ar');
  });
});

describe('normalization preserves content and maps offsets', () => {
  it('leaves a pure English paragraph byte-identical', () => {
    const input = 'Numbers 1,234 and dates 2024-01-02 plus e.g. abbreviations.';
    expect(normalizeTextForSpeech(input, 'en')).toEqual({ text: input, offsetMap: null });
  });

  it('keeps mixed Arabic/English numbers, dates and abbreviations', () => {
    const input = `١٢٣ 2024-01-02 ABC مرحبا`;
    const { text } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe(input);
    expect(text).toContain('١٢٣');
    expect(text).toContain('2024-01-02');
    expect(text).toContain('ABC');
  });

  it('preserves Arabic diacritics (harakat)', () => {
    const input = 'مُحَمَّدٌ';
    expect(normalizeTextForSpeech(input, 'ar')).toEqual({ text: input, offsetMap: null });
  });

  it('composes decomposed Arabic and maps the composed char to the source', () => {
    const input = `${ALEF_HAMZA_DECOMPOSED} سلام`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(text.startsWith(ALEF_HAMZA_PRECOMPOSED)).toBe(true);
    // Composed first char maps back to source offset 0.
    expect(mapSpokenOffsetToSource(0, offsetMap)).toBe(0);
    // The following word still resolves to its original offset (the decomposed
    // sequence is 2 code units, so "سلام" starts at source index 3).
    const sourceWords = extractSpeechWords(input);
    const spokenWords = extractSpeechWords(text);
    const secondSpoken = spokenWords[1]!;
    expect(mapSpokenOffsetToSource(secondSpoken.start, offsetMap)).toBe(sourceWords[1]!.start);
  });

  it('removes tatweel without merging words and maps offsets correctly', () => {
    const input = `ال${TATWEEL}سلام hello`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe('السلام hello');
    const sourceWords = extractSpeechWords(input);
    const spokenWords = extractSpeechWords(text);
    spokenWords.forEach((word, i) => {
      expect(mapSpokenOffsetToSource(word.start, offsetMap)).toBe(sourceWords[i]!.start);
    });
  });

  it('handles supplementary characters (surrogate pairs) in UTF-16 code units', () => {
    // Emoji is one code point but two UTF-16 code units.
    const input = '😀 مرحبا';
    expect(input.length).toBe(3 + 'مرحبا'.length); // 2 (emoji) + 1 (space) + word
    const words = extractSpeechWords(input);
    expect(words[0]!.start).toBe(0);
    expect(words[1]!.start).toBe(3);
    // No tatweel: identity, mapping is a no-op.
    const { offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(offsetMap).toBeNull();
    expect(findSpeechWordIndexAt(words, 3)).toBe(1);
  });
});

describe('word highlighting around Arabic-English transitions', () => {
  it('maps each spoken word to the correct original word across a transition', () => {
    const input = `ال${TATWEEL}سلام hello ع${TATWEEL}الم`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    const sourceWords = extractSpeechWords(input);
    const spokenWords = extractSpeechWords(text);
    expect(spokenWords).toHaveLength(sourceWords.length);
    spokenWords.forEach((word, i) => {
      const sourceIndex = mapSpokenOffsetToSource(word.start, offsetMap);
      expect(findSpeechWordIndexAt(sourceWords, sourceIndex)).toBe(i);
    });
  });

  it('keeps highlight ranges aligned with the original displayed text', () => {
    const input = `ال${TATWEEL}سلام hello`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    const sourceWords = extractSpeechWords(input);
    const offsets = computeWordOffsets(
      input,
      sourceWords.map((w) => w.text),
    );
    const spokenSecond = extractSpeechWords(text)[1]!; // "hello"
    const sourceIndex = mapSpokenOffsetToSource(spokenSecond.start, offsetMap);
    const wordIndex = findSpeechWordIndexAt(sourceWords, sourceIndex);
    const range = offsets[wordIndex]!;
    expect(input.slice(range.start, range.end)).toBe(sourceWords[wordIndex]!.text);
  });

  it('leaves English-only word mapping unchanged (regression)', () => {
    const input = 'one two three four';
    const words = extractSpeechWords(input);
    const { offsetMap } = normalizeTextForSpeech(input, 'en');
    expect(offsetMap).toBeNull();
    expect(findSpeechWordIndexAt(words, 8)).toBe(2); // "three"
    expect(findSpeechWordIndexAt(words, 0)).toBe(0); // "one"
  });
});