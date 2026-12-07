// Tier 3 — Offline PaddleOCR ONNX provider.
//
// Uses onnxruntime-web with bundled DBNet detection + CRNN/SVTR recognition
// models for Arabic and English. Fully offline; no network required.
//
// Pipeline:
//   1. DBNet detection (det.onnx): probability map → connected components → line boxes
//   2. Per-line recognition (rec_ar.onnx / rec_en.onnx): crop → resize H=48 → CTC greedy decode
//   3. Word extraction with proportional bboxes per line
//   4. Arabic RTL line reversal for proper logical reading order

// @ts-ignore - onnxruntime-web types may not be installed; dynamic import handles runtime
import type {
  OCRBBox,
  OCRDirection,
  OCRLine,
  OCRPageInput,
  OCRPageResult,
  OCRParagraph,
  OCRProgress,
  OCRProgressStatus,
  OCRProvider,
  OCRScript,
  OCRWord,
} from './types';
import { detectLineScriptDir, sliceLineWords } from './onlineBlocks';

const AR_DICT = '/ocr/paddle/arabic_dict.txt';
const EN_DICT = '/ocr/paddle/en_dict.txt';

// Remote sources (HuggingFace + jsDelivr CDN) for on-demand download when
// models are not present locally (Android APK keeps libreadestlib.so small by
// not embedding 35+ MB of ONNX/WASM binaries).
// All URLs verified HTTP 200 with content-length > 4 MB.
const DET_MODEL_REMOTE =
  'https://huggingface.co/xberg-io/paddleocr-onnx-models/resolve/main/v2/det/mobile.onnx';
const REC_AR_MODEL_REMOTE =
  'https://huggingface.co/xberg-io/paddleocr-onnx-models/resolve/main/rec/arabic/model.onnx';
const REC_EN_MODEL_REMOTE =
  'https://huggingface.co/xberg-io/paddleocr-onnx-models/resolve/main/rec/english/model.onnx';
const ORT_WASM_REMOTE =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm';

const CACHE_NAME = 'winner-reader-ocr-models-v1';
const MODEL_CACHE_KEYS = ['det.onnx', 'rec_ar.onnx', 'rec_en.onnx', 'ort-wasm-simd-threaded.wasm'];

// Rec model requires height = 48 (verified: rec_ar.onnx and rec_en.onnx both accept [1,3,48,W])
const REC_INPUT_HEIGHT = 48;
// Max width for rec input (verified: rec_ar.onnx [1,3,48,320] → [1,40,163], rec_en.onnx [1,3,48,320] → [1,40,438])
const REC_INPUT_WIDTH = 320;
// DBNet max edge: longest side ≤ 960, dimensions rounded to multiple of 32
const DET_MAX_EDGE = 960;
const DET_THRESH = 0.3;
const DET_BOX_SCORE_THRESH = 0.5;
const DET_UNCLIP_RATIO = 1.5;
const DET_BOX_MIN_AREA = 100;

// Arabic letters (excludes Arabic-Indic digits ٠-٩ / ٠-٩ and Arabic punctuation ، ; ؟)
// used for the "has any Arabic letter" guard in reverseArabicLine.
const ARABIC_LETTERS_RE =
  /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3\u06D5\u06EE-\u06EF\u06FA-\u06FC\u06FF\u0750-\u077F\u08A0-\u08FF]/u;
// Arabic letters + harakat + tatweel, EXCLUDING Arabic-Indic digits (LTR) and Arabic punctuation.
const ARABIC_RUN =
  /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3\u06D5\u06EE-\u06EF\u06FA-\u06FC\u06FF\u0750-\u077F\u08A0-\u08FF\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/u;
// Edge/bracket punctuation that migrates to the logical side of an Arabic token.
const EDGE_PUNCT_RE = /^[.،؛:!?؟()[\]{}«»"']+/;
const TRAILING_PUNCT_RE = /[.،؛:!?؟()[\]{}«»"']+$/;
const BRACKET_MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '«': '»',
  '»': '«',
};

type OrtSession = any;

/** Load ort.min.js lazily via a <script> tag, resolving when (window as any).ort is available. */
function loadOrtScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('/ocr/ort/ort.min.js', window.location.origin).href;
    script.onload = () => resolve();
    script.onerror = (err) => reject(new Error(`Failed to load ort.min.js: ${err}`));
    document.head.appendChild(script);
  });
}

/** Cache API helpers for permanent offline model storage. */
async function ocrCacheOpen(): Promise<Cache> {
  return await caches.open(CACHE_NAME);
}

async function ocrCacheGet(key: string): Promise<ArrayBuffer | null> {
  try {
    const cache = await ocrCacheOpen();
    const cached = await cache.match(key);
    if (cached) return await cached.arrayBuffer();
  } catch (_) {
    // Cache API not available or key missing
  }
  return null;
}

async function ocrCacheSet(key: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const cache = await ocrCacheOpen();
    await cache.put(
      key,
      new Response(buffer, { headers: { 'Content-Type': 'application/octet-stream' } }),
    );
  } catch (_) {
    // Best-effort cache; models will just re-download next time.
  }
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  const ac = new AbortController();
  const abort = () => ac.abort();
  for (const s of signals) {
    if (s.aborted) {
      ac.abort();
      return ac.signal;
    }
    s.addEventListener('abort', abort, { once: true });
  }
  return ac.signal;
}

