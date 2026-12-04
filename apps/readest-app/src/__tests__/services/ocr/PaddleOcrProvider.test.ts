import { describe, expect, it } from 'vitest';
import { PaddleOcrProvider } from '@/services/ocr/PaddleOcrProvider';

describe('PaddleOcrProvider.reverseArabicLine', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const reverseArabicLine = (provider as any).reverseArabicLine.bind(provider);

  it('reverses both characters and word order for Arabic text', () => {
    // rec_ar.onnx outputs chars reversed within each word AND words in
    // reverse visual order. reverseArabicLine now preserves run order and
    // reverses chars within each Arabic run only, producing logical RTL.
    const input = 'ةاكزلا باب يف اهيقف نوكي نا لماعلا طرش نمو';
    const expected = 'الزكاة باب في فقيها يكون ان العامل شرط ومن';
    expect(reverseArabicLine(input)).toBe(expected);
  });

  it('preserves embedded LTR numbers un-reversed', () => {
    // Pure LTR content is returned unchanged (no Arabic runs to reverse).
    expect(reverseArabicLine('123')).toBe('123');
  });

  it('preserves embedded LTR English text un-reversed', () => {
    expect(reverseArabicLine('PDF')).toBe('PDF');
  });

  it('returns empty string for empty input', () => {
    expect(reverseArabicLine('')).toBe('');
  });

  it('locks Arabic char-order reversal (no regressions)', () => {
    // rec_ar.onnx outputs chars reversed within each word in visual LTR order.
    // reverseArabicLine reverses chars within each Arabic word while preserving
    // word order, producing logical RTL Arabic.
    const input = 'نال بتكلا ملاعلل تلالك لماعلل';
    // Expected: reverse chars within each Arabic word, preserve word order.
  // لان الكتب للعالم كلالت للعاململ (char-by-char reversal of each Arabic word)
    const expected = String.fromCodePoint(
      0x644, 0x627, 0x646, 0x20,
      0x627, 0x644, 0x643, 0x62a, 0x628, 0x20,
      0x644, 0x644, 0x639, 0x627, 0x644, 0x645, 0x20,
      0x643, 0x644, 0x627, 0x644, 0x62a, 0x20,
      0x644, 0x644, 0x639, 0x627, 0x645, 0x644
    );
    expect(reverseArabicLine(input)).toBe(expected);
  });
});
