import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiOcrProvider } from '@/services/ocr/GeminiOcrProvider';
import { OpenRouterOcrProvider } from '@/services/ocr/OpenRouterOcrProvider';
import type { OCRLanguage } from '@/services/ocr/types';

const originalFetch = globalThis.fetch;

const makeInput = (abortSignal?: AbortSignal) => ({
  image: {} as unknown as CanvasImageSource,
  width: 100,
  height: 100,
  languages: ['eng'] as OCRLanguage[],
  signal: abortSignal,
});

const hangingFetchMock = vi.fn((_url: string, init?: RequestInit) => {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
      signal?.removeEventListener('abort', onAbort);
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    // never resolves otherwise
  });
});

const hangingFetch = hangingFetchMock as unknown as typeof fetch;

describe('timeout vs user abort', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,abc123');
    hangingFetchMock.mockClear();
    globalThis.fetch = hangingFetch;
    // Fire setTimeout callbacks immediately so the 60s timeout triggers synchronously.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(
      ((cb: unknown) => {
        if (typeof cb === 'function') (cb as () => void)();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('Gemini request timeout rejects with regular Error (not AbortError)', async () => {
    const provider = new GeminiOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const promise = provider.recognizePage(input);

    await expect(promise).rejects.toThrow(Error);
    await expect(promise).rejects.not.toThrow(DOMException);
  });

  it('Gemini user abort rejects with AbortError', async () => {
    const controller = new AbortController();
    const provider = new GeminiOcrProvider({ apiKey: 'test-key' });
    const input = makeInput(controller.signal);
    const promise = provider.recognizePage(input);

    controller.abort();

    await expect(promise).rejects.toThrow(DOMException);
    await expect(promise).rejects.toThrow('OCR cancelled');
  });

  it('OpenRouter request timeout rejects with regular Error (not AbortError)', async () => {
    const provider = new OpenRouterOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const promise = provider.recognizePage(input);

    await expect(promise).rejects.toThrow(Error);
    await expect(promise).rejects.not.toThrow(DOMException);
  });

  it('OpenRouter user abort rejects with AbortError', async () => {
    const controller = new AbortController();
    const provider = new OpenRouterOcrProvider({ apiKey: 'test-key' });
    const input = makeInput(controller.signal);
    const promise = provider.recognizePage(input);

    controller.abort();

    await expect(promise).rejects.toThrow(DOMException);
    await expect(promise).rejects.toThrow('OCR cancelled');
  });
});
