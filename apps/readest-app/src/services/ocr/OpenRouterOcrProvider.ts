// Tier 2 — OpenRouter Vision OCR provider.
//
// Calls https://openrouter.ai/api/v1/chat/completions with the page PNG as a
// base64 data:image/png in an OpenAI-compatible image_url content block. Falls
// through on 401/429/5xx/network errors, recording a 5-minute cooldown on 429.

import type {
  OCRBBox,
  OCRLanguage,
  OCRDirection,
  OCRPageInput,
  OCRPageResult,
  OCRParagraph,
  OCRProgress,
  OCRProvider,
  OCRScript,
  OCRWord,
  OCRLine,
} from './types';
import { buildOnlineOcrPrompt } from './onlineOcrPrompt';
import { normalizeOnlineBoxes } from './onlineBoxes';

const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 60_000;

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

      const blocks = this.parseJsonBlocks(text);
      return this.buildPageResultFromBlocks(
        blocks,
        input.languages ?? ['eng'],
        input.width,
        input.height,
      );
    } catch (error) {
      clearTimeout(timeoutId);
      throw error;
    }
  }

  // Strip markdown code fences, then parse { blocks: [{ text, box: [ymin,xmin,ymax,xmax] } ] }
  private parseJsonBlocks(text: string): { text: string; box: [number, number, number, number] }[] {
    let cleaned = text.trim();
    const fenceMatch = cleaned.match(/^```(?:json)?\n([\s\S]*?)\n```$/);
    if (fenceMatch) cleaned = fenceMatch[1]!.trim();

    let json: any;
    try {
      json = JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          json = JSON.parse(cleaned.slice(start, end + 1));
        } catch {
          return [];
        }
      } else {
        return [];
      }
    }

    const blocks = Array.isArray(json.blocks) ? json.blocks : [];
    return blocks
      .map((b: any) => {
        const t = String(b.text ?? '').trim();
        const box = Array.isArray(b.box) && b.box.length === 4 ? b.box : [0, 0, 1000, 1000];
        return { text: t, box: box as [number, number, number, number] };
      })
      .filter((b: { text: string }) => b.text.length > 0);
  }

  // Convert normalized [ymin,xmin,ymax,xmax] (0-1000) blocks to pixel-accurate lines/paragraphs
  private buildPageResultFromBlocks(
    blocks: { text: string; box: [number, number, number, number] }[],
    languages: OCRLanguage[],
    width: number,
    height: number,
  ): OCRPageResult {
    const isArabic = languages.includes('ara');
    const script: OCRScript = isArabic ? 'arabic' : 'latin';
    const dir: OCRDirection = isArabic ? 'rtl' : 'ltr';

    const pxBoxes = normalizeOnlineBoxes(
      blocks.map((b) => b.box),
      width,
      height,
      false, // OpenRouter: auto-detect coordinate space
    );

    const allWords: OCRWord[] = [];
    const allLines: OCRLine[] = [];
    let wordIndex = 0;
    let lineIndex = 0;

    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi]!;
      const bbox = pxBoxes[bi]!;
      const parts = block.text.split(/\s+/).filter((w) => w.length > 0);
      if (parts.length === 0) continue;

      const span = bbox.x1 - bbox.x0;
      const words: OCRWord[] = parts.map((w, i) => {
        const fracStart = i / Math.max(parts.length, 1);
        const fracEnd = (i + 1) / Math.max(parts.length, 1);
        const w0 =
          dir === 'rtl'
            ? bbox.x1 - Math.round(span * fracEnd)
            : bbox.x0 + Math.round(span * fracStart);
        const w1 =
          dir === 'rtl'
            ? bbox.x1 - Math.round(span * fracStart)
            : bbox.x0 + Math.round(span * fracEnd);
        return {
          index: wordIndex++,
          text: w,
          bbox: { x0: w0, y0: bbox.y0, x1: w1, y1: bbox.y1 },
          confidence: 1.0,
          paragraphIndex: 0,
          lineIndex,
          script,
          dir,
        };
      });

      allLines.push({
        index: lineIndex++,
        text: parts.join(' '),
        bbox,
        paragraphIndex: 0,
        dir,
        words,
      });
      allWords.push(...words);
    }

    // Group lines into paragraphs by vertical proximity
    const paragraphs: OCRParagraph[] = [];
    let curLines: OCRLine[] = [];
    let curBbox: OCRBBox | null = null;

    const finalizeParagraph = () => {
      if (curLines.length === 0) return;
      paragraphs.push({
        index: paragraphs.length,
        text: curLines.map((l) => l.text).join(' '),
        bbox: curBbox!,
        script,
        dir,
        lines: curLines,
      });
      curLines = [];
      curBbox = null;
    };

    for (let i = 0; i < allLines.length; i++) {
      const line = allLines[i]!;
      line.paragraphIndex = paragraphs.length;

      if (curLines.length === 0) {
        curLines = [line];
        curBbox = { ...line.bbox };
      } else {
        const prev = curLines[curLines.length - 1]!;
        const gap = line.bbox.y0 - prev.bbox.y1;
        const lineHeight = Math.max(1, prev.bbox.y1 - prev.bbox.y0);
        if (gap > lineHeight * 0.5) {
          finalizeParagraph();
          curLines = [line];
          curBbox = { ...line.bbox };
        } else {
          curLines.push(line);
          curBbox = {
            x0: Math.min(curBbox!.x0, line.bbox.x0),
            y0: Math.min(curBbox!.y0, line.bbox.y0),
            x1: Math.max(curBbox!.x1, line.bbox.x1),
            y1: Math.max(curBbox!.y1, line.bbox.y1),
          };
        }
      }
    }
    finalizeParagraph();

    // Assign paragraphIndex to words
    for (const p of paragraphs) {
      for (const l of p.lines) {
        for (const w of l.words) {
          w.paragraphIndex = p.index;
        }
      }
    }

    const fullText = allLines.map((l) => l.text).join('\n');

    return {
      text: fullText,
      words: allWords,
      lines: allLines,
      paragraphs,
      languages,
      width,
      height,
      ocrVersion: `openrouter-${this.config.model ?? 'openrouter/auto'}`,
      logicalOrder: true,
    };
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
