// Multi-Provider Automatic Hybrid OCR Failover Pipeline
//
// Tier order:
//   1. IndexedDB Cache — instant hit if page already cached
//   2. Primary online provider (user-configured)
//   3. Remaining configured online providers in order: Gemini → OpenRouter → Groq → Mistral
//   4. PaddleOCR ONNX (offline) — final fallback when all online tiers fail
//
// Every successful result is permanently cached in IndexedDB with engine
// quality metadata. Higher-accuracy online results are never overwritten
// by offline scans.

import { OCRCache } from './indexedDBCache';
import { GeminiOcrProvider } from './GeminiOcrProvider';
import { OpenRouterOcrProvider, resolveChatCompletionsUrl } from './OpenRouterOcrProvider';
import { PaddleOcrProvider } from './PaddleOcrProvider';
import { OcrEngineName, resolveOcrEngine } from './ocrEngine';
import type { OCRPageInput, OCRPageResult, OCRProgress, OCRProvider } from './types';

export type OcrMode = 'auto' | 'offline-paddle';
export type OnlineProviderName = 'gemini' | 'openrouter' | 'groq' | 'mistral';

export interface HybridOcrConfig {
  mode: OcrMode;
  geminiApiKey?: string;
  geminiModel?: string;
  openRouterApiKey?: string;
  openRouterBaseUrl?: string;
  openRouterModel?: string;
  groqApiKey?: string;
  groqModel?: string;
  mistralApiKey?: string;
  mistralModel?: string;
  primaryOnlineProvider?: OnlineProviderName;
  includeTableDiagramNarration?: boolean;
  cache: OCRCache;
}

export interface OcrEngineBadge {
  engine: OcrEngineName;
  label: string;
}

const ENGINE_LABELS: Record<OcrEngineName, string> = {
  Cached: 'Cached',
  Gemini: 'Gemini',
  OpenRouter: 'OpenRouter',
  Groq: 'Groq',
  Mistral: 'Mistral',
  PaddleOCR: 'PaddleOCR',
};

const ONLINE_PROVIDER_ORDER: OnlineProviderName[] = ['gemini', 'openrouter', 'groq', 'mistral'];

export class HybridOcrService implements OCRProvider {
  private config: HybridOcrConfig;
  private providers: Array<{ name: string; provider: OCRProvider | null; enabled: boolean }> = [];
  private lastEngine: OcrEngineName | null = null;
  private lastFallbackReason: string | null = null;

  constructor(config: HybridOcrConfig) {
    this.config = config;
    this.buildProviders();
  }

