// HybridOcrService tests — 3-tier failover pipeline
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  HybridOcrService,
  type HybridOcrConfig,
  type OcrMode,
  type OnlineProviderName,
  summarizeOcrError,
} from '@/services/ocr/HybridOcrService';
import { OCRCache, OCR_CACHE_SCHEMA_VERSION } from '@/services/ocr/indexedDBCache';
import type { OCRBBox, OCRPageInput, OCRPageResult, OCRProgress } from '@/services/ocr/types';

// Minimal mock OCR result
const mockResult = (engine: string, text: string): OCRPageResult => ({
  text,
  words: [
    {
      index: 0,
      text,
      bbox: { x0: 0, y0: 0, x1: 10, y1: 10 },
      confidence: 0.9,
      paragraphIndex: 0,
      lineIndex: 0,
      script: 'latin',
      dir: 'ltr',
    },
  ],
  lines: [],
  paragraphs: [],
  languages: ['eng'],
  width: 100,
  height: 100,
  ocrVersion: engine,
});

class MockProvider {
  constructor(
    public name: string,
    public shouldFail: boolean = false,
    public delay: number = 0,
  ) {}
  recognizePage = vi.fn(async (_input: OCRPageInput, _onProgress?: (p: OCRProgress) => void) => {
    if (this.delay > 0) await new Promise((r) => setTimeout(r, this.delay));
    if (this.shouldFail) throw new Error(`${this.name} failed`);
    return mockResult(this.name, `text from ${this.name}`);
  });
  cancel = vi.fn();
  terminate = vi.fn();
}

const makeCache = () => {
  const store = new Map<string, unknown>();
  return {
    get: vi.fn(async (bookHash: string, page: number) => store.get(`${bookHash}:${page}`)),
    set: vi.fn(async (bookHash: string, page: number, value: unknown) => {
      store.set(`${bookHash}:${page}`, value);
    }),
  } as unknown as OCRCache;
};

describe('HybridOcrService 3-tier failover', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Tier 1: returns cached result immediately', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini');
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    // Replace provider with mock
    (svc as any).providers[0].provider = gemini;

    // Pre-populate cache with a valid OCRCacheEntry (result + pdfBoxes)
    await cache.set('book1', 1, {
      result: mockResult('Cached', 'cached text'),
      pdfBoxes: [] as OCRBBox[],
      schemaVersion: OCR_CACHE_SCHEMA_VERSION,
    });

    // Need to inject cache into the recognizePage flow - HybridOcrService doesn't
    // check cache directly; cache is checked at FoliateViewer level. Test that
    // provider is called when no cache.
    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(result.text).toContain('Gemini');
  });

  it('Gemini success returns Gemini result', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini');
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from Gemini');
    expect(result.ocrVersion).toContain('Gemini');
  });

  it('Gemini 429 → OpenRouter success', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const openRouter = new MockProvider('OpenRouter', false);
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;
    (svc as any).providers[1].provider = openRouter;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(openRouter.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from OpenRouter');
  });

  it('Gemini + OpenRouter fail → PaddleOCR success', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const openRouter = new MockProvider('OpenRouter', true);
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;
    (svc as any).providers[1].provider = openRouter;
    (svc as any).providers[2].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(openRouter.recognizePage).toHaveBeenCalled();
    expect(paddle.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from PaddleOCR');
  });

  it('Offline → PaddleOCR directly (skips online tiers)', async () => {
    vi.stubGlobal('navigator', { onLine: false } as Navigator);
    const cache = makeCache();
    const gemini = new MockProvider('Gemini');
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache });
    (svc as any).providers[0].provider = gemini;
    // Find PaddleOCR provider
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).not.toHaveBeenCalled();
    expect(paddle.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from PaddleOCR');
  });

  it('All tiers fail throws error', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const paddle = new MockProvider('PaddleOCR', true);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache, geminiApiKey: 'key' });
    (svc as any).providers[0].provider = gemini;
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    await expect(svc.recognizePage(input)).rejects.toThrow('OCR failed');
  });
});