async function fetchDict(url: string, signal?: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const linkedSignal = signal ? anySignal([signal, controller.signal]) : controller.signal;
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { signal: linkedSignal });
    if (!response.ok)
      throw new Error(
        `Failed to download dictionary ${url}: ${response.status} ${response.statusText}`,
      );
    return await response.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchModel(
  url: string,
  cacheKey: string,
  opts?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onProgress?: (loaded: number, total: number) => void;
  },
): Promise<ArrayBuffer> {
  const signal = opts?.signal;
  const timeoutMs = opts?.timeoutMs ?? 45_000;
  const onProgress = opts?.onProgress;

  if (signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

  // Cache read with corruption check: undersized cached entries are deleted and re-downloaded.
  const cached = await ocrCacheGet(cacheKey);
  if (cached) {
    if (cached.byteLength > 1024) {
      onProgress?.(cached.byteLength, cached.byteLength);
      return cached;
    }
    try {
      const cache = await ocrCacheOpen();
      await cache.delete(cacheKey);
    } catch (_) {
      // ignore
    }
  }

  // Link external abort signal to an internal abort controller.
  const externalUnlink = () => externalAbortController.abort();
  const externalAbortController = new AbortController();
  signal?.addEventListener('abort', externalUnlink, { once: true });

  const controller = new AbortController();
  const fetchSignal = signal ? anySignal([signal, controller.signal]) : controller.signal;

  let inactivityTimer: ReturnType<typeof setTimeout> | null = setTimeout(
    () => controller.abort(),
    timeoutMs,
  );
  const resetInactivity = () => {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => controller.abort(), timeoutMs);
  };

  let response: Response;
  try {
    response = await fetch(url, { signal: fetchSignal, cache: 'no-store' });
  } catch (err) {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    signal?.removeEventListener('abort', externalUnlink);
    if (signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
    if (err instanceof DOMException && err.name === 'AbortError')
      throw new Error(`PaddleOCR: model download timed out (${cacheKey})`);
    throw err;
  }

  if (!response.ok) {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    signal?.removeEventListener('abort', externalUnlink);
    throw new Error(`Failed to download ${cacheKey}: ${response.status} ${response.statusText}`);
  }

  const total = response.headers.get('content-length')
    ? Number(response.headers.get('content-length'))
    : 0;

  let loaded = 0;
  let resultBuffer: ArrayBuffer;

  if (!response.body) {
    const ab = await response.arrayBuffer();
    if (inactivityTimer) clearTimeout(inactivityTimer);
    signal?.removeEventListener('abort', externalUnlink);
    loaded = ab.byteLength;
    resultBuffer = ab;
  } else {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        resetInactivity();
        onProgress?.(loaded, total ?? 0);
        if (signal?.aborted) {
          controller.abort();
          throw new DOMException('OCR cancelled', 'AbortError');
        }
      }
    } finally {
      if (inactivityTimer) clearTimeout(inactivityTimer);
    }

    const result = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    resultBuffer = result.buffer;
  }

  signal?.removeEventListener('abort', externalUnlink);

  if (signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

  // Only write to cache after a complete, non-aborted download with loaded > 1024.
  if (loaded > 1024) {
    await ocrCacheSet(cacheKey, resultBuffer);
  }

  return resultBuffer;
}

export interface LineBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
}

export interface RecWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  confidence: number;
  lineIndex: number;
  paragraphIndex: number;
}

export interface PaddleOcrConfig {
  maxEdge?: number;
}

export class PaddleOcrProvider implements OCRProvider {
  public lastBoxCount = 0;
  public lastDetectedBoxes = 0;
  public lastRecognizedLines = 0;
  public lastDroppedLowConf = 0;
  private detSession: OrtSession | null = null;
  private recArSession: OrtSession | null = null;
  private recEnSession: OrtSession | null = null;
  private arDict: string[] = [];
  private enDict: string[] = [];
  private ort: OrtSession | null = null;
  private initPromise: Promise<void> | null = null;
  private initAbortController: AbortController | null = null;

  /** Public diagnostic counters for the last recognition run. */
  public getDebugInfo() {
    return {
      detectedBoxes: this.lastDetectedBoxes,
      mergedBoxes: this.lastBoxCount,
      recognizedLines: this.lastRecognizedLines,
      droppedLowConf: this.lastDroppedLowConf,
      modelsCached: !!this.detSession && !!this.recArSession && !!this.recEnSession && !!this.ort,
    };
  }

  constructor(_config: PaddleOcrConfig = {}) {}

