// Tier 2 — OpenRouter Vision OCR provider.
//
// Calls https://openrouter.ai/api/v1/chat/completions with the page PNG as a
// base64 data:image/png in an OpenAI-compatible image_url content block. Falls
// through on 401/429/5xx/network errors, recording a 5-minute cooldown on 429.
//
// Default max_tokens: 2048. On HTTP 402 with "can only afford N", retries ONCE
// with max_tokens = min(2048, max(512, N - 128)).

import type { OCRPageInput, OCRPageResult, OCRProgress, OCRProvider } from './types';
import { buildOnlineOcrPrompt } from './onlineOcrPrompt';
import { parseOnlineJsonBlocks, buildOnlinePageResult } from './onlineBlocks';

const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_TOKENS = 2048;
const MIN_RETRY_MAX_TOKENS = 512;

interface CooldownRecord {
  until: number;
}

export interface OpenRouterOcrConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  providerName?: 'OpenRouter' | 'Groq' | 'Mistral';
  includeTableDiagramNarration?: boolean;
}

export class OpenRouterOcrProvider implements OCRProvider {
  private config: OpenRouterOcrConfig;
  private cooldowns = new Map<string, CooldownRecord>();

  constructor(config: OpenRouterOcrConfig) {
    this.config = config;
  }

  private isInCooldown(model: string): boolean {
    const record = this.cooldowns.get(model);
    return !!record && Date.now() < record.until;
  }

  private recordCooldown(model: string): void {
    this.cooldowns.set(model, { until: Date.now() + COOLDOWN_MS });
  }

  private clearCooldown(model: string): void {
    this.cooldowns.delete(model);
  }

  async recognizePage(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
    const model = this.config.model ?? 'openrouter/auto';
    if (this.isInCooldown(model)) {
      throw new Error(
        `OpenRouter provider in cooldown until ${new Date(this.cooldowns.get(model)!.until).toISOString()}`,
      );
    }

    const imageData = await this.canvasToDataUrl(input.image, input.width, input.height);
    const apiKey = this.config.apiKey.trim();
    if (!apiKey) throw new Error('OpenRouter API key not configured');

    const url = resolveChatCompletionsUrl(this.config.baseUrl ?? OPENROUTER_API_BASE);

    const prompt = buildOnlineOcrPrompt({
      languages: input.languages ?? ['eng'],
      includeTableDiagramNarration: this.config.includeTableDiagramNarration ?? true,
    });

    onProgress?.({ id: 'openrouter', status: 'recognizing text', progress: 0 });

    let attempt = 0;
    let maxTokens = DEFAULT_MAX_TOKENS;

    while (true) {
      attempt++;
      const controller = new AbortController();
      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);
      const onExternalAbort = () => controller.abort();
      input.signal?.addEventListener('abort', onExternalAbort, { once: true });

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'HTTP-Referer': 'https://winner-reader.app',
            'X-Title': 'Winner Reader',
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: `data:image/png;base64,${imageData}` } },
                ],
              },
            ],
            temperature: 0,
            max_tokens: maxTokens,
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);
        input.signal?.removeEventListener('abort', onExternalAbort);

        if (response.status === 429) {
          this.recordCooldown(model);
          throw new Error('OpenRouter rate limited (429)');
        }
        if (response.status === 401 || response.status === 403) {
          this.clearCooldown(model);
          throw new Error(`OpenRouter unauthorized/forbidden (${response.status}) — check API key`);
        }
        if (response.status === 402) {
          const bodyText = await response.text();
          // Extract ALL "can only afford N" numbers from the response
          const affordMatches = bodyText.match(/can only afford\s+(\d+)/gi);
          let afford: number | null = null;
          if (affordMatches) {
            const nums = affordMatches.map((m) => parseInt(m.match(/\d+/)![0]!, 10));
            afford = Math.min(...nums);
          }
          this.clearCooldown(model);
          // Retry once if attempt 1 and afford >= 640
          if (attempt === 1 && afford !== null && afford >= 640 && !input.signal?.aborted) {
            maxTokens = Math.max(MIN_RETRY_MAX_TOKENS, Math.min(DEFAULT_MAX_TOKENS, afford - 128));
            continue;
          }
          // Unrecoverable 402
          const affordStr = afford !== null ? ` ~${afford} tokens` : '';
          throw new Error(`OpenRouter 402: insufficient credits (afford${affordStr})`);
        }
        if (!response.ok) {
          let shortMsg = response.statusText;
          try {
            const json = await response.json();
            const msg = json?.error?.message;
            if (msg) {
              shortMsg = String(msg).split('\n')[0]!.slice(0, 160);
            }
          } catch {
            // use statusText
          }
          throw new Error(`OpenRouter error (${response.status}): ${shortMsg}`);
        }

        const data = await response.json();
        const text = data.choices?.[0]?.message?.content ?? '';

        onProgress?.({ id: 'openrouter', status: 'done', progress: 100 });

        const blocks = parseOnlineJsonBlocks(text);
        return buildOnlinePageResult({
          blocks,
          languages: input.languages ?? ['eng'],
          width: input.width,
          height: input.height,
          forcePermille: false, // OpenRouter/Groq/Mistral: auto-detect coordinate space
          ocrVersion: `${this.config.providerName ?? 'OpenRouter'}:${model}`,
        });
      } catch (error) {
        clearTimeout(timeoutId);
        input.signal?.removeEventListener('abort', onExternalAbort);
        if (input.signal?.aborted) {
          throw new DOMException('OCR cancelled', 'AbortError');
        }
        if (timedOut) {
          throw new Error('OpenRouter request timed out');
        }
        throw error;
      }
    }
  }

  cancel(): void {
    // No active request to cancel at provider level; callers use AbortSignal
  }

  terminate(): void {
    this.cooldowns.clear();
  }

  private async canvasToDataUrl(
    image: CanvasImageSource,
    width: number,
    height: number,
  ): Promise<string> {
    const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (!canvas) throw new Error('OpenRouterOcr: cannot create canvas');

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('OpenRouterOcr: cannot get 2d context');
    ctx.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png');
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('OpenRouterOcr: failed to encode image');
    return dataUrl.slice(comma + 1);
  }
}

/** Resolve a base URL to a /chat/completions endpoint without double-appending.
 * Trims whitespace and trailing slashes. Returns as-is if already ends with
 * /chat/completions; appends /chat/completions for /v1, /api/v1, /openai/v1
 * bases; returns the OpenRouter default for empty input. */
export const resolveChatCompletionsUrl = (input: string): string => {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) return 'https://openrouter.ai/api/v1/chat/completions';
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
};
