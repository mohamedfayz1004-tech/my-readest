// Tier 1 — Google Gemini Vision OCR provider.
//
// Calls https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=<API_KEY>
// with the page PNG as inline_data. Falls through on 401/429/5xx/network errors,
// recording a 5-minute cooldown on 429 so batch pages don't stall retrying.

import type { OCRLanguage, OCRDirection, OCRPageInput, OCRPageResult, OCRProgress, OCRProvider, OCRScript } from './types';
import { buildOnlineOcrPrompt } from './onlineOcrPrompt';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 15_000;

interface CooldownRecord {
  until: number;
}

export interface GeminiOcrConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  includeTableDiagramNarration?: boolean;
}

export class GeminiOcrProvider implements OCRProvider {
  private config: GeminiOcrConfig;
  private cooldowns = new Map<string, CooldownRecord>();

  constructor(config: GeminiOcrConfig) {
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
    const model = this.config.model ?? GEMINI_MODEL;
    if (this.isInCooldown(model)) {
      throw new Error(`Gemini provider in cooldown until ${new Date(this.cooldowns.get(model)!.until).toISOString()}`);
    }

    const imageData = await this.canvasToDataUrl(input.image, input.width, input.height);
    const apiKey = this.config.apiKey.trim();
    if (!apiKey) throw new Error('Gemini API key not configured');
    const url = `${this.config.baseUrl ?? GEMINI_API_BASE}/models/${model}:generateContent?key=${apiKey}`;

    const prompt = buildOnlineOcrPrompt({
      languages: input.languages ?? ['eng'],
      includeTableDiagramNarration: this.config.includeTableDiagramNarration ?? true,
    });

    onProgress?.({ id: 'gemini', status: 'recognizing text', progress: 0 });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    input.signal?.addEventListener('abort', () => controller.abort(), { once: true });

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inlineData: { mimeType: 'image/png', data: imageData } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 8192,
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.status === 429 || response.status === 503) {
        this.recordCooldown(model);
        throw new Error(`Gemini ${response.status === 503 ? 'unavailable (503)' : 'rate limited (429)'}`);
      }
      if (response.status === 401) {
        this.clearCooldown(model);
        throw new Error('Gemini unauthorized (401) — check API key');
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
        throw new Error(`Gemini error (${response.status}): ${detail}`);
      }

      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';

      onProgress?.({ id: 'gemini', status: 'done', progress: 100 });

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
    if (!canvas) throw new Error('GeminiOcr: cannot create canvas');

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('GeminiOcr: cannot get 2d context');
    ctx.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png');
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('GeminiOcr: failed to encode image');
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
      ocrVersion: 'gemini-2.5-flash',
    };
  }
}