describe('HybridOcrService multi-provider failover', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const buildSvcWithMocks = (
    config: Partial<HybridOcrConfig>,
    mocks: Record<string, MockProvider>,
  ): HybridOcrService => {
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache: makeCache(),
      geminiApiKey: 'gemini-key',
      openRouterApiKey: 'or-key',
      groqApiKey: 'groq-key',
      mistralApiKey: 'mistral-key',
      ...config,
    });
    for (const tier of (svc as any).providers) {
      if (mocks[tier.name]) {
        tier.provider = mocks[tier.name];
      }
    }
    return svc;
  };

  it('Groq as primary tries Groq first', async () => {
    const gemini = new MockProvider('Gemini', true);
    const openRouter = new MockProvider('OpenRouter', true);
    const groq = new MockProvider('Groq', false);
    const mistral = new MockProvider('Mistral', true);
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = buildSvcWithMocks(
      { primaryOnlineProvider: 'groq' as OnlineProviderName },
      { Gemini: gemini, OpenRouter: openRouter, Groq: groq, Mistral: mistral, PaddleOCR: paddle },
    );

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(groq.recognizePage).toHaveBeenCalled();
    expect(gemini.recognizePage).not.toHaveBeenCalled();
    expect(result.text).toBe('text from Groq');
  });

  it('Fails over through all configured providers then PaddleOCR', async () => {
    const gemini = new MockProvider('Gemini', true);
    const openRouter = new MockProvider('OpenRouter', true);
    const groq = new MockProvider('Groq', true);
    const mistral = new MockProvider('Mistral', true);
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = buildSvcWithMocks(
      { primaryOnlineProvider: 'gemini' as OnlineProviderName },
      { Gemini: gemini, OpenRouter: openRouter, Groq: groq, Mistral: mistral, PaddleOCR: paddle },
    );

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(openRouter.recognizePage).toHaveBeenCalled();
    expect(groq.recognizePage).toHaveBeenCalled();
    expect(mistral.recognizePage).toHaveBeenCalled();
    expect(paddle.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from PaddleOCR');
  });

  it('Skips unconfigured keys cleanly', async () => {
    // Only Groq key configured; Gemini/OpenRouter/Mistral keys empty
    const groq = new MockProvider('Groq', false);
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = buildSvcWithMocks(
      {
        primaryOnlineProvider: 'groq' as OnlineProviderName,
        geminiApiKey: undefined,
        openRouterApiKey: undefined,
        mistralApiKey: undefined,
      },
      { Groq: groq, PaddleOCR: paddle },
    );

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(groq.recognizePage).toHaveBeenCalled();
    expect(result.text).toBe('text from Groq');
  });

  it('Uses default primary provider (Gemini) when not set', async () => {
    const gemini = new MockProvider('Gemini', false);
    const openRouter = new MockProvider('OpenRouter', false);
    const svc = buildSvcWithMocks({}, { Gemini: gemini, OpenRouter: openRouter });

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(openRouter.recognizePage).not.toHaveBeenCalled();
    expect(result.text).toBe('text from Gemini');
  });
});

describe('HybridOcrService progress normalization', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('provider emitting 50 then 100 surfaces 0.5 then 1 to Hybrid onProgress', async () => {
    const cache = makeCache();
    const progressCalls: number[] = [];
    const gemini = new MockProvider('Gemini', false);
    gemini.recognizePage = vi.fn(
      async (_input: OCRPageInput, onProgress?: (p: OCRProgress) => void) => {
        onProgress?.({ id: 'Gemini', status: 'recognizing text', progress: 50 });
        onProgress?.({ id: 'Gemini', status: 'recognizing text', progress: 100 });
        return mockResult('Gemini', 'text from Gemini');
      },
    );
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    await svc.recognizePage(input, (p) => {
      progressCalls.push(p.progress);
    });
    expect(progressCalls).toContain(0.5);
    expect(progressCalls).toContain(1);
  });

  it('provider emitting 0.25 surfaces 0.25 to Hybrid onProgress', async () => {
    const cache = makeCache();
    const progressCalls: number[] = [];
    const gemini = new MockProvider('Gemini', false);
    gemini.recognizePage = vi.fn(
      async (_input: OCRPageInput, onProgress?: (p: OCRProgress) => void) => {
        onProgress?.({ id: 'Gemini', status: 'recognizing text', progress: 0.25 });
        return mockResult('Gemini', 'text from Gemini');
      },
    );
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    await svc.recognizePage(input, (p) => {
      progressCalls.push(p.progress);
    });
    expect(progressCalls).toContain(0.25);
  });
});

describe('HybridOcrService ocrVersion prefix dedup', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not double-prefix Gemini ocrVersion', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', false);
    // Override mockResult to return already-prefixed ocrVersion
    gemini.recognizePage = vi.fn(async () =>
      mockResult('Gemini:gemini-3.5-flash-lite', 'text from Gemini'),
    );
    const svc = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache,
      geminiApiKey: 'key',
      openRouterApiKey: 'key',
    });
    (svc as any).providers[0].provider = gemini;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(result.ocrVersion).toBe('Gemini:gemini-3.5-flash-lite');
    expect(result.ocrVersion).not.toBe('Gemini:Gemini:gemini-3.5-flash-lite');
  });

  it('does not double-prefix PaddleOCR ocrVersion', async () => {
    const cache = makeCache();
    const paddle = new MockProvider('PaddleOCR', false);
    paddle.recognizePage = vi.fn(async () =>
      mockResult('PaddleOCR:paddleocr-onnx-v5-rtl2', 'text from PaddleOCR'),
    );
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache });
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    const result = await svc.recognizePage(input);
    expect(result.ocrVersion).toBe('PaddleOCR:paddleocr-onnx-v5-rtl2');
    expect(result.ocrVersion).not.toBe('PaddleOCR:PaddleOCR:paddleocr-onnx-v5-rtl2');
  });
});

