// Separate, removable OCR result cache (integration plan §7).
//
// Keyed `version:bookHash:page`, LRU-evicted, capped at 200 pages / 100 MB.
// The source PDF is never touched; clearing this cache removes all OCR output.

export interface OCRCacheStorage {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

class MemoryStorage implements OCRCacheStorage {
  private readonly map = new Map<string, unknown>();

  async get(key: string): Promise<unknown | undefined> {
    return this.map.get(key);
  }

  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async keys(): Promise<string[]> {
    return [...this.map.keys()];
  }
}

export interface OCRCacheOptions {
  version: string;
  maxEntries?: number;
  maxBytes?: number;
  storage?: OCRCacheStorage;
}

export const DEFAULT_MAX_ENTRIES = 200;
export const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;

const estimateBytes = (value: unknown): number => {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
};

export class OCRCache {
  private readonly storage: OCRCacheStorage;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly version: string;
  /** LRU order: oldest first. */
  private readonly order: string[] = [];
  private readonly sizes = new Map<string, number>();
  private bytes = 0;

  constructor(options: OCRCacheOptions) {
    this.storage = options.storage ?? new MemoryStorage();
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.version = options.version;
  }

  key(bookHash: string, page: number): string {
    return `${this.version}:${bookHash}:${page}`;
  }

  async get<T = unknown>(bookHash: string, page: number): Promise<T | undefined> {
    const key = this.key(bookHash, page);
    const value = (await this.storage.get(key)) as T | undefined;
    if (value === undefined) return undefined;
    this.touch(key);
    return value;
  }

  async set(bookHash: string, page: number, value: unknown): Promise<void> {
    const key = this.key(bookHash, page);
    const size = estimateBytes(value);
    if (this.sizes.has(key)) this.removeMeta(key);
    await this.storage.set(key, value);
    this.sizes.set(key, size);
    this.order.push(key);
    this.bytes += size;
    this.evict();
  }

  async clear(): Promise<void> {
    for (const key of await this.storage.keys()) await this.storage.delete(key);
    this.order.length = 0;
    this.sizes.clear();
    this.bytes = 0;
  }

  get size(): number {
    return this.order.length;
  }

  get totalBytes(): number {
    return this.bytes;
  }

  private touch(key: string): void {
    const index = this.order.indexOf(key);
    if (index >= 0) this.order.splice(index, 1);
    this.order.push(key);
  }

  private removeMeta(key: string): void {
    const size = this.sizes.get(key) ?? 0;
    this.sizes.delete(key);
    this.bytes -= size;
    const index = this.order.indexOf(key);
    if (index >= 0) this.order.splice(index, 1);
  }

  private evict(): void {
    while (this.order.length > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.order[0];
      if (oldest === undefined) break;
      this.removeMeta(oldest);
      void this.storage.delete(oldest);
    }
  }
}
