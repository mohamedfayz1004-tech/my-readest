// Tier 2 — OpenRouter Vision OCR provider.
//
// Calls https://openrouter.ai/api/v1/chat/completions with the page PNG as a
// base64 data:image/png in an OpenAI-compatible image_url content block. Falls
// through on 401/429/5xx/network errors, recording a 5-minute cooldown on 429.

import type { OCRLanguage, OCRDirection, OCRPageInput, OCRPageResult, OCRProgress, OCRProvider, OCRScript } from './types';
import { buildOnlineOcrPrompt } from './onlineOcrPrompt';

const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 60_000;

interface CooldownRecord {
  until: number;
}

export interface OpenRouterOcrConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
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
      throw new Error(`OpenRouter provider in cooldown until ${new Date(this.cooldowns.get(model)!.until).toISOString()}`);
    }

    const imageData = await this.canvasToDataUrl(input.image, input.width, input.height);
    const apiKey = this.config.apiKey.trim();
    if (!apiKey) throw new Error('OpenRouter API key not configured');

    const url = `${this.config.baseUrl ?? OPENROUTER_API_BASE}/chat/completions`;

    const prompt = buildOnlineOcrPrompt({
      languages: input.languages ?? ['eng'],
      includeTableDiagramNarration: this.config.includeTableDiagramNarration ?? true,
    });

    onProgress?.({ id: 'openrouter', status: 'recognizing text', progress: 0 });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    input.signal?.addEventListener('abort', () => controller.abort(), { once: true });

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
          max_tokens: 8192,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.status === 429) {
        this.recordCooldown(model);
        throw new Error('OpenRouter rate limited (429)');
      }
      if (response.status === 401) {
        this.clearCooldown(model);
        throw new Error('OpenRouter unauthorized (401) — check API key');
      }
      if (!response.ok) {
        const body = await response.text();
        let detail = body;
        try {
          const json = JSON.parse(body);
          detail = JSON.stringify(json, null, 2);
        } catch {
          // not JSON, use raw body
        }
        throw new Error(`OpenRouter error (${response.status}): ${detail}`);
      }

      const data = await response.json();
      const text = data.choices?.[0]?.message?.content ?? '';

      onProgress?.({ id: 'openrouter', status: 'done', progress: 100 });

      return this.buildPageResult(text, input.languages ?? ['eng'], input.width, input.height);
    } catch (error) {
      clearTimeout(timeoutId);
      throw error;
    }
  }

  cancel(): void {
    // No active request to cancel at provider level; callers use AbortSignal
  }

  terminate(): void {
    this.cooldowns.clear();
  }

  private async canvasToDataUrl(image: CanvasImageSource, width: number, height: number): Promise<string> {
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

  private buildPageResult(text: string, languages: OCRLanguage[], width: number, height: number): OCRPageResult {
    const isArabic = languages.includes('ara');
    const script: OCRScript = isArabic ? 'arabic' : 'latin';
    const dir: OCRDirection = isArabic ? 'rtl' : 'ltr';

    const words = text
      .split(/\s+/)
      .filter((w) => w.length > 0)
      .map((w, i) => {
        // Distribute word bounding boxes across the page body (12%–88% height,
        // 8%–92% width) so isMarginaliaLine never deletes online OCR lines.
        const col = i % 10;
        const row = Math.floor(i / 10);
        const x0 = Math.round(0.08 * width + (col / 10) * 0.84 * width);
        const x1 = Math.round(x0 + 0.07 * width);
        const y0 = Math.round(0.12 * height + (row / 10) * 0.76 * height);
        const y1 = Math.round(y0 + 0.06 * height);
        return {
          index: i,
          text: w,
          bbox: { x0, y0, x1, y1 },
          confidence: 1.0,
          paragraphIndex: 0,
          lineIndex: 0,
          script,
          dir,
        };
      });
    const lines = [{ index: 0, text, bbox: { x0: 0, y0: 0, x1: width, y1: height }, paragraphIndex: 0, dir, words }];
    const paragraphs = [{ index: 0, text, bbox: { x0: 0, y0: 0, x1: width, y1: height }, script, dir, lines }];

    return {
      text,
      words,
      lines,
      paragraphs,
      languages,
      width,
      height,
      ocrVersion: `openrouter-${this.config.model ?? 'openrouter/auto'}`,
    };
  }
}
