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
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,abc123',
    );
    hangingFetchMock.mockClear();
    globalThis.fetch = hangingFetch;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((cb: unknown) => {
      if (typeof cb === 'function') (cb as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('Gemini request timeout rejects with regular Error', async () => {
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

  it('OpenRouter request timeout rejects with regular Error', async () => {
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

describe('OpenRouter max_tokens 2048 + 402 retry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,abc123',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('request body sends max_tokens: 2048 by default', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      const body = _init?.body as string;
      expect(JSON.parse(body).max_tokens).toBe(2048);
      return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200,
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    hangingFetchMock.mockClear();

    const provider = new OpenRouterOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const result = await provider.recognizePage(input);

    expect(result.text).toBe('');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('402 with afford 1800 triggers ONE retry with max_tokens 1672', async () => {
    let calls = 0;
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      calls++;
      const body = _init?.body as string;
      const max_tokens = JSON.parse(body).max_tokens;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'can only afford 1800 credits, but you requested up to 8192 tokens',
              previous_errors: [{ message: 'can only afford 5102 credits' }],
            },
          }),
          { status: 402 },
        );
      }
      expect(max_tokens).toBe(1672);
      return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200,
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new OpenRouterOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const result = await provider.recognizePage(input);

    expect(result.text).toBe('');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('unrecoverable 402 (afford 400) throws short error, no raw JSON', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          error: {
            message: 'can only afford 400 credits',
            previous_errors: [{ message: 'previous error 1' }],
            user_id: 'user-12345',
            key: 'sk-very-secret-key-value',
          },
        }),
        { status: 402 },
      );
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new OpenRouterOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();

    await expect(provider.recognizePage(input)).rejects.toThrow(
      'OpenRouter 402: insufficient credits',
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    try {
      await provider.recognizePage(input);
    } catch (e) {
      const errMsg = String(e);
      expect(errMsg).not.toContain('user_id');
      expect(errMsg).not.toContain('previous_errors');
      expect(errMsg).not.toContain('sk-very-secret');
      expect(errMsg).not.toContain('{');
    }
  });
});

describe('Gemini short HTTP errors', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,abc123',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('Gemini non-OK error contains no pretty JSON', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          error: {
            message: 'API key invalid',
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        }),
        { status: 403 },
      );
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new GeminiOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();

    await expect(provider.recognizePage(input)).rejects.toThrow();
    try {
      await provider.recognizePage(input);
    } catch (e) {
      const errMsg = String(e);
      expect(errMsg).toContain('Gemini error (403)');
      expect(errMsg).toContain('check API key');
      expect(errMsg).not.toContain('{');
      expect(errMsg).not.toContain('details');
      expect(errMsg).not.toContain('user_id');
    }
  });

  it('Gemini plain-text non-JSON response uses line fallback, getLastParseNote reports it', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      const parts = [{ text: `line one` }];
      const content = { parts };
      const candidates = [{ content }];
      const body = JSON.stringify({ candidates });
      return new Response(body, { status: 200 });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new GeminiOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const result = await provider.recognizePage(input);

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]!.text).toBe('line one');
    expect(provider.getLastParseNote()).toBe('plain-text-line-fallback');
  });

  it('Gemini {blocks:[]} sets explicit parse note', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
      const parts = [{ text: JSON.stringify({ blocks: [] }) }];
      const content = { parts };
      const candidates = [{ content }];
      const body = JSON.stringify({ candidates });
      return new Response(body, { status: 200 });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new GeminiOcrProvider({ apiKey: 'test-key' });
    const input = makeInput();
    const result = await provider.recognizePage(input);

    expect(result.words).toHaveLength(0);
    expect(provider.getLastParseNote()).toContain('json-parse-0');
  });
});
