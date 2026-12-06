import { describe, expect, it } from 'vitest';
import {
  OCRCache,
  OCR_CACHE_SCHEMA_VERSION,
  type OCRCacheEntry,
} from '@/services/ocr/indexedDBCache';

const entry = (page: number): OCRCacheEntry => ({
  result: {
    words: [
      {
        index: 0,
        text: 'x'.repeat(page),
        bbox: { x0: 0, y0: 0, x1: 1, y1: 1 },
        confidence: 1,
        paragraphIndex: 0,
        lineIndex: 0,
        script: 'latin',
        dir: 'ltr',
      },
    ],
    lines: [],
    paragraphs: [],
    ocrVersion: 'test',
    text: '',
    languages: [],
    width: 0,
    height: 0,
  },
  pdfBoxes: [{ x0: 0, y0: 0, x1: 1, y1: 1 }],
  schemaVersion: OCR_CACHE_SCHEMA_VERSION,
});

describe('OCRCache book stats and clear', () => {
  it('reports page count and approximate bytes per book', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, entry(10));
    await cache.set('book-a', 2, entry(20));
    await cache.set('book-b', 1, entry(30));
    const stats = await cache.getBookCacheStats('book-a');
    expect(stats.pages).toBe(2);
    expect(stats.bytes).toBeGreaterThan(0);
  });

  it('clears only the requested book', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, entry(10));
    await cache.set('book-b', 1, entry(10));
    await cache.clearBookCache('book-a');
    expect((await cache.getBookCacheStats('book-a')).pages).toBe(0);
    expect((await cache.getBookCacheStats('book-b')).pages).toBe(1);
  });
});

describe('OCRCache.set without schemaVersion', () => {
  it('persists entries passed without schemaVersion and returns them on get', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, {
      result: entry(10).result,
      pdfBoxes: entry(10).pdfBoxes,
    });
    const got = await cache.get('book-a', 1);
    expect(got).toBeDefined();
    expect(got!.schemaVersion).toBe(OCR_CACHE_SCHEMA_VERSION);
    expect(got!.result.words[0]!.text).toBe('x'.repeat(10));
    expect(got!.pdfBoxes).toHaveLength(1);
  });

  it('rejects 0-word entries', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, {
      result: { ...entry(10).result, words: [] },
      pdfBoxes: [],
      schemaVersion: OCR_CACHE_SCHEMA_VERSION,
    });
    expect(await cache.get('book-a', 1)).toBeUndefined();
  });

  it('rejects entries where pdfBoxes length !== words length', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, {
      result: entry(10).result,
      pdfBoxes: [], // 0 boxes but 1 word
      schemaVersion: OCR_CACHE_SCHEMA_VERSION,
    });
    expect(await cache.get('book-a', 1)).toBeUndefined();
  });
});
