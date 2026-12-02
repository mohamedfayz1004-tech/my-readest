// Isolated Tesseract.js provider (integration plan §6/§7).
//
// Owns a single OCR worker, created on first use and reused. Switching the
// language set terminates and recreates the worker so at most one model is
// resident. Every request has a timeout and can be cancelled; a crash or
// timeout rejects the request and leaves normal viewing/TTS untouched.

import { OCR_ASSETS, OCR_ASSET_BASE } from './ocrAssets';
import type { OCRLanguage, OCRPageInput, OCRPageResult, OCRProgress, OCRProvider } from './types';
import type { OCRWorkerRequest, OCRWorkerResponse } from './ocr-worker-protocol';

export interface TesseractProviderConfig {
  /** Override the local asset base (tests). */
  assetBase?: string;
  idleTimeoutMs?: number;
  requestTimeoutMs?: number;
  initTimeoutMs?: number;
  /** Injectable for tests; defaults to the bundled worker module. */
  workerFactory?: () => Worker;
}

interface PendingRequest {
  id: string;
  resolve: (result: OCRPageResult) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: OCRProgress) => void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  abortHandler?: () => void;
}

const DEFAULT_IDLE_MS = 60_000;
const DEFAULT_REQUEST_MS = 60_000;
const DEFAULT_INIT_MS = 60_000;

export class TesseractJsProvider implements OCRProvider {
  private readonly config: Required<
    Pick<TesseractProviderConfig, 'idleTimeoutMs' | 'requestTimeoutMs' | 'initTimeoutMs'>
  > &
    TesseractProviderConfig;
  private worker: Worker | null = null;
  private currentLangs: OCRLanguage[] = [];
  private readonly pending = new Map<string, PendingRequest>();
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private requestCounter = 0;

  constructor(config: TesseractProviderConfig = {}) {
    this.config = {
      idleTimeoutMs: config.idleTimeoutMs ?? DEFAULT_IDLE_MS,
      requestTimeoutMs: config.requestTimeoutMs ?? DEFAULT_REQUEST_MS,
      initTimeoutMs: config.initTimeoutMs ?? DEFAULT_INIT_MS,
      ...config,
    };
  }

  async recognizePage(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
    const langs: OCRLanguage[] = input.languages?.length ? input.languages : ['eng'];
    await this.ensureWorker(langs);
    this.resetIdleTimer();

    const id = `ocr-${++this.requestCounter}`;
    return new Promise<OCRPageResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.terminate();
        reject(new Error(`OCR request ${id} timed out`));
      }, this.config.requestTimeoutMs);

      const pending: PendingRequest = {
        id,
        resolve,
        reject,
        onProgress,
        timer,
        signal: input.signal,
      };
      if (input.signal) {
        pending.abortHandler = () => {
          this.pending.delete(id);
          clearTimeout(timer);
          this.terminate();
          reject(new DOMException('OCR cancelled', 'AbortError'));
        };
        input.signal.addEventListener('abort', pending.abortHandler, { once: true });
      }
      this.pending.set(id, pending);
      // Chromium cannot structured-clone an HTMLCanvasElement to a worker.
      // Encode to PNG bytes off the main thread; Uint8Array is cloneable and
      // avoids base64 data-URL overhead on Android. The pending entry is
      // registered first so cancellation during encoding still rejects.
      void this.toWorkerImage(input.image).then(
        (image) => {
          if (this.pending.has(id)) {
            this.post({ type: 'recognize', id, image, width: input.width, height: input.height });
          }
        },
        (error) => {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  cancel(): void {
    this.terminate();
  }

  terminate(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      if (pending.signal && pending.abortHandler) {
        pending.signal.removeEventListener('abort', pending.abortHandler);
      }
      pending.reject(new DOMException('OCR cancelled', 'AbortError'));
    }
    this.pending.clear();
    this.initReject?.(new DOMException('OCR cancelled', 'AbortError'));
    this.initResolve = null;
    this.initReject = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.currentLangs = [];
  }

  private async ensureWorker(langs: OCRLanguage[]): Promise<void> {
    if (this.worker && sameLangs(this.currentLangs, langs)) return;
    this.terminate();
    const worker = this.config.workerFactory
      ? this.config.workerFactory()
      : new Worker(new URL('../../workers/ocr.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.currentLangs = langs;
    worker.onmessage = (event: MessageEvent<OCRWorkerResponse>) => this.handleMessage(event.data);
    worker.onerror = (event) => this.failAll(new Error(event.message || 'OCR worker crashed'));

    const ready = new Promise<void>((resolve, reject) => {
      this.initResolve = resolve;
      this.initReject = reject;
    });
    const rawBase = this.config.assetBase ?? OCR_ASSET_BASE;
    const origin = globalThis.location?.origin;
    // Blob workers cannot resolve relative URLs; the real app passes absolute
    // same-origin URLs. Tests that inject an assetBase keep it verbatim.
    const base = this.config.assetBase || !origin ? rawBase : new URL(rawBase, origin).href;
    this.post({
      type: 'init',
      id: 'init',
      langs,
      corePath: `${base}${OCR_ASSETS.core.jsFile}`,
      wasmPath: `${base}${OCR_ASSETS.core.wasmFile}`,
      workerPath: `${base}${OCR_ASSETS.workerFile}`,
      langPath: `${base}${OCR_ASSETS.langDir}`,
    });
    await withTimeout(ready, this.config.initTimeoutMs, () => this.terminate());
  }

  private handleMessage(message: OCRWorkerResponse): void {
    if (message.type === 'ready') {
      this.initResolve?.();
      this.initResolve = null;
      this.initReject = null;
      return;
    }
    if (message.type === 'progress') {
      this.pending.get(message.id)?.onProgress?.({
        id: message.id,
        status: message.status,
        progress: message.progress,
      });
      return;
    }
    if (message.type === 'error' && message.id === 'init') {
      const error = new Error(message.message);
      this.initReject?.(error);
      this.initResolve = null;
      this.initReject = null;
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      this.currentLangs = [];
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    if (message.type === 'result') {
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (pending.signal && pending.abortHandler) {
        pending.signal.removeEventListener('abort', pending.abortHandler);
      }
      pending.resolve(message.data);
      return;
    }
    if (message.type === 'error') {
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (pending.signal && pending.abortHandler) {
        pending.signal.removeEventListener('abort', pending.abortHandler);
      }
      pending.reject(new Error(message.message));
    }
  }

  private failAll(error: Error): void {
    this.initReject?.(error);
    this.initResolve = null;
    this.initReject = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.currentLangs = [];
  }

  private async toWorkerImage(image: unknown): Promise<unknown> {
    if (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) {
      const blob = await new Promise<Blob | null>((resolve) => image.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('OCR: unable to encode page canvas');
      return new Uint8Array(await blob.arrayBuffer());
    }
    if (typeof OffscreenCanvas !== 'undefined' && image instanceof OffscreenCanvas) {
      const blob = await image.convertToBlob({ type: 'image/png' });
      return new Uint8Array(await blob.arrayBuffer());
    }
    return image;
  }

  private post(message: OCRWorkerRequest): void {
    this.worker?.postMessage(message);
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.terminate(), this.config.idleTimeoutMs);
  }
}

const sameLangs = (a: OCRLanguage[], b: OCRLanguage[]): boolean =>
  a.length === b.length && a.every((lang, index) => lang === b[index]);

const withTimeout = async <T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => void,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error('OCR initialization timed out'));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
