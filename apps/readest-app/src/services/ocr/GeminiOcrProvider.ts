// Tier 1 — Google Gemini Vision OCR provider.
//
// Calls https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=<API_KEY>
// with the page PNG as inline_data. Falls through on 401/429/5xx/network errors,
// recording a 5-minute cooldown on 429 so batch pages don't stall retrying.

import type {
  OCRPageInput,
  OCRPageResult,
  OCRProgress,
  OCRProvider,
} from './types';
import { buildOnlineOcrPrompt } from './onlineOcrPrompt';
import { parseOnlineJsonBlocks, buildOnlinePageResult } from './onlineBlocks';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 60_000;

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
      throw new Error(
        `Gemini provider in cooldown until ${new Date(this.cooldowns.get(model)!.until).toISOString()}`,
      );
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: prompt }, { inlineData: { mimeType: 'image/png', data: imageData } }],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      input.signal?.removeEventListener('abort', onExternalAbort);

      if (response.status === 429 || response.status === 503) {
        this.recordCooldown(model);
        throw new Error(
          `Gemini ${response.status === 503 ? 'unavailable (503)' : 'rate limited (429)'}`,
        );
      }
      if (response.status === 401 || response.status === 403) {
        this.clearCooldown(model);
        throw new Error(
          `Gemini unauthorized/forbidden (${response.status}) — check API key`,
        );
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

      const blocks = parseOnlineJsonBlocks(text);
      return buildOnlinePageResult({
        blocks,
        languages: input.languages ?? ['eng'],
        width: input.width,
        height: input.height,
        forcePermille: true, // Gemini: forcePermille=true
        ocrVersion: `Gemini:${model}`,
      });
    } catch (error) {
      clearTimeout(timeoutId);
      input.signal?.removeEventListener('abort', onExternalAbort);
      if (input.signal?.aborted) {
        throw new DOMException('OCR cancelled', 'AbortError');
      }
      if (timedOut) {
        throw new Error('Gemini request timed out');
      }
      throw error;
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
}
