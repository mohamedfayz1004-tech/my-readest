// Two-tier OCR cache: bounded memory LRU in front of IndexedDB. PDF user-space
// boxes are stored per book+page. IndexedDB failures degrade to memory-only.

import type { OCRBBox, OCRPageResult } from './types';

export interface OCRCacheEntry {
  result: OCRPageResult;
  pdfBoxes: OCRBBox[];
}

const DB_NAME = 'readest-ocr-cache';
const STORE = 'pages';
const MEMORY_LIMIT = 32;

const keyOf = (bookHash: string, page: number): string => `${bookHash}:${page}`;

export class OCRCache {
  #memory = new Map<string, OCRCacheEntry>();
  #db: Promise<IDBDatabase | null> | null = null;

  #open(): Promise<IDBDatabase | null> {
    if (this.#db) return this.#db;
    this.#db = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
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
          this.#memory.set(key, value);
          while (this.#memory.size > MEMORY_LIMIT)
            this.#memory.delete(this.#memory.keys().next().value!);
        }
        resolve(value);
      };
      request.onerror = () => resolve(undefined);
    });
  }

  async set(bookHash: string, page: number, entry: OCRCacheEntry): Promise<void> {
    const key = keyOf(bookHash, page);
    this.#memory.set(key, entry);
    while (this.#memory.size > MEMORY_LIMIT) this.#memory.delete(this.#memory.keys().next().value!);
    const db = await this.#open();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}
