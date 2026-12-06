import { describe, expect, it } from 'vitest';
import {
  extractOcrEngine,
  isOnlineOcrEngine,
  resolveOcrEngine,
} from '@/services/ocr/ocrEngine';

describe('extractOcrEngine', () => {
  it('Gemini:gemini-3.5-flash-lite -> Gemini', () => {
    expect(extractOcrEngine('Gemini:gemini-3.5-flash-lite')).toBe('Gemini');
  });

  it('Cached:Gemini:gemini-3.5-flash-lite -> Gemini', () => {
    expect(extractOcrEngine('Cached:Gemini:gemini-3.5-flash-lite')).toBe('Gemini');
  });

  it('repeated case-insensitive Cached: prefixes stripped -> Groq', () => {
    expect(extractOcrEngine('cached: cached :Groq:groq-whisper-large-v3')).toBe('Groq');
  });

  it('Mistral:pixtral-12b -> Mistral', () => {
    expect(extractOcrEngine('Mistral:pixtral-12b')).toBe('Mistral');
  });

  it('bare pixtral-12b -> Mistral', () => {
    expect(extractOcrEngine('pixtral-12b')).toBe('Mistral');
  });

  it('OpenRouter:qwen/qwen2.5-vl -> OpenRouter', () => {
    expect(extractOcrEngine('OpenRouter:qwen/qwen2.5-vl')).toBe('OpenRouter');
  });

  it('PaddleOCR:paddleocr-onnx-v5-rtl2 -> PaddleOCR', () => {
    expect(extractOcrEngine('PaddleOCR:paddleocr-onnx-v5-rtl2')).toBe('PaddleOCR');
  });

  it('geminish:v1 -> null (no token boundary)', () => {
    expect(extractOcrEngine('geminish:v1')).toBe(null);
  });

  it('bare Cached -> null', () => {
    expect(extractOcrEngine('Cached')).toBe(null);
  });

  it('empty string -> null', () => {
    expect(extractOcrEngine('')).toBe(null);
  });

  it('undefined -> null', () => {
    expect(extractOcrEngine(undefined)).toBe(null);
  });

  it('null -> null', () => {
    expect(extractOcrEngine(null)).toBe(null);
  });
});

describe('resolveOcrEngine', () => {
  it('prefers ocrVersion over liveEngine', () => {
    const result = resolveOcrEngine(
      { ocrVersion: 'Cached:Gemini:gemini-3.5-flash-lite' },
      'PaddleOCR',
    );
    expect(result).toBe('Gemini');
  });

  it('falls back to liveEngine when ocrVersion is missing', () => {
    const result = resolveOcrEngine({}, 'PaddleOCR');
    expect(result).toBe('PaddleOCR');
  });

  it('falls back to liveEngine when ocrVersion is unrecognized', () => {
    const result = resolveOcrEngine({ ocrVersion: 'unknown-engine:v1' }, 'PaddleOCR');
    expect(result).toBe('PaddleOCR');
  });

  it('returns null when neither is available', () => {
    expect(resolveOcrEngine(undefined, null)).toBe(null);
    expect(resolveOcrEngine(null, null)).toBe(null);
    expect(resolveOcrEngine({}, null)).toBe(null);
  });
});

describe('isOnlineOcrEngine', () => {
  it.each([
    ['Gemini', true],
    ['Cached:Gemini:gemini-3.5-flash-lite', true],
    ['Cached:Groq:groq-whisper-large-v3', true],
    ['Mistral:pixtral-12b', true],
    ['OpenRouter:qwen/qwen2.5-vl', true],
    ['PaddleOCR:paddleocr-onnx-v5-rtl2', false],
    ['Cached', false],
    [null, false],
    [undefined, false],
  ])('%s -> %s', (input, expected) => {
    expect(isOnlineOcrEngine(input as any)).toBe(expected);
  });
});