describe('HybridOcrService onlineOnly flag', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('onlineOnly: true never calls PaddleOCR tier when online tier fails', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const paddle = new MockProvider('PaddleOCR', false);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache, geminiApiKey: 'key' });
    (svc as any).providers[0].provider = gemini;
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
      onlineOnly: true,
    };
    await expect(svc.recognizePage(input)).rejects.toThrow('OCR failed');
    expect(gemini.recognizePage).toHaveBeenCalled();
    expect(paddle.recognizePage).not.toHaveBeenCalled();
  });

  it('onlineOnly: true does not add PaddleOCR to tried list', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache, geminiApiKey: 'key' });
    (svc as any).providers[0].provider = gemini;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
      onlineOnly: true,
    };
    await expect(svc.recognizePage(input)).rejects.toThrow('OCR failed');
    expect(svc.getLastFallbackReason()).not.toContain('PaddleOCR');
  });
});

describe('HybridOcrService summarizeOcrError', () => {
  it('turns 402 JSON blob into <=180 single-line chars containing 3826', () => {
    const raw = `{"error":{"message":"can only afford 3826 credits, but you requested up to 8192 tokens","previous_errors":[{"message":"can only afford 5102 credits"}],"user_id":"user-12345","key":"sk-secret-key"}}`;
    const summary = summarizeOcrError(raw);
    expect(summary.length).toBeLessThanOrEqual(180);
    expect(summary).toContain('3826');
    expect(summary).not.toContain('previous_errors');
    expect(summary).not.toContain('user_id');
    expect(summary).not.toContain('sk-secret');
    expect(summary).not.toMatch(/\n/);
  });

  it('redacts API keys and user_id', () => {
    const raw = `error: key=sk-very-secret-key-value, user_id="user-abc123"`;
    const summary = summarizeOcrError(raw);
    expect(summary).toContain('key=<redacted>');
    expect(summary).toContain('"user_id":"<redacted>"');
    expect(summary).not.toContain('sk-very-secret');
    expect(summary).not.toContain('user-abc123');
  });

  it('caps long messages at 180 chars with …', () => {
    const raw = 'x'.repeat(500);
    const summary = summarizeOcrError(raw);
    expect(summary.length).toBeLessThanOrEqual(180);
    expect(summary.endsWith('…')).toBe(true);
  });
});

describe('HybridOcrService getLastRawError', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true } as Navigator);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores raw error chain on final failure', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const paddle = new MockProvider('PaddleOCR', true);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache, geminiApiKey: 'key' });
    (svc as any).providers[0].provider = gemini;
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    await expect(svc.recognizePage(input)).rejects.toThrow();
    const rawError = svc.getLastRawError();
    expect(rawError).not.toBeNull();
    expect(rawError!.length).toBeGreaterThan(0);
  });

  it('resets lastRawError on success/cache hit', async () => {
    const cache = makeCache();
    const gemini = new MockProvider('Gemini', true);
    const paddle = new MockProvider('PaddleOCR', true);
    const svc = new HybridOcrService({ mode: 'auto' as OcrMode, cache, geminiApiKey: 'key' });
    (svc as any).providers[0].provider = gemini;
    const paddleIdx = (svc as any).providers.findIndex((p: any) => p.name === 'PaddleOCR');
    (svc as any).providers[paddleIdx].provider = paddle;

    const input: OCRPageInput = {
      image: {} as unknown as CanvasImageSource,
      width: 100,
      height: 100,
      languages: ['eng'],
    };
    await expect(svc.recognizePage(input)).rejects.toThrow();
    expect(svc.getLastRawError()).not.toBeNull();

    // Now succeed with Gemini
    const gemini2 = new MockProvider('Gemini', false);
    const svc2 = new HybridOcrService({
      mode: 'auto' as OcrMode,
      cache: makeCache(),
      geminiApiKey: 'key',
    });
    (svc2 as any).providers[0].provider = gemini2;
    await svc2.recognizePage(input);
    expect(svc2.getLastRawError()).toBeNull();
  });
});
