import { describe, expect, it } from 'vitest';
import { PaddleOcrProvider } from '@/services/ocr/PaddleOcrProvider';

describe('PaddleOcrProvider.reverseArabicLine', () => {
  const provider = new PaddleOcrProvider({ maxEdge: 960 });
  const reverseArabicLine = (provider as any).reverseArabicLine.bind(provider);

  it('reverses both characters and word order for Arabic text', () => {
    // rec_ar.onnx outputs chars reversed within each word AND words in
    // reverse visual order. reverseArabicLine must produce logical RTL.
    const input = 'ةاكزلا باب يف اهيقف نوكي نا لماعلا طرش نمو';
    const expected = 'ومن شرط العامل ان يكون فقيها في باب الزكاة';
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
});
