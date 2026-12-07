import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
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

describe('OCRCache schema v2 rejection', () => {
  // Minimal IndexedDB mock to seed legacy v2 entries directly (bypassing set(),
  // which now always stamps v3). jsdom has no indexedDB, so we stub it.
  let storeMap: Map<string, unknown>;
  let deletedKeys: string[];

  const makeIndexedDBMock = () => {
    storeMap = new Map();
    deletedKeys = [];

    class IDBRequestMock {
      result: unknown = null;
      onsuccess: ((evt: Event) => void) | null = null;
      onerror: ((evt: Event) => void) | null = null;
      onupgradeneeded: ((evt: Event) => void) | null = null;
      dispatch(type: string) {
        const evt = new Event(type);
        if (type === 'success' && this.onsuccess) this.onsuccess(evt);
        if (type === 'error' && this.onerror) this.onerror(evt);
        if (type === 'upgradeneeded' && this.onupgradeneeded) this.onupgradeneeded(evt);
      }
    }

    class IDBObjectStoreMock {
      put(value: unknown, key: string) {
        storeMap.set(key, value);
        const req = new IDBRequestMock();
        Promise.resolve().then(() => {
          if (req.onsuccess) req.onsuccess(new Event('success'));
        });
        return req;
      }
      get(key: string) {
        const req = new IDBRequestMock();
        req.result = storeMap.get(key);
        Promise.resolve().then(() => {
          if (req.onsuccess) req.onsuccess(new Event('success'));
        });
        return req;
      }
      delete(key: string) {
        deletedKeys.push(key);
        storeMap.delete(key);
        const req = new IDBRequestMock();
        Promise.resolve().then(() => {
          if (req.onsuccess) req.onsuccess(new Event('success'));
        });
        return req;
      }
      openCursor() {
        const req = new IDBRequestMock();
        req.result = null;
        return req;
      }
    }

    class IDBTransactionMock {
      objectStore(_name: string) {
        return new IDBObjectStoreMock();
      }
      oncomplete: ((evt: Event) => void) | null = null;
      onerror: ((evt: Event) => void) | null = null;
    }

    class IDBDatabaseMock {
      objectStoreNames = { contains: () => true };
      createObjectStore() {
        return new IDBObjectStoreMock();
      }
      transaction(_name: string, _mode: string) {
        const tx = new IDBTransactionMock();
        // Fire oncomplete asynchronously to mirror real IDB behavior.
        Promise.resolve().then(() => {
          if (tx.oncomplete) tx.oncomplete(new Event('complete'));
        });
        return tx;
      }
      close() {}
    }

    const open = (_name: string, _version: number) => {
      const req = new IDBRequestMock();
      req.result = new IDBDatabaseMock();
      // Fire upgradeneeded + success asynchronously.
      Promise.resolve().then(() => {
        if (req.onupgradeneeded) req.onupgradeneeded(new Event('upgradeneeded'));
        if (req.onsuccess) req.onsuccess(new Event('success'));
      });
      return req;
    };

    return { open };
  };

  beforeEach(() => {
    const idbMock = makeIndexedDBMock();
    vi.stubGlobal('indexedDB', { open: idbMock.open });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects a v2 schema entry seeded directly into IndexedDB, returns undefined, and self-heals', async () => {
    const cache = new OCRCache();
    const key = 'book-a:1';

    // Seed a v2 entry directly into the mock IndexedDB store (bypass set()).
    const dbRequest = (indexedDB as { open: any }).open('readest-ocr-cache', 2);
    await new Promise<void>((resolve) => {
      dbRequest.onsuccess = () => {
        const db = dbRequest.result;
        const tx = db.transaction('pages', 'readwrite');
        tx.objectStore('pages').put({ ...entry(10), schemaVersion: 2 }, key);
        resolve();
      };
    });

    const got = await cache.get('book-a', 1);
    expect(got).toBeUndefined();
    // Self-heal: v2 entry should be deleted from the mock store.
    expect(deletedKeys).toContain(key);
  });

  it('accepts a v3 schema entry and returns it on get', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, {
      result: entry(10).result,
      pdfBoxes: entry(10).pdfBoxes,
      schemaVersion: OCR_CACHE_SCHEMA_VERSION,
    });
    const got = await cache.get('book-a', 1);
    expect(got).toBeDefined();
    expect(got!.schemaVersion).toBe(OCR_CACHE_SCHEMA_VERSION);
  });

  it('set() normalizes schemaVersion: 2 to current version (3)', async () => {
    const cache = new OCRCache();
    await cache.set('book-a', 1, {
      result: entry(10).result,
      pdfBoxes: entry(10).pdfBoxes,
      schemaVersion: 2,
    } as never);
    const got = await cache.get('book-a', 1);
    expect(got).toBeDefined();
    expect(got!.schemaVersion).toBe(OCR_CACHE_SCHEMA_VERSION);
  });
});
