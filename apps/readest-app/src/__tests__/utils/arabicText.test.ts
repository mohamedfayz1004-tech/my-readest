import { describe, expect, it } from 'vitest';
import {
  mapSpokenOffsetToSource,
  normalizeTextForSpeech,
} from '@/utils/arabicText';
import { inferLangFromScript } from '@/utils/lang';
import {
  computeWordOffsets,
  extractSpeechWords,
  findSpeechWordIndexAt,
} from '@/services/tts/wordHighlight';

const TATWEEL = '\u0640';

describe('normalizeTextForSpeech', () => {
  it('leaves English text untouched (identity, no map)', () => {
    const input = 'The quick brown fox jumps over the lazy dog.';
    expect(normalizeTextForSpeech(input, 'en')).toEqual({ text: input, offsetMap: null });
  });

  it('leaves Arabic text with no tatweel untouched', () => {
    const input = 'السلام عليكم';
    expect(normalizeTextForSpeech(input, 'ar')).toEqual({ text: input, offsetMap: null });
  });

  it('removes tatweel and maps offsets back to the source', () => {
    const input = `ال${TATWEEL}سلام عليكم`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe('السلام عليكم');
    expect(offsetMap).not.toBeNull();
    // The end sentinel maps to the original length.
    expect(mapSpokenOffsetToSource(text.length, offsetMap)).toBe(input.length);
    // Offset 0 maps to source 0.
    expect(mapSpokenOffsetToSource(0, offsetMap)).toBe(0);
  });

  it('preserves meaningful diacritics (harakat)', () => {
    const input = 'مُحَمَّدٌ';
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe(input);
    expect(offsetMap).toBeNull();
  });

  it('normalizes only the Arabic part of mixed Arabic-English text', () => {
    const input = `ال${TATWEEL}سلام hello 123`;
    const { text } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe('السلام hello 123');
    // Latin words and digits are preserved verbatim.
    expect(text).toContain('hello 123');
  });

  it('keeps numerals and Latin abbreviations inside Arabic text', () => {
    const input = `١٢٣ ${TATWEEL}ABC`;
    const { text } = normalizeTextForSpeech(input, 'ar');
    expect(text).toBe('١٢٣ ABC');
  });

  it('normalizes Arabic-script text even when the language tag is not ar', () => {
    const input = `ال${TATWEEL}سلام`;
    const { text } = normalizeTextForSpeech(input, 'en');
    expect(text).toBe('السلام');
  });
});

describe('mapSpokenOffsetToSource', () => {
  it('returns the input when there is no map', () => {
    expect(mapSpokenOffsetToSource(7, null)).toBe(7);
  });

  it('clamps to the source length for an out-of-range offset', () => {
    const input = `ال${TATWEEL}سلام`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    expect(mapSpokenOffsetToSource(text.length + 50, offsetMap)).toBe(input.length);
  });
});

describe('Arabic word-boundary offset mapping', () => {
  it('maps every spoken word back to the same original word index', () => {
    const input = `ال${TATWEEL}سلام ع${TATWEEL}ليكم يا ع${TATWEEL}الم`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    const spokenWords = extractSpeechWords(text);
    const sourceWords = extractSpeechWords(input);
    expect(spokenWords).toHaveLength(sourceWords.length);
    // Spoken words are the source words with tatweel removed.
    expect(spokenWords.map((w) => w.text)).toEqual(
      sourceWords.map((w) => w.text.replace(/\u0640/gu, '')),
    );
    spokenWords.forEach((word, i) => {
      const sourceIndex = mapSpokenOffsetToSource(word.start, offsetMap);
      expect(findSpeechWordIndexAt(sourceWords, sourceIndex)).toBe(i);
    });
  });

  it('keeps highlight ranges aligned with the original displayed text', () => {
    const input = `ال${TATWEEL}سلام عليكم`;
    const { text, offsetMap } = normalizeTextForSpeech(input, 'ar');
    const sourceWords = extractSpeechWords(input);
    const offsets = computeWordOffsets(
      input,
      sourceWords.map((w) => w.text),
    );
    // A boundary at the start of the spoken second word resolves to the source
    // range of the original second word.
    const spokenSecond = extractSpeechWords(text)[1]!;
    const sourceIndex = mapSpokenOffsetToSource(spokenSecond.start, offsetMap);
    const wordIndex = findSpeechWordIndexAt(sourceWords, sourceIndex);
    const range = offsets[wordIndex]!;
    expect(input.slice(range.start, range.end)).toBe(sourceWords[wordIndex]!.text);
  });

  it('leaves English word mapping unchanged (regression)', () => {
    const input = 'one two three four';
    const { offsetMap } = normalizeTextForSpeech(input, 'en');
    const words = extractSpeechWords(input);
    expect(offsetMap).toBeNull();
    expect(findSpeechWordIndexAt(words, 8)).toBe(2); // "three"
  });
});

describe('inferLangFromScript for Arabic', () => {
  it('detects Arabic script when tagged en', () => {
    expect(inferLangFromScript('مرحبا بالعالم', 'en')).toBe('ar');
  });

  it('keeps an explicit ar tag', () => {
    expect(inferLangFromScript('مرحبا', 'ar')).toBe('ar');
  });

  it('does not change English detection', () => {
    expect(inferLangFromScript('hello world', 'en')).toBe('en');
  });

  it('keeps English when Latin words dominate a mixed line', () => {
    expect(inferLangFromScript('hello world this is english مرحبا', 'en')).toBe('en');
  });
});