  /** Check if all OCR models are already cached in the browser Cache API. */
  async areModelsCached(): Promise<boolean> {
    if (typeof caches === 'undefined') return false;
    try {
      const cache = await caches.open(CACHE_NAME);
      for (const key of MODEL_CACHE_KEYS) {
        const cached = await cache.match(key);
        if (!cached) return false;
        const ab = await cached.arrayBuffer();
        if (ab.byteLength <= 1024) return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  /** Alias for areModelsCached(), used by the OCR settings UI. */
  async isOfflinePackReady(): Promise<boolean> {
    return this.areModelsCached();
  }

  /** Download all OCR models (ONNX + WASM) from remote sources and cache them permanently.
   *  Reports progress via `onProgress(file, loaded, total)` for each file. */
  async downloadOfflinePack(
    onProgress?: (file: string, loaded: number, total: number) => void,
  ): Promise<void> {
    return this.downloadModels(onProgress);
  }

  /** Download all OCR models (ONNX + WASM) from remote sources and cache them permanently.
   *  Reports progress via `onProgress(file, loaded, total)` for each file. */
  async downloadModels(
    onProgress?: (file: string, loaded: number, total: number) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void> {
    const signal = opts?.signal;
    const files = [
      { name: 'det.onnx', url: DET_MODEL_REMOTE, key: 'det.onnx' },
      { name: 'rec_ar.onnx', url: REC_AR_MODEL_REMOTE, key: 'rec_ar.onnx' },
      { name: 'rec_en.onnx', url: REC_EN_MODEL_REMOTE, key: 'rec_en.onnx' },
      {
        name: 'ort-wasm-simd-threaded.wasm',
        url: ORT_WASM_REMOTE,
        key: 'ort-wasm-simd-threaded.wasm',
      },
    ];

    for (const file of files) {
      if (signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

      // Skip if already cached and valid (> 1024 bytes)
      const cached = await ocrCacheGet(file.key);
      if (cached && cached.byteLength > 1024) {
        onProgress?.(file.name, cached.byteLength, cached.byteLength);
        continue;
      }
      if (cached) {
        try {
          const cache = await ocrCacheOpen();
          await cache.delete(file.key);
        } catch (_) {
          // ignore
        }
      }

      await fetchModel(file.url, file.key, {
        signal,
        onProgress: (loaded, total) => onProgress?.(file.name, loaded, total),
      });
    }
  }

  async recognizePage(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

    const initPromise = this.init(input.signal, onProgress);
    const signal = input.signal;
    if (signal) {
      await Promise.race([
        initPromise,
        new Promise<never>((_, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('OCR cancelled', 'AbortError')),
            { once: true },
          );
        }),
      ]);
    } else {
      await initPromise;
    }
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

    if (!this.detSession || !this.recArSession || !this.recEnSession || !this.ort) {
      throw new Error('PaddleOCR: ONNX sessions not initialized');
    }

    try {
      return await this.recognizePageInner(input, onProgress);
    } catch (error) {
      console.warn('PaddleOCR: recognizePage failed', (error as Error).stack);
      throw error;
    }
  }

  private async recognizePageInner(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    onProgress?.({ id: 'paddleocr', status: 'recognizing text', progress: 10 });

    const languages = input.languages ?? ['eng'];
    const useArabic = languages.includes('ara');

    const canvas = input.image as HTMLCanvasElement;
    const origWidth = input.width;
    const origHeight = input.height;

    // Get pixel data from canvas
    const pixelData = this.getCanvasPixelData(canvas);

    // Yield to UI before heavy detection
    await new Promise((r) => setTimeout(r, 0));
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

    // ---- Step 1: DBNet detection ----
    onProgress?.({ id: 'paddleocr', status: 'detecting lines', progress: 20 });
    let boxes: LineBox[] = await this.runDetectionAsync(pixelData, origWidth, origHeight);

    // NMS: deduplicate overlapping boxes (same line recognized twice)
    boxes = this.nmsBoxes(boxes);
    this.lastDetectedBoxes = boxes.length;

    // Merge horizontally adjacent same-row DBNet boxes into union line boxes
    boxes = this.mergeSameRowBoxes(boxes);
    this.lastBoxCount = boxes.length;

    onProgress?.({ id: 'paddleocr', status: 'recognizing text', progress: 40 });

    // ---- Step 2: Sort detection boxes into reading-order bands ----
    // Cluster boxes into horizontal bands by center-Y proximity (or >= 50% vertical
    // overlap), order bands top-to-bottom, then within a band RTL (Arabic) or LTR.
    const medianBoxHeight =
      boxes.length > 0
        ? boxes.map((b) => b.y1 - b.y0).sort((a, b) => a - b)[Math.floor(boxes.length / 2)]!
        : 16;
    const bandThreshold = Math.max(0.5 * medianBoxHeight, 4);

    const sortedByY = [...boxes].sort((a, b) => {
      const ay = a.y0 + (a.y1 - a.y0) / 2;
      const by = b.y0 + (b.y1 - b.y0) / 2;
      return ay - by;
    });

    const bands: LineBox[][] = [];
    let currentBand: LineBox[] = [];
    for (const box of sortedByY) {
      if (currentBand.length === 0) {
        currentBand = [box];
      } else {
        const prev = currentBand[currentBand.length - 1]!;
        const py = prev.y0 + (prev.y1 - prev.y0) / 2;
        const by = box.y0 + (box.y1 - box.y0) / 2;
        const dy = Math.abs(by - py);
        const vo = this.computeVerticalOverlap(prev, box);
        if (dy <= bandThreshold || vo >= 0.5) {
          currentBand.push(box);
        } else {
          bands.push(currentBand);
          currentBand = [box];
        }
      }
    }
    if (currentBand.length > 0) bands.push(currentBand);

    const orderedBoxes: LineBox[] = [];
    for (const band of bands) {
      band.sort((a, b) => (useArabic ? b.x0 - a.x0 : a.x0 - b.x0));
      orderedBoxes.push(...band);
    }

    // ---- Step 3: Recognition per line ----
    const recSession = useArabic ? this.recArSession! : this.recEnSession!;
    const dict = useArabic ? this.arDict : this.enDict;
    const inputNames = recSession.inputNames ?? [];
    const inputName = inputNames.length > 0 ? inputNames[0]! : 'x';
    const TensorCtor = (this.ort as any).Tensor;

    const allLines: OCRLine[] = [];
    const allWords: OCRWord[] = [];
    let wordIndex = 0;
    let lineIndex = 0;
    let processed = 0;

    for (const box of orderedBoxes) {
      if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

      processed++;
      // Yield to UI every 3 recognition crops
      if (processed % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
        if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
      }

      onProgress?.({
        id: 'paddleocr',
        status: 'recognizing text',
        progress: 40 + Math.round(40 * (processed / Math.max(1, orderedBoxes.length))),
      });

      const crop = this.cropLine(pixelData, box);
      if (crop.data.length === 0) continue;

      this.normalizeContrast(crop.data, crop.width, crop.height);

      const decoded = await this.recognizeLine(crop, recSession, inputName, dict, TensorCtor);

      let lineText = decoded.text;
      const confidence = decoded.confidence;

      // Confidence filter: drop low-confidence lines (border noise, gibberish)
      if (confidence < 0.65) {
        this.lastDroppedLowConf++;
        continue;
      }

      // When lang is Arabic, drop pure-Latin gibberish lines (0 Arabic chars, 0 digits)
      if (useArabic && !/[\u0600-\u06FF]/.test(lineText) && !/\d/.test(lineText)) {
        this.lastDroppedLowConf++;
        continue;
      }

      // PP-OCRv3 Arabic outputs characters in visual RTL order. reverseArabicLine
      // reverses token order and code points within Arabic runs, producing logical
      // RTL reading order. Pure Latin/digit lines are not reversed.
      if (useArabic && /[\u0600-\u06FF]/.test(lineText)) {
        lineText = this.reverseArabicLine(lineText);
      }

      if (!lineText.trim()) continue;

      // Per-line direction/script from decoded logical text (not blindly from useArabic).
      const { dir } = detectLineScriptDir(lineText, useArabic ? 'rtl' : 'ltr');

      // Split line into words with proportional bboxes (logical order preserved).
      const wordsInLine = this.splitLineIntoWords(
        lineText,
        box,
        lineIndex,
        dir === 'rtl',
        confidence,
      );

      // Convert to OCRWord with sequential GLOBAL index, shared object identity.
      const lineWords: OCRWord[] = wordsInLine.map((w) => ({
        index: wordIndex++,
        text: w.text,
        bbox: { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 },
        confidence: w.confidence,
        paragraphIndex: -1, // filled by paragraph grouping
        lineIndex,
        script: dir === 'rtl' ? 'arabic' : 'latin',
        dir,
      }));

      allWords.push(...lineWords);

      // Union bbox of the line's words.
      let lx0 = Infinity,
        ly0 = Infinity,
        lx1 = -Infinity,
        ly1 = -Infinity;
      for (const w of lineWords) {
        lx0 = Math.min(lx0, w.bbox.x0);
        ly0 = Math.min(ly0, w.bbox.y0);
        lx1 = Math.max(lx1, w.bbox.x1);
        ly1 = Math.max(ly1, w.bbox.y1);
      }

      const line: OCRLine = {
        index: lineIndex++,
        text: lineText,
        bbox: { x0: lx0, y0: ly0, x1: lx1, y1: ly1 },
        paragraphIndex: -1, // filled by paragraph grouping
        dir,
        words: lineWords,
      };
      allLines.push(line);
    }

    this.lastRecognizedLines = allLines.length;

    onProgress?.({ id: 'paddleocr', status: 'recognizing text', progress: 80 });

    // ---- Step 4: Group LINES into paragraphs (same rules as online builder) ----
    const medianLineHeight =
      allLines.length > 0
        ? allLines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b)[
            Math.floor(allLines.length / 2)
          ]!
        : 16;

    const overlapPct = (a: OCRBBox, b: OCRBBox): number => {
      const ox = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
      if (ox <= 0) return 0;
      const minWidth = Math.min(a.x1 - a.x0, b.x1 - b.x0);
      return minWidth > 0 ? ox / minWidth : 0;
    };

    const paragraphs: OCRParagraph[] = [];
    let curLines: OCRLine[] = [];
    let curBbox: OCRBBox | null = null;

    const finalizeParagraph = () => {
      if (curLines.length === 0) return;
      const pText = curLines.map((l) => l.text).join(' ');
      // Derive paragraph script/dir from its own lines (majority letters).
      let pArabic = 0;
      let pLatin = 0;
      for (const l of curLines) {
        pArabic += (l.text.match(/\p{Script=Arabic}/u) || []).length;
        pLatin += (l.text.match(/\p{Script=Latin}/u) || []).length;
      }
      let pScript: OCRScript;
      let pDir: OCRDirection;
      if (pArabic > pLatin) {
        pScript = 'arabic';
        pDir = 'rtl';
      } else if (pLatin > pArabic) {
        pScript = 'latin';
        pDir = 'ltr';
      } else if (pArabic + pLatin > 0) {
        pScript = 'mixed';
        pDir = pArabic >= pLatin ? 'rtl' : 'ltr';
      } else {
        pScript = 'other';
        pDir = useArabic ? 'rtl' : 'ltr';
      }
      paragraphs.push({
        index: paragraphs.length,
        text: pText,
        bbox: curBbox!,
        script: pScript,
        dir: pDir,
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
        const overlap = overlapPct(line.bbox, prev.bbox);
        const dirChanged = line.dir !== prev.dir;
        if (gap > 0.8 * medianLineHeight || overlap < 0.25 || dirChanged) {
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

    // Assign paragraphIndex to lines and words (shared object references).
    for (const p of paragraphs) {
      for (const l of p.lines) {
        l.paragraphIndex = p.index;
        for (const w of l.words) {
          w.paragraphIndex = p.index;
        }
      }
    }

    const fullText = allLines.map((l) => l.text).join('\n');

    const result: OCRPageResult = {
      text: fullText,
      words: allWords,
      lines: allLines,
      paragraphs,
      languages,
      width: input.width,
      height: input.height,
      ocrVersion: 'PaddleOCR:paddleocr-onnx-v5-rtl2',
      logicalOrder: true,
    };

    onProgress?.({ id: 'paddleocr', status: 'done', progress: 100 });
    return result;
  }

  cancel(): void {
    this.initAbortController?.abort();
    this.initPromise = null;
  }

  terminate(): void {
    this.initAbortController?.abort();
    this.initPromise = null;
    this.initAbortController = null;
    this.detSession = null;
    this.recArSession = null;
    this.recEnSession = null;
    this.ort = null;
  }

  // ========================================================================
  // Initialization
  // ========================================================================

  private async init(
    signal?: AbortSignal,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<void> {
    // Fast-fail offline when models are not cached.
    if (
      typeof navigator !== 'undefined' &&
      navigator.onLine === false &&
      !(await this.areModelsCached())
    ) {
      throw new Error(
        'Offline OCR models are not downloaded yet. Connect to the internet once (or download the offline pack in OCR settings).',
      );
    }

    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const initAbortController = new AbortController();
      this.initAbortController = initAbortController;

      const initTimeoutMs = 120_000;
      let initTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        initAbortController.abort();
        this.initPromise = null;
        this.initAbortController = null;
        this.detSession = null;
        this.recArSession = null;
        this.recEnSession = null;
        this.ort = null;
      }, initTimeoutMs);

      let progressWeight = 0;
      const reportProgress = (status: OCRProgressStatus, weight: number) => {
        progressWeight = Math.min(30, progressWeight + weight);
        onProgress?.({ id: 'paddleocr', status, progress: progressWeight });
      };

      try {
        const unlink = () => initAbortController.abort();
        signal?.addEventListener('abort', unlink, { once: true });

        // Load onnxruntime-web via external script tag — NEVER bundled into Next.js/Turbopack chunks.
        if (!(window as any).ort) {
          reportProgress('loading paddle models', 5);
          await loadOrtScript();
        }
        const ortModule = (window as any).ort;
        this.ort = ortModule as unknown as OrtSession;

        // Load ort-wasm-simd-threaded.wasm from Cache API bytes via wasmBinary
        reportProgress('loading paddle models', 8);
        const wasmBuf = await fetchModel(ORT_WASM_REMOTE, 'ort-wasm-simd-threaded.wasm', {
          signal: initAbortController.signal,
          timeoutMs: 45_000,
        });
        this.ort.env.wasm.numThreads = 1;
        this.ort.env.wasm.wasmBinary = wasmBuf;
        this.ort.env.wasm.wasmPaths = {
          mjs: new URL('/ocr/ort/ort-wasm-simd-threaded.mjs', window.location.origin).href,
        };

        // Download detection + recognition models + dictionaries (cached permanently in Cache API)
        reportProgress('loading language models', 8);
        const [detBuf, recArBuf, recEnBuf, arDictText, enDictText] = await Promise.all([
          fetchModel(DET_MODEL_REMOTE, 'det.onnx', {
            signal: initAbortController.signal,
            timeoutMs: 45_000,
          }),
          fetchModel(REC_AR_MODEL_REMOTE, 'rec_ar.onnx', {
            signal: initAbortController.signal,
            timeoutMs: 45_000,
          }),
          fetchModel(REC_EN_MODEL_REMOTE, 'rec_en.onnx', {
            signal: initAbortController.signal,
            timeoutMs: 45_000,
          }),
          fetchDict(AR_DICT, initAbortController.signal),
          fetchDict(EN_DICT, initAbortController.signal),
        ]);

        this.detSession = await this.ort.InferenceSession.create(detBuf);
        this.recArSession = await this.ort.InferenceSession.create(recArBuf);
        this.recEnSession = await this.ort.InferenceSession.create(recEnBuf);

        // Allow WASM backend to fully populate input/output names on sessions
        await new Promise((r) => setTimeout(r, 150));

        this.arDict = this.loadDict(arDictText);
        this.enDict = this.loadDict(enDictText);

        reportProgress('initializing recognition', 1);
      } catch (error) {
        if (initTimeout) clearTimeout(initTimeout);
        signal?.removeEventListener('abort', () => initAbortController.abort());
        this.initPromise = null;
        this.initAbortController = null;
        this.detSession = null;
        this.recArSession = null;
        this.recEnSession = null;
        this.ort = null;
        throw new Error(
          `PaddleOCR init failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (initTimeout) clearTimeout(initTimeout);
      this.initAbortController = null;
    })();
    return this.initPromise;
  }

  private loadDict(text: string): string[] {
    // Strip UTF-8 BOM and carriage returns ONLY; never trim individual lines
    // (a ' ' line would become '' and be dropped, shifting all subsequent indices).
    const cleaned = text.replace(/^\uFEFF/, '').replace(/\r/g, '');
    const lines = cleaned.split('\n');
    // Drop only a trailing empty string at EOF; preserve all other lines including ' '.
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    return lines;
  }

  // ========================================================================
  // Image utilities
  // ========================================================================

  private getCanvasPixelData(canvas: HTMLCanvasElement): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  } {
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { data: imgData.data, width: canvas.width, height: canvas.height };
  }

  // Fast canvas-based resize using native drawImage (high-quality smoothing),
  // with JS bilinear fallback when canvas is unavailable.
  private fastResizeCanvas(
    src: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number,
  ): Uint8ClampedArray | null {
    if (typeof document === 'undefined') return null;
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return null;
    const imgData = srcCtx.createImageData(srcW, srcH);
    imgData.data.set(src);
    srcCtx.putImageData(imgData, 0, 0);

    const dstCanvas = document.createElement('canvas');
    dstCanvas.width = dstW;
    dstCanvas.height = dstH;
    const dstCtx = dstCanvas.getContext('2d', { willReadFrequently: true });
    if (!dstCtx) return null;
    dstCtx.imageSmoothingEnabled = true;
    dstCtx.imageSmoothingQuality = 'high';
    dstCtx.drawImage(srcCanvas, 0, 0, srcW, srcH, 0, 0, dstW, dstH);

    try {
      const imgData = dstCtx.getImageData(0, 0, dstW, dstH);
      return imgData.data;
    } catch {
      return null;
    }
  }

  // Bilinear resize: src RGBA → dst RGBA (JS fallback when canvas unavailable)
  private resizeBilinear(
    src: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number,
  ): Uint8ClampedArray {
    const dst = new Uint8ClampedArray(dstW * dstH * 4);
    const sxScale = srcW / dstW;
    const syScale = srcH / dstH;
    for (let dy = 0; dy < dstH; dy++) {
      const sy = (dy + 0.5) * syScale - 0.5;
      const sy0 = Math.max(0, Math.floor(sy));
      const sy1 = Math.min(srcH - 1, sy0 + 1);
      const syLerp = sy - sy0;
      for (let dx = 0; dx < dstW; dx++) {
        const sx = (dx + 0.5) * sxScale - 0.5;
        const sx0 = Math.max(0, Math.floor(sx));
        const sx1 = Math.min(srcW - 1, sx0 + 1);
        const sxLerp = sx - sx0;
        const dstIdx = (dy * dstW + dx) * 4;
        for (let c = 0; c < 4; c++) {
          const topLeft = src[(sy0 * srcW + sx0) * 4 + c]!;
          const topRight = src[(sy0 * srcW + sx1) * 4 + c]!;
          const bottomLeft = src[(sy1 * srcW + sx0) * 4 + c]!;
          const bottomRight = src[(sy1 * srcW + sx1) * 4 + c]!;
          const top = topLeft * (1 - sxLerp) + topRight * sxLerp;
          const bottom = bottomLeft * (1 - sxLerp) + bottomRight * syLerp;
          dst[dstIdx + c] = top * (1 - syLerp) + bottom * syLerp;
        }
      }
    }
    return dst;
  }

  // Resize RGBA: native drawImage (high-quality) when canvas exists, else JS bilinear
  private resize(
    src: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number,
  ): Uint8ClampedArray {
    const canvasResult = this.fastResizeCanvas(src, srcW, srcH, dstW, dstH);
    if (canvasResult) return canvasResult;
    return this.resizeBilinear(src, srcW, srcH, dstW, dstH);
  }

  // Soft paper-background whitening + crisp ink contrast:
  //   - bright paper pixels (> 195 or top ~25% luminance) → pure white 255
  //   - darker ink pixels stretched smoothly toward 0 black
  //   - anti-aliased transitions preserved (NOT jagged 1-bit noise)
  private normalizeContrast(data: Uint8ClampedArray, w: number, h: number): void {
    let minL = 255,
      maxL = 0;
    const lum: number[] = new Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const l = (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
      lum[i] = l;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }

    // Paper threshold: > 195 or top ~25% of luminance range
    const paperThreshold = Math.max(195, minL + (maxL - minL) * 0.75);
    const inkRange = Math.max(1, paperThreshold - minL);

    for (let i = 0; i < w * h; i++) {
      const l = lum[i]!;
      let val: number;
      if (l > paperThreshold) {
        val = 255; // pure white paper
      } else {
        // Stretch ink toward black smoothly
        val = Math.round(((l - minL) / inkRange) * 255);
      }
      data[i * 4] = val;
      data[i * 4 + 1] = val;
      data[i * 4 + 2] = val;
    }
  }

  // ========================================================================
  // DBNet detection (det.onnx)
  // ========================================================================

  private async runDetectionAsync(
    pixelData: { data: Uint8ClampedArray; width: number; height: number },
    origWidth: number,
    origHeight: number,
  ): Promise<LineBox[]> {
    const { data, width: srcW, height: srcH } = pixelData;

    // Compute resize: longest side ≤ DET_MAX_EDGE, dims multiple of 32
    const scale = Math.min(DET_MAX_EDGE / Math.max(srcW, srcH), 1.0);
    let resizedW = Math.round(srcW * scale);
    let resizedH = Math.round(srcH * scale);
    resizedW = Math.round(resizedW / 32) * 32;
    resizedH = Math.round(resizedH / 32) * 32;
    if (resizedW < 32) resizedW = 32;
    if (resizedH < 32) resizedH = 32;

    // Resize image
    const resized = this.resize(data, srcW, srcH, resizedW, resizedH);

    // Normalize: (pixel/255 - mean) / std, NCHW float32 (ImageNet stats)
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const tensor = new Float32Array(1 * 3 * resizedH * resizedW);
    let idx = 0;
    for (let y = 0; y < resizedH; y++) {
      for (let x = 0; x < resizedW; x++) {
        const offset = (y * resizedW + x) * 4;
        const r = resized[offset]! / 255;
        const g = resized[offset + 1]! / 255;
        const b = resized[offset + 2]! / 255;
        tensor[idx] = (r - mean[0]!) / std[0]!;
        tensor[idx + resizedH * resizedW] = (g - mean[1]!) / std[1]!;
        tensor[idx + 2 * resizedH * resizedW] = (b - mean[2]!) / std[2]!;
        idx++;
      }
    }

    // Run det session
    const detInputNames = this.detSession!.inputNames ?? [];
    const inputName = detInputNames.length > 0 ? detInputNames[0]! : 'x';
    const TensorCtor = (this.ort as any).Tensor;
    const detTensor = new TensorCtor('float32', tensor, [1, 3, resizedH, resizedW]);
    const results = await this.detSession!.run({ [inputName]: detTensor });
    const detOutputNames = this.detSession!.outputNames ?? [];
    const outputName = detOutputNames.length > 0 ? detOutputNames[0]! : 'fetch_name_0';
    const probMapRaw = results[outputName] as any;
    const probMap = probMapRaw.data ?? probMapRaw;
    // Output shape: [1, 1, resizedH, resizedW]

    // Threshold probability map
    const binary = new Uint8Array(resizedH * resizedW);
    for (let i = 0; i < resizedH * resizedW; i++) {
      binary[i] = probMap[i]! > DET_THRESH ? 1 : 0;
    }

    // Connected components via BFS (4-connectivity)
    const visited = new Uint8Array(resizedH * resizedW);
    const boxes: LineBox[] = [];
    const dirs = [-1, 0, 1, 0, -1];

    for (let y = 0; y < resizedH; y++) {
      for (let x = 0; x < resizedW; x++) {
        const pos = y * resizedW + x;
        if (binary[pos] === 1 && visited[pos] === 0) {
          const stack: number[] = [pos];
          visited[pos] = 1;
          let minY = y,
            maxY = y,
            minX = x,
            maxX = x;
          let sumProb = 0;
          let count = 0;

          while (stack.length) {
            const cpos = stack.pop()!;
            const cy = (cpos / resizedW) | 0;
            const cx = cpos % resizedW;
            sumProb += probMap[cpos]!;
            count++;
            minY = Math.min(minY, cy);
            maxY = Math.max(maxY, cy);
            minX = Math.min(minX, cx);
            maxX = Math.max(maxX, cx);

            for (let d = 0; d < 4; d++) {
              const ny = cy + dirs[d]!;
              const nx = cx + dirs[d + 1]!;
              const npos = ny * resizedW + nx;
              if (
                ny >= 0 &&
                ny < resizedH &&
                nx >= 0 &&
                nx < resizedW &&
                binary[npos] === 1 &&
                visited[npos] === 0
              ) {
                visited[npos] = 1;
                stack.push(npos);
              }
            }
          }

          // Filter tiny noise
          const boxW = maxX - minX + 1;
          const boxH = maxY - minY + 1;
          if (boxW * boxH < DET_BOX_MIN_AREA) continue;

          const score = count > 0 ? sumProb / count : 0;
          if (score < DET_BOX_SCORE_THRESH) continue;
          const dist = Math.min(
            Math.max(2, (boxW * boxH * DET_UNCLIP_RATIO) / (2 * (boxW + boxH))),
            boxH * 0.6,
          );
          const expMinY = Math.max(0, Math.floor(minY - dist));
          const expMaxY = Math.min(resizedH - 1, Math.ceil(maxY + dist));
          const expMinX = Math.max(0, Math.floor(minX - dist));
          const expMaxX = Math.min(resizedW - 1, Math.ceil(maxX + dist));
          const sx = srcW / resizedW;
          const sy = srcH / resizedH;
          boxes.push({
            x0: Math.round(expMinX * sx),
            y0: Math.round(expMinY * sy),
            x1: Math.min(origWidth, Math.round((expMaxX + 1) * sx)),
            y1: Math.min(origHeight, Math.round((expMaxY + 1) * sy)),
            score,
          });
        }
      }
    }

    return boxes;
  }

  // IoU of two axis-aligned boxes
  private computeIoU(a: LineBox, b: LineBox): number {
    const ix0 = Math.max(a.x0, b.x0);
    const iy0 = Math.max(a.y0, b.y0);
    const ix1 = Math.min(a.x1, b.x1);
    const iy1 = Math.min(a.y1, b.y1);
    const iw = Math.max(0, ix1 - ix0);
    const ih = Math.max(0, iy1 - iy0);
    const inter = iw * ih;
    const areaA = Math.max(0, a.x1 - a.x0) * Math.max(0, a.y1 - a.y0);
    const areaB = Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
    const union = areaA + areaB - inter;
    return union > 0 ? inter / union : 0;
  }

  // Vertical overlap ratio of the smaller box
  private computeVerticalOverlap(a: LineBox, b: LineBox): number {
    const oy0 = Math.max(a.y0, b.y0);
    const oy1 = Math.min(a.y1, b.y1);
    const oh = Math.max(0, oy1 - oy0);
    const ha = Math.max(0, a.y1 - a.y0);
    const hb = Math.max(0, b.y1 - b.y0);
    const minH = Math.min(ha, hb);
    return minH > 0 ? oh / minH : 0;
  }

  // NMS: drop boxes that overlap heavily with a higher-score box
  private nmsBoxes(boxes: LineBox[]): LineBox[] {
    const sorted = [...boxes].sort((a, b) => b.score - a.score);
    const kept: LineBox[] = [];
    for (const box of sorted) {
      let dup = false;
      for (const k of kept) {
        const iou = this.computeIoU(box, k);
        const vo = this.computeVerticalOverlap(box, k);
        const iw = Math.max(0, Math.min(box.x1, k.x1) - Math.max(box.x0, k.x0));
        const ho = iw / Math.max(1, Math.min(box.x1 - box.x0, k.x1 - k.x0));
        // Side-by-side columns on the same row have vo > 0.6 but iou = 0 and ho = 0;
        // only drop when horizontal overlap is substantial too.
        if (iou > 0.35 || (vo > 0.6 && ho > 0.5)) {
          dup = true;
          break;
        }
      }
      if (!dup) kept.push(box);
    }
    return kept;
  }

  // Merge horizontally adjacent same-row DBNet boxes into union line boxes.
  // Pre-sorts by y then x so same-row boxes are adjacent. Merges when gap < max(H) * 1.5.
  private mergeSameRowBoxes(boxes: LineBox[]): LineBox[] {
    const sorted = [...boxes].sort((a, b) => {
      const ay = a.y0 + (a.y1 - a.y0) / 2;
      const by = b.y0 + (b.y1 - b.y0) / 2;
      const sameRow = Math.abs(ay - by) < Math.min(a.y1 - a.y0, b.y1 - b.y0) * 1.0;
      if (sameRow) return a.x0 - b.x0;
      return ay - by;
    });

    const merged: LineBox[] = [];
    let i = 0;
    while (i < sorted.length) {
      let current = sorted[i]!;
      i++;
      while (i < sorted.length) {
        const next = sorted[i]!;
        const cy = current.y0 + (current.y1 - current.y0) / 2;
        const ny = next.y0 + (next.y1 - next.y0) / 2;
        const sameRow =
          Math.abs(cy - ny) < Math.min(current.y1 - current.y0, next.y1 - next.y0) * 1.0;
        if (!sameRow) break;
        const gap = next.x0 - current.x1;
        if (gap >= 0 && gap < Math.max(current.y1 - current.y0, next.y1 - next.y0) * 3.0) {
          current = {
            x0: Math.min(current.x0, next.x0),
            y0: Math.min(current.y0, next.y0),
            x1: Math.max(current.x1, next.x1),
            y1: Math.max(current.y1, next.y1),
            score: Math.max(current.score, next.score),
          };
          i++;
        } else {
          break;
        }
      }
      merged.push(current);
    }
    return merged;
  }

  // Single rec inference on a crop (resized to H=48, dynamic W). recW is clamped
  // to [REC_INPUT_WIDTH, 2560]; preprocessRec resizes internally when clamped.
  private async recognizeLine(
    crop: { data: Uint8ClampedArray; width: number; height: number },
    recSession: OrtSession,
    inputName: string,
    dict: string[],
    TensorCtor: any,
  ): Promise<{ text: string; confidence: number }> {
    const recW = Math.min(
      2560,
      Math.max(REC_INPUT_WIDTH, Math.ceil((crop.width / crop.height) * REC_INPUT_HEIGHT)),
    );
    return this.runRecInference(crop, recW, recSession, inputName, dict, TensorCtor);
  }

  // Single rec inference on a preprocessed crop
  private async runRecInference(
    crop: { data: Uint8ClampedArray; width: number; height: number },
    recW: number,
    recSession: OrtSession,
    inputName: string,
    dict: string[],
    TensorCtor: any,
  ): Promise<{ text: string; confidence: number }> {
    const recInput = this.preprocessRec(crop.data, crop.width, crop.height, recW);
    const recTensor = new TensorCtor('float32', recInput, [1, 3, REC_INPUT_HEIGHT, recW]);
    let recOutput: any;
    try {
      recOutput = await recSession.run({ [inputName]: recTensor });
    } catch (runError) {
      console.warn('PaddleOCR: rec session.run failed', (runError as Error).stack);
      return { text: '', confidence: 0 };
    }
    const outputKey = Object.keys(recOutput)[0]!;
    const outputTensor = recOutput[outputKey];
    if (!outputTensor) return { text: '', confidence: 0 };
    const output = (outputTensor as any).data ?? outputTensor;
    if (!output) return { text: '', confidence: 0 };
    const dims = (outputTensor as any).dims as number[] | undefined;
    if (!dims || dims.length < 3) return { text: '', confidence: 0 };
    const T = dims[1]!;
    const C = dims[2]!;
    return this.ctcDecode(output as Float32Array, T, C, dict);
  }

  // ========================================================================
  // Recognition preprocessing
  // ========================================================================

  private cropLine(
    pixelData: { data: Uint8ClampedArray; width: number; height: number },
    box: LineBox,
  ): { data: Uint8ClampedArray; width: number; height: number } {
    const { data, width: srcW, height: srcH } = pixelData;
    const x0 = Math.max(0, Math.min(box.x0, srcW - 1));
    const y0 = Math.max(0, Math.min(box.y0, srcH - 1));
    const x1 = Math.max(x0 + 1, Math.min(box.x1, srcW));
    const y1 = Math.max(y0 + 1, Math.min(box.y1, srcH));

    const cropW = x1 - x0;
    const cropH = y1 - y0;
    const pad = 4; // white border padding to protect Arabic dots at crop edges
    const paddedW = cropW + pad * 2;
    const paddedH = cropH + pad * 2;
    const crop = new Uint8ClampedArray(paddedW * paddedH * 4);

    // Fill with white (255, 255, 255, 255)
    for (let i = 0; i < paddedW * paddedH * 4; i += 4) {
      crop[i] = 255;
      crop[i + 1] = 255;
      crop[i + 2] = 255;
      crop[i + 3] = 255;
    }

    for (let y = 0; y < cropH; y++) {
      const srcY = y0 + y;
      if (srcY < 0 || srcY >= srcH) continue;
      const dstY = y + pad;
      for (let x = 0; x < cropW; x++) {
        const srcX = x0 + x;
        if (srcX < 0 || srcX >= srcW) continue;
        const srcOffset = (srcY * srcW + srcX) * 4;
        const dstOffset = (dstY * paddedW + (x + pad)) * 4;
        crop[dstOffset] = data[srcOffset]!;
        crop[dstOffset + 1] = data[srcOffset + 1]!;
        crop[dstOffset + 2] = data[srcOffset + 2]!;
        crop[dstOffset + 3] = data[srcOffset + 3]!;
      }
    }

    return { data: crop, width: paddedW, height: paddedH };
  }

  private preprocessRec(
    data: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstW: number,
  ): Float32Array {
    const w = dstW;
    const h = REC_INPUT_HEIGHT;
    const out = new Float32Array(1 * 3 * h * w);

    // Resize to height = 48, preserve aspect ratio (dstW already computed dynamically)
    const scale = h / srcH;
    const resizedDstW = Math.min(w, Math.max(1, Math.round(srcW * scale)));
    const resized = this.resize(data, srcW, srcH, resizedDstW, h);

    // Convert to grayscale, normalize (px/255 - 0.5) / 0.5, replicate to 3 channels
    let idx = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0,
          g = 0,
          b = 0;
        if (x < resizedDstW) {
          const offset = (y * resizedDstW + x) * 4;
          r = resized[offset]! / 255;
          g = resized[offset + 1]! / 255;
          b = resized[offset + 2]! / 255;
        } else {
          // White padding beyond the resized width: normVal = (1 - 0.5) / 0.5 = 1
          r = 1;
          g = 1;
          b = 1;
        }
        const gray = (r + g + b) / 3;
        const normVal = (gray - 0.5) / 0.5;
        // Guard against any NaN/Infinity leaking into the tensor.
        const safeNorm = Number.isFinite(normVal) ? normVal : 1;
        out[idx] = safeNorm;
        out[idx + h * w] = safeNorm;
        out[idx + 2 * h * w] = safeNorm;
        idx++;
      }
    }
    return out;
  }

  // ========================================================================
  // CTC greedy decode
  // ========================================================================

  private ctcDecode(
    output: Float32Array,
    T: number,
    C: number,
    dict: string[],
  ): { text: string; confidence: number } {
    const blank = 0;
    let result = '';
    let prevIdx = -1;
    const len = output.length;
    let peakSum = 0;
    let peakCount = 0;

    for (let t = 0; t < T; t++) {
      const rowStart = t * C;
      if (rowStart >= len) break;
      // Find argmax for this timestep
      let maxIdx = 0;
      let maxVal = -Infinity;
      for (let c = 0; c < C; c++) {
        const idx = rowStart + c;
        if (idx >= len) break;
        const val = output[idx]!;
        if (val > maxVal) {
          maxVal = val;
          maxIdx = c;
        }
      }

      // CTC rules: skip blank, skip consecutive duplicates
      if (maxIdx === blank) {
        prevIdx = -1;
        continue;
      }
      if (maxIdx === prevIdx) continue;

      // Map index to character:
      //   0 = blank, 1..dict.length → dict[index-1], dict.length+1 → space
      //   indices > dict.length + 1 = skip
      if (maxIdx >= 1 && maxIdx <= dict.length) {
        result += dict[maxIdx - 1];
      } else if (maxIdx === dict.length + 1) {
        result += ' ';
      }
      let conf = maxVal;
      if (maxVal > 1 || maxVal < 0) {
        let sum = 0;
        for (let c = 0; c < C; c++) sum += Math.exp((output[rowStart + c] ?? 0) - maxVal);
        conf = 1 / sum;
      }
      peakSum += conf;
      peakCount++;
      prevIdx = maxIdx;
    }

    const confidence = peakCount > 0 ? peakSum / peakCount : 0;
    return { text: result, confidence };
  }

  // Reverse token order and reverse code points within Arabic runs only,
  // producing logical RTL reading order from PP-OCR Arabic visual output.
  // Pure Latin/digit lines (no Arabic letters) are returned unchanged.
  private reverseArabicLine(line: string): string {
    const trimmed = line.trim();
    if (trimmed.length === 0) return '';
    if (!ARABIC_LETTERS_RE.test(trimmed)) return trimmed;

    const tokens = trimmed.split(/\s+/);
    tokens.reverse();
    return tokens.map((t) => this.transformToken(t)).join(' ');
  }

  // Segment a token into Arabic-run vs non-Arabic runs, reverse code points
  // only inside Arabic runs, then migrate edge punctuation to the logical side
  // (mirroring brackets) for tokens that contain at least one Arabic letter.
  private transformToken(token: string): string {
    const runs: { arabic: boolean; text: string }[] = [];
    let i = 0;
    while (i < token.length) {
      const isArabic = ARABIC_RUN.test(token[i]!);
      let j = i;
      while (j < token.length && ARABIC_RUN.test(token[j]!) === isArabic) {
        j++;
      }
      runs.push({ arabic: isArabic, text: token.slice(i, j) });
      i = j;
    }
    const hasArabic = runs.some((r) => r.arabic);
    let result = runs
      .map((r) => (r.arabic ? Array.from(r.text).reverse().join('') : r.text))
      .join('');
    if (hasArabic) {
      const leading = EDGE_PUNCT_RE.exec(result)?.[0] ?? '';
      const trailing = TRAILING_PUNCT_RE.exec(result)?.[0] ?? '';
      if (leading || trailing) {
        const coreStart = leading.length;
        const coreEnd = Math.max(coreStart, result.length - trailing.length);
        const core = result.slice(coreStart, coreEnd);
        const mirror = (s: string) =>
          s
            .split('')
            .map((c) => BRACKET_MIRROR[c] ?? c)
            .join('');
        result = mirror(trailing) + core + mirror(leading);
      }
    }
    return result;
  }

  // ========================================================================
  // Word extraction + paragraph grouping
  // ========================================================================

  private splitLineIntoWords(
    lineText: string,
    box: LineBox,
    lineIndex: number,
    rtl: boolean = false,
    confidence: number = 0.9,
  ): RecWord[] {
    const sliced = sliceLineWords(
      lineText,
      { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 },
      rtl ? 'rtl' : 'ltr',
    );
    return sliced.map((s) => ({
      text: s.text,
      bbox: { x0: s.bbox.x0, y0: s.bbox.y0, x1: s.bbox.x1, y1: s.bbox.y1 },
      confidence,
      lineIndex,
      paragraphIndex: 0, // filled later by paragraph grouping
    }));
  }
}
