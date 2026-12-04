// 4-Tier Automatic Hybrid OCR Failover Pipeline
//
// Tier order:
//   1. IndexedDB Cache — instant hit if page already cached
//   2. Gemini Vision (online, 429 cooldown → fall through)
//   3. OpenRouter Vision (online, 429 cooldown → fall through)
//   4. PaddleOCR ONNX (offline) → Tesseract safety net
//
// Every successful result is permanently cached in IndexedDB with engine
// quality metadata. Higher-accuracy online results are never overwritten
// by offline scans.

import { OCRCache } from './indexedDBCache';
import { GeminiOcrProvider } from './GeminiOcrProvider';
import { OpenRouterOcrProvider } from './OpenRouterOcrProvider';
import { PaddleOcrProvider } from './PaddleOcrProvider';
import { TesseractJsProvider } from './TesseractJsProvider';
import type { OCRLanguage, OCRPageInput, OCRPageResult, OCRProgress, OCRProvider } from './types';

export type OcrMode = 'auto' | 'offline-paddle' | 'offline-tesseract';

export interface HybridOcrConfig {
  mode: OcrMode;
  geminiApiKey?: string;
  geminiModel?: string;
  openRouterApiKey?: string;
  openRouterModel?: string;
  includeTableDiagramNarration?: boolean;
  cache: OCRCache;
}

export interface OcrEngineBadge {
  engine: 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract';
  label: string;
}

const ENGINE_LABELS: Record<string, string> = {
  Cached: 'Cached',
  Gemini: 'Gemini',
  OpenRouter: 'OpenRouter',
  PaddleOCR: 'PaddleOCR',
  Tesseract: 'Tesseract',
};

export class HybridOcrService implements OCRProvider {
  private config: HybridOcrConfig;
  private providers: Array<{ name: string; provider: OCRProvider | null; enabled: boolean }> = [];
  private tesseract: TesseractJsProvider | null = null;
  private lastEngine: 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract' | null = null;
  private lastFallbackReason: string | null = null;

  constructor(config: HybridOcrConfig) {
    this.config = config;
    this.buildProviders();
  }

  private buildProviders(): void {
    this.providers = [];

    // Tier 2: Gemini (online)
    if (this.config.mode === 'auto' && this.config.geminiApiKey) {
      this.providers.push({
        name: 'Gemini',
        provider: new GeminiOcrProvider({
          apiKey: this.config.geminiApiKey,
          model: this.config.geminiModel,
          includeTableDiagramNarration: this.config.includeTableDiagramNarration,
        }),
        enabled: true,
      });
    }

    // Tier 3: OpenRouter (online)
    if (this.config.mode === 'auto' && this.config.openRouterApiKey) {
      this.providers.push({
        name: 'OpenRouter',
        provider: new OpenRouterOcrProvider({
          apiKey: this.config.openRouterApiKey,
          model: this.config.openRouterModel,
          includeTableDiagramNarration: this.config.includeTableDiagramNarration,
        }),
        enabled: true,
      });
    }

    // Tier 4: PaddleOCR (offline)
    if (this.config.mode === 'auto' || this.config.mode === 'offline-paddle') {
      this.providers.push({
        name: 'PaddleOCR',
        provider: new PaddleOcrProvider(),
        enabled: true,
      });
    }

    // Safety net: Tesseract — always present in auto and offline-paddle modes,
    // and the only tier in offline-tesseract mode, so Auto never returns empty
    // if PaddleOCR fails to initialize on Android WebView.
    if (this.config.mode === 'auto' || this.config.mode === 'offline-paddle' || this.config.mode === 'offline-tesseract') {
      if (!this.tesseract) this.tesseract = new TesseractJsProvider();
      this.providers.push({
        name: 'Tesseract',
        provider: this.tesseract,
        enabled: true,
      });
    }
  }

  updateConfig(next: Partial<HybridOcrConfig>): void {
    this.config = { ...this.config, ...next };
    this.buildProviders();
  }

  async recognizePage(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

    const languages = input.languages ?? ['eng'];

    // Determine which providers to try based on mode and online status
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const ordered = [...this.providers].filter((p) => p.enabled && p.provider);

    let tried: string[] = [];
    for (const tier of ordered) {
      if (!tier.provider) continue;

      // Skip online providers when offline
      if ((tier.name === 'Gemini' || tier.name === 'OpenRouter') && !isOnline) continue;

      try {
        onProgress?.({ id: tier.name, status: 'recognizing text', progress: 0 });
        const result = await tier.provider.recognizePage(input, onProgress);
        this.lastEngine = tier.name as 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract';
        this.lastFallbackReason = tried.length ? `${tried.join(' → ')} → ${tier.name}` : null;
        return { ...result, ocrVersion: `${tier.name}:${result.ocrVersion}` };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        tried.push(tier.name);
        // 429 means cooldown — fall through to next tier automatically
        // 401 means misconfigured — fall through
        // Network errors — fall through
        console.warn(`HybridOCR: ${tier.name} failed, falling through: ${msg}`);
        continue;
      }
    }

    // All tiers failed — return empty result rather than crashing
    this.lastFallbackReason = tried.length ? `${tried.join(' → ')} → all tiers failed` : 'no tiers available';
    this.lastEngine = null;
    return this.emptyResult(languages);
  }

  /** Engine that produced the last successful result (null if none yet). */
  getLastEngine(): 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract' | null {
    return this.lastEngine;
  }

  /** Short human-readable fallback chain for the last attempt, or null if none. */
  getLastFallbackReason(): string | null {
    return this.lastFallbackReason;
  }

  cancel(): void {
    for (const tier of this.providers) {
      tier.provider?.cancel();
    }
    this.tesseract?.cancel();
  }

  terminate(): void {
    for (const tier of this.providers) {
      tier.provider?.terminate();
    }
    this.tesseract?.terminate();
  }

  private emptyResult(languages: OCRLanguage[]): OCRPageResult {
    return {
      text: '',
      words: [],
      lines: [],
      paragraphs: [],
      languages,
      width: 0,
      height: 0,
      ocrVersion: 'hybrid-failed',
    };
  }

  getEngineBadge(engine: string): OcrEngineBadge {
    return {
      engine: (engine as 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract') ?? 'Tesseract',
      label: ENGINE_LABELS[engine] ?? engine,
    };
  }

  // Check if a given engine is available/configured
  isEngineAvailable(name: string): boolean {
    return this.providers.some((p) => p.name === name && p.enabled && p.provider);
  }
}

// Factory: create HybridOcrService from settings
export const createHybridOcrService = (config: HybridOcrConfig): HybridOcrService => {
  return new HybridOcrService(config);
};
