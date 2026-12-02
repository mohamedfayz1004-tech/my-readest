import { describe, expect, it } from 'vitest';
import { OCRCache, type OCRCacheStorage } from '@/services/ocr/ocrCache';

class MemoryStorage implements OCRCacheStorage {
  readonly map = new Map<string, unknown>();
  async get(key: string) {
    return this.map.get(key);
  }
  async set(key: string, value: unknown) {
    this.map.set(key, value);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async keys() {
    return [...this.map.keys()];
  }
}

describe('OCRCache', () => {
  it('stores and retrieves a page result', async () => {
    const cache = new OCRCache({ version: 'v1' });
    await cache.set('book', 3, { text: 'hi' });
    expect(await cache.get('book', 3)).toEqual({ text: 'hi' });
    expect(await cache.get('book', 4)).toBeUndefined();
  });

  it('namespaces keys by version', async () => {
    const cache = new OCRCache({ version: 'v1' });
    await cache.set('book', 1, 'one');
    expect(cache.key('book', 1)).toBe('v1:book:1');
    const bumped = new OCRCache({ version: 'v2' });
    expect(bumped.key('book', 1)).toBe('v2:book:1');
  });

  it('evicts the least-recently-used entry beyond maxEntries', async () => {
    const cache = new OCRCache({ version: 'v1', maxEntries: 2 });
    await cache.set('book', 1, 'a');
    await cache.set('book', 2, 'b');
    await cache.get('book', 1); // touch 1
    await cache.set('book', 3, 'c');
    expect(await cache.get('book', 2)).toBeUndefined();
    expect(await cache.get('book', 1)).toBe('a');
    expect(await cache.get('book', 3)).toBe('c');
  });

  it('evicts entries beyond maxBytes', async () => {
    const cache = new OCRCache({ version: 'v1', maxBytes: 10 });
    await cache.set('book', 1, '0123456789ABCDEF'); // 16 chars
    expect(cache.size).toBe(0);
    expect(await cache.get('book', 1)).toBeUndefined();
  });

  it('clears all entries', async () => {
    const storage = new MemoryStorage();
    const cache = new OCRCache({ version: 'v1', storage });
    await cache.set('book', 1, 'a');
    await cache.clear();
    expect(await cache.get('book', 1)).toBeUndefined();
    expect(await storage.keys()).toEqual([]);
  });
});