  private buildProviders(): void {
    this.providers = [];

    const isAuto = this.config.mode === 'auto';

    // Build ordered list of online providers: primary first, then remaining in fixed order
    const primary = this.config.primaryOnlineProvider;
    const orderedOnline: OnlineProviderName[] = [];

    if (primary) orderedOnline.push(primary);
    for (const p of ONLINE_PROVIDER_ORDER) {
      if (p !== primary) orderedOnline.push(p);
    }

    // Add each configured online provider
    for (const pName of orderedOnline) {
      if (!isAuto) break;
      switch (pName) {
        case 'gemini':
          if (this.config.geminiApiKey) {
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
          break;
        case 'openrouter':
          if (this.config.openRouterApiKey) {
            this.providers.push({
              name: 'OpenRouter',
              provider: new OpenRouterOcrProvider({
                apiKey: this.config.openRouterApiKey,
                baseUrl: resolveChatCompletionsUrl(this.config.openRouterBaseUrl ?? ''),
                model: this.config.openRouterModel,
                providerName: 'OpenRouter',
                includeTableDiagramNarration: this.config.includeTableDiagramNarration,
              }),
              enabled: true,
            });
          }
          break;
        case 'groq':
          if (this.config.groqApiKey) {
            this.providers.push({
              name: 'Groq',
              provider: new OpenRouterOcrProvider({
                apiKey: this.config.groqApiKey,
                baseUrl: resolveChatCompletionsUrl(
                  'https://api.groq.com/openai/v1/chat/completions',
                ),
                model: this.config.groqModel,
                providerName: 'Groq',
                includeTableDiagramNarration: this.config.includeTableDiagramNarration,
              }),
              enabled: true,
            });
          }
          break;
        case 'mistral':
          if (this.config.mistralApiKey) {
            this.providers.push({
              name: 'Mistral',
              provider: new OpenRouterOcrProvider({
                apiKey: this.config.mistralApiKey,
                baseUrl: resolveChatCompletionsUrl('https://api.mistral.ai/v1/chat/completions'),
                model: this.config.mistralModel,
                providerName: 'Mistral',
                includeTableDiagramNarration: this.config.includeTableDiagramNarration,
              }),
              enabled: true,
            });
          }
          break;
      }
    }

    // PaddleOCR ONNX (offline) — always available as final fallback
    this.providers.push({
      name: 'PaddleOCR',
      provider: new PaddleOcrProvider(),
      enabled: this.config.mode === 'auto' || this.config.mode === 'offline-paddle',
    });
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

    // Tier 1: IndexedDB Cache — instant hit if page already cached
    if (this.config.cache && input.bookHash !== undefined && input.pageNumber !== undefined) {
      if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
      const cached = await this.config.cache.get(input.bookHash, input.pageNumber);
      if (cached) {
        // Preserve original ocrVersion from the cached result; do not tag with 'Cached:'
        this.lastEngine = resolveOcrEngine(cached.result, null) ?? null;
        this.lastFallbackReason = null;
        return cached.result;
      }
    }

    // Determine which providers to try based on mode and online status
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const ordered = [...this.providers].filter((p) => p.enabled && p.provider);

    let tried: string[] = [];
    for (const tier of ordered) {
      if (!tier.provider) continue;

      const emitTierProgress = (p: OCRProgress) => {
        const raw = Number(p.progress) || 0;
        const normalized = Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw));
        onProgress?.({ ...p, id: p.id || tier.name, progress: normalized });
      };

      // Skip online providers when offline — record in tried
      if (
        (tier.name === 'Gemini' ||
          tier.name === 'OpenRouter' ||
          tier.name === 'Groq' ||
          tier.name === 'Mistral') &&
        !isOnline
      ) {
        tried.push(`${tier.name} (offline)`);
        continue;
      }

      if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

      try {
        emitTierProgress({ id: tier.name, status: 'recognizing text', progress: 0 });
        const result = await tier.provider.recognizePage(input, emitTierProgress);

        if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

        // A 0-word result is a tier failure — let the next tier run.
        if (!result || result.words.length === 0) {
          throw new Error('no text recognized');
        }

        this.lastEngine = tier.name as OcrEngineName;
        this.lastFallbackReason = tried.length ? `${tried.join(' → ')} → ${tier.name}` : null;
        const prefix = `${tier.name}:`;
        const ocrVersion =
          result.ocrVersion && new RegExp(`^${prefix}`, 'i').test(result.ocrVersion)
            ? result.ocrVersion
            : `${prefix}${result.ocrVersion || 'unknown'}`;
        const final = { ...result, ocrVersion };
        return final;
      } catch (error) {
        if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        const msg = error instanceof Error ? error.message : String(error);
        tried.push(`${tier.name} (${msg})`);
        console.warn(`HybridOCR: ${tier.name} failed, falling through: ${msg}`);
        continue;
      }
    }

    // All tiers failed — throw rather than returning a cacheable empty result.
    this.lastFallbackReason = tried.length
      ? `${tried.join(' → ')} → all tiers failed`
      : 'no tiers available';
    this.lastEngine = null;
    throw new Error(`OCR failed: ${tried.length ? tried.join(' → ') : 'no tiers available'}`);
  }

  /** Engine that produced the last successful result (null if none yet). */
  getLastEngine(): OcrEngineName | null {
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
  }

  terminate(): void {
    for (const tier of this.providers) {
      tier.provider?.terminate();
    }
  }

  getEngineBadge(engine: OcrEngineName): OcrEngineBadge {
    return {
      engine,
      label: ENGINE_LABELS[engine],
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
