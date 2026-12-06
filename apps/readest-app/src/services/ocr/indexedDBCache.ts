// Two-tier OCR cache: bounded memory LRU in front of IndexedDB. PDF user-space
// boxes are stored per book+page. IndexedDB failures degrade to memory-only.

import type { OCRBBox, OCRPageResult } from './types';

export interface OCRCacheEntry {
  result: OCRPageResult;
  pdfBoxes: OCRBBox[];
  schemaVersion: number;
}

export const OCR_CACHE_SCHEMA_VERSION = 2;

const DB_NAME = 'readest-ocr-cache';
const STORE = 'pages';
const MEMORY_LIMIT = 32;

const keyOf = (bookHash: string, page: number): string => `${bookHash}:${page}`;

const isValidCacheEntry = (entry: OCRCacheEntry): boolean => {
  if (!entry || entry.schemaVersion !== OCR_CACHE_SCHEMA_VERSION) return false;
  if (!entry.result || !Array.isArray(entry.result.words) || entry.result.words.length === 0)
    return false;
  if (!Array.isArray(entry.pdfBoxes) || entry.pdfBoxes.length !== entry.result.words.length)
    return false;
  return true;
};

export class OCRCache {
  #memory = new Map<string, OCRCacheEntry>();
  #db: Promise<IDBDatabase | null> | null = null;

  #open(): Promise<IDBDatabase | null> {
    if (this.#db) return this.#db;
    this.#db = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE))
          request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    return this.#db;
  }

  async get(bookHash: string, page: number): Promise<OCRCacheEntry | undefined> {
    const key = keyOf(bookHash, page);
    const memory = this.#memory.get(key);
    if (memory) {
      if (!isValidCacheEntry(memory)) {
        this.#memory.delete(key);
        return undefined;
      }
      this.#memory.delete(key);
      this.#memory.set(key, memory);
      return memory;
    }
    const db = await this.#open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(key);
      request.onsuccess = () => {
        const value = request.result as OCRCacheEntry | undefined;
        if (value) {
          if (!isValidCacheEntry(value)) {
            // Self-heal: delete invalid entry from IndexedDB.
            void this.delete(bookHash, page);
            resolve(undefined);
            return;
          }
          this.#memory.set(key, value);
          while (this.#memory.size > MEMORY_LIMIT)
            this.#memory.delete(this.#memory.keys().next().value!);
        }
        resolve(value);
      };
      request.onerror = () => resolve(undefined);
    });
  }

  async set(
    bookHash: string,
    page: number,
    entry: Omit<OCRCacheEntry, 'schemaVersion'> & { schemaVersion?: number },
  ): Promise<void> {
    const normalized: OCRCacheEntry = { ...entry, schemaVersion: OCR_CACHE_SCHEMA_VERSION };
    if (!isValidCacheEntry(normalized)) return;
    const key = keyOf(bookHash, page);
    this.#memory.set(key, normalized);
    while (this.#memory.size > MEMORY_LIMIT) this.#memory.delete(this.#memory.keys().next().value!);
    const db = await this.#open();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(normalized, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async delete(bookHash: string, page: number): Promise<void> {
    const key = keyOf(bookHash, page);
    this.#memory.delete(key);
    const db = await this.#open();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async getBookCacheStats(bookHash: string): Promise<{ pages: number; bytes: number }> {
    const prefix = `${bookHash}:`;
    const db = await this.#open();
    if (!db) {
      let pages = 0;
      let bytes = 0;
      for (const [key, entry] of this.#memory) {
        if (key.startsWith(prefix) && isValidCacheEntry(entry)) {
          pages++;
          bytes += JSON.stringify(entry).length;
        }
      }
      return { pages, bytes };
    }
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).openCursor();
      let pages = 0;
      let bytes = 0;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve({ pages, bytes });
          return;
        }
        const value = cursor.value as OCRCacheEntry;
        if (String(cursor.key).startsWith(prefix) && isValidCacheEntry(value)) {
          pages++;
          bytes += JSON.stringify(value).length;
        }
        cursor.continue();
      };
      request.onerror = () => resolve({ pages, bytes });
    });
  }

  async clearBookCache(bookHash: string): Promise<void> {
    const prefix = `${bookHash}:`;
    for (const key of [...this.#memory.keys()]) {
      if (key.startsWith(prefix)) this.#memory.delete(key);
    }
    const db = await this.#open();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const request = tx.objectStore(STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (String(cursor.key).startsWith(prefix)) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}
