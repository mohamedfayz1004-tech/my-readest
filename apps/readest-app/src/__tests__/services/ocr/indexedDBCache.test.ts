import { describe, expect, it } from 'vitest';
import { OCRCache } from '@/services/ocr/indexedDBCache';

describe('OCRCache', () => {
  it('falls back to memory when IndexedDB is unavailable', async () => {
    const original = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    const cache = new OCRCache();
    const entry = { result: { text: 'x' }, pdfBoxes: [] } as never;
    await cache.set('book', 1, entry);
    await expect(cache.get('book', 1)).resolves.toBe(entry);
    Object.defineProperty(globalThis, 'indexedDB', { value: original, configurable: true });
  });
});
