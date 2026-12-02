import { describe, expect, it, vi } from 'vitest';
import { TesseractJsProvider } from '@/services/ocr/TesseractJsProvider';
import type { OCRPageResult, OCRProgress } from '@/services/ocr/types';

const emptyResult = (): OCRPageResult => ({
  text: 'hi',
  words: [],
  lines: [],
  paragraphs: [],
  languages: ['eng'],
  width: 1,
  height: 1,
  ocrVersion: 'test',
});

type Posted = {
  type: string;
  id?: string;
  corePath?: string;
  langPath?: string;
  langs?: string[];
  [key: string]: unknown;
};

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: Posted[] = [];
  terminated = false;
  respondToRecognize = true;
  failInit = false;

  constructor() {
    FakeWorker.instances.push(this);
  }

  postMessage(message: Posted) {
    this.posted.push(message);
    if (message.type === 'init') {
      if (this.failInit) {
        setTimeout(
          () => this.onmessage?.({ data: { type: 'error', id: 'init', message: 'model load failed' } } as MessageEvent),
          0,
        );
        return;
      }
      setTimeout(() => this.onmessage?.({ data: { type: 'ready' } } as MessageEvent), 0);
    } else if (message.type === 'recognize' && this.respondToRecognize) {
      const id = message.id!;
      setTimeout(
        () => this.onmessage?.({ data: { type: 'progress', id, status: 'recognizing text', progress: 0.5 } } as MessageEvent),
        0,
      );
      setTimeout(
        () => this.onmessage?.({ data: { type: 'result', id, data: emptyResult() } } as MessageEvent),
        1,
      );
    }
  }

  terminate() {
    this.terminated = true;
  }
}

const factory = (): Worker => new FakeWorker() as unknown as Worker;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('TesseractJsProvider', () => {
  it('initializes the worker with local asset paths and resolves a page', async () => {
    FakeWorker.instances = [];
    const provider = new TesseractJsProvider({ workerFactory: factory, assetBase: '/local-ocr/' });
    const progress: OCRProgress[] = [];
    const result = await provider.recognizePage(
      { image: {} as unknown as CanvasImageSource, width: 10, height: 10, languages: ['eng'] },
      (p) => progress.push(p),
    );
    expect(result.text).toBe('hi');
    const init = FakeWorker.instances[0]!.posted.find((m) => m.type === 'init')!;
    expect(init.corePath).toBe('/local-ocr/tesseract-core-lstm.wasm.js');
    expect(init.langPath).toBe('/local-ocr/lang');
    expect(init.langs).toEqual(['eng']);
    expect(progress.some((p) => p.status === 'recognizing text')).toBe(true);
  });

  it('recreates the worker when the language set changes', async () => {
    FakeWorker.instances = [];
    const provider = new TesseractJsProvider({ workerFactory: factory });
    await provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['eng'] });
    await provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['ara'] });
    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
    const init = FakeWorker.instances[1]!.posted.find((m) => m.type === 'init')!;
    expect(init.langs).toEqual(['ara']);
  });

  it('cancels an in-flight request and terminates the worker', async () => {
    FakeWorker.instances = [];
    const provider = new TesseractJsProvider({ workerFactory: factory });
    const promise = provider.recognizePage({
      image: {} as unknown as CanvasImageSource,
      width: 1,
      height: 1,
      languages: ['eng'],
    });
    await sleep(10);
    provider.cancel();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it('rejects a request that exceeds the timeout', async () => {
    FakeWorker.instances = [];
    const provider = new TesseractJsProvider({
      workerFactory: () => {
        const worker = new FakeWorker();
        worker.respondToRecognize = false;
        return worker as unknown as Worker;
      },
      requestTimeoutMs: 20,
      initTimeoutMs: 200,
    });
    await expect(
      provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['eng'] }),
    ).rejects.toThrow(/timed out/);
  });

  it('rejects when the model fails to load during init', async () => {
    FakeWorker.instances = [];
    const provider = new TesseractJsProvider({
      workerFactory: () => {
        const worker = new FakeWorker();
        worker.failInit = true;
        return worker as unknown as Worker;
      },
      initTimeoutMs: 500,
    });
    await expect(
      provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['eng'] }),
    ).rejects.toThrow(/model load failed/);
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const provider = new TesseractJsProvider({ workerFactory: factory });
    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.recognizePage({
        image: {} as unknown as CanvasImageSource,
        width: 1,
        height: 1,
        languages: ['eng'],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not call the factory twice for the same language set', async () => {
    FakeWorker.instances = [];
    const spy = vi.fn(factory);
    const provider = new TesseractJsProvider({ workerFactory: spy });
    await provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['eng'] });
    await provider.recognizePage({ image: {} as unknown as CanvasImageSource, width: 1, height: 1, languages: ['eng'] });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
