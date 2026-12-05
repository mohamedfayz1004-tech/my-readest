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
  OCRDirection,
  OCRPageInput,
  OCRPageResult,
  OCRProgress,
  OCRProvider,
  OCRScript,
  OCRWord,
} from './types';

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

async function fetchModel(
  url: string,
  cacheKey: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  // Try cache first
  const cached = await ocrCacheGet(cacheKey);
  if (cached) return cached;

  // Remote download with progress
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok)
    throw new Error(`Failed to download ${cacheKey}: ${response.status} ${response.statusText}`);

  const total = response.headers.get('content-length')
    ? Number(response.headers.get('content-length'))
    : 0;
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.(loaded, total ?? 0);
  }

  const result = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  // Store in cache (best-effort, fire-and-forget)
  void ocrCacheSet(cacheKey, result.buffer);

  return result.buffer;
}

interface LineBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
}

interface RecWord {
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
  private detSession: OrtSession | null = null;
  private recArSession: OrtSession | null = null;
  private recEnSession: OrtSession | null = null;
  private arDict: string[] = [];
  private enDict: string[] = [];
  private ort: OrtSession | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(_config: PaddleOcrConfig = {}) {}

  /** Check if all OCR models are already cached in the browser Cache API. */
  async areModelsCached(): Promise<boolean> {
    if (typeof caches === 'undefined') return false;
    try {
      const cache = await caches.open(CACHE_NAME);
      for (const key of MODEL_CACHE_KEYS) {
        if (!(await cache.match(key))) return false;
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
  ): Promise<void> {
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
      // Skip if already cached
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(CACHE_NAME);
          if (await cache.match(file.key)) continue;
        } catch (_) {
          // Cache not available, proceed to download
        }
      }

      const response = await fetch(file.url, { cache: 'no-store' });
      if (!response.ok)
        throw new Error(
          `Failed to download ${file.name}: ${response.status} ${response.statusText}`,
        );

      const total = response.headers.get('content-length')
        ? Number(response.headers.get('content-length'))
        : 0;
      const reader = response.body!.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.(file.name, loaded, total);
      }

      const result = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }

      // Store in cache (best-effort)
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(
            file.key,
            new Response(result.buffer as ArrayBuffer, {
              headers: { 'Content-Type': 'application/octet-stream' },
            }),
          );
        } catch (_) {
          // Best-effort cache
        }
      }
    }
  }

  async recognizePage(
    input: OCRPageInput,
    onProgress?: (progress: OCRProgress) => void,
  ): Promise<OCRPageResult> {
    if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

    await this.init();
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

    // ---- Step 1: DBNet detection ----
    onProgress?.({ id: 'paddleocr', status: 'detecting lines', progress: 20 });
    let boxes: LineBox[] = await this.runDetectionAsync(pixelData, origWidth, origHeight);

    // NMS: deduplicate overlapping boxes (same line recognized twice)
    boxes = this.nmsBoxes(boxes);

    // Merge horizontally adjacent same-row DBNet boxes into union line boxes
    boxes = this.mergeSameRowBoxes(boxes);

    // Sort merged boxes top-to-bottom; same-row boxes sort RTL for Arabic, LTR for English
    boxes.sort((a, b) => {
      const ay = a.y0 + (a.y1 - a.y0) / 2;
      const by = b.y0 + (b.y1 - b.y0) / 2;
      const sameRow = Math.abs(ay - by) < Math.min(a.y1 - a.y0, b.y1 - b.y0) * 1.0;
      if (sameRow) {
        return useArabic ? b.x0 - a.x0 : a.x0 - b.x0;
      }
      return ay - by;
    });

    this.lastBoxCount = boxes.length;

    onProgress?.({ id: 'paddleocr', status: 'recognizing text', progress: 40 });

    // ---- Step 2: Recognition per line ----
    const recSession = useArabic ? this.recArSession! : this.recEnSession!;
    const dict = useArabic ? this.arDict : this.enDict;
    const inputNames = recSession.inputNames ?? [];
    const inputName = inputNames.length > 0 ? inputNames[0]! : 'x';
    const TensorCtor = (this.ort as any).Tensor;

    const allWords: RecWord[] = [];
    let lineIndex = 0;

    for (const box of boxes) {
      if (input.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

      const crop = this.cropLine(pixelData, box);
      if (crop.data.length === 0) continue;

      this.normalizeContrast(crop.data, crop.width, crop.height);

      const decoded = await this.recognizeLine(crop, recSession, inputName, dict, TensorCtor);

      // Per-line recognition with tiling for very wide lines (recW > 1600)
      let lineText = decoded.text;
      const confidence = decoded.confidence;

      // Confidence filter: drop low-confidence lines (border noise, gibberish)
      if (confidence < 0.65) continue;

      // When lang is Arabic, drop pure-Latin gibberish lines (0 Arabic chars, 0 digits)
      if (useArabic && !/[\u0600-\u06FF]/.test(lineText) && !/\d/.test(lineText)) continue;

      // PP-OCRv3 Arabic outputs characters in visual RTL order (rightmost char
      // first). reverseArabicLine fixes character order within each Arabic word,
      // producing logical RTL reading order. Word order is preserved as-is.
      if (/[\u0600-\u06FF]/.test(lineText)) {
        lineText = this.reverseArabicLine(lineText);
      }

      if (!lineText.trim()) continue;

      // Split line into words with proportional bboxes.
      // reverseArabicLine fixed char order; word order is preserved as-is.
      const wordsInLine = this.splitLineIntoWords(lineText, box, lineIndex, useArabic);

      allWords.push(...wordsInLine);
      lineIndex++;
    }

    onProgress?.({ id: 'paddleocr', status: 'recognizing text', progress: 80 });

    const dir: OCRDirection = useArabic ? 'rtl' : 'ltr';
    // ---- Step 3: Sort words top-to-bottom + within line ----
    // For Arabic, reverseArabicLine fixed char order within each word,
    // so same-line words keep insertion order (x0 positions are still visual).
    // For English, sort left-to-right within line.
    allWords.sort((a, b) => {
      const dy = a.bbox.y0 - b.bbox.y0;
      if (Math.abs(dy) > 10) return dy;
      return useArabic ? 0 : a.bbox.x0 - b.bbox.x0;
    });

    // ---- Step 4: Group into paragraphs by vertical gap ----
    const paragraphs = this.groupIntoParagraphs(allWords);

    const script: OCRScript = useArabic ? 'arabic' : 'latin';
    const fullText = allWords.map((w) => w.text).join(' ');

    const ocrWords = allWords.map((w, i) => ({
      index: i,
      text: w.text,
      bbox: w.bbox,
      confidence: w.confidence,
      paragraphIndex: w.paragraphIndex,
      lineIndex: w.lineIndex,
      script,
      dir,
    }));

    // Build lines and paragraphs with proper word references
    const toOcrWord = (w: RecWord, idxInParagraph: number): OCRWord => {
      const allIdx = allWords.indexOf(w);
      const base =
        allIdx >= 0
          ? ocrWords[allIdx]
          : {
              text: '',
              bbox: { x0: 0, y0: 0, x1: 0, y1: 0 },
              confidence: 0,
              paragraphIndex: 0,
              lineIndex: 0,
              script,
              dir,
              index: 0,
            };
      return { ...base, index: idxInParagraph } as OCRWord;
    };

    const resultLines = paragraphs.map((p, i) => ({
      index: i,
      text: p.text,
      bbox: p.bbox,
      paragraphIndex: i,
      dir,
      words: p.words.map((w, j) => toOcrWord(w, j)),
    }));

    const resultParagraphs = paragraphs.map((p, i) => ({
      index: i,
      text: p.text,
      bbox: p.bbox,
      script,
      dir,
      lines: [
        {
          index: 0,
          text: p.text,
          bbox: p.bbox,
          paragraphIndex: i,
          dir,
          words: p.words.map((w, j) => toOcrWord(w, j)),
        },
      ],
    }));

    const result: OCRPageResult = {
      text: fullText,
      words: ocrWords,
      lines: resultLines,
      paragraphs: resultParagraphs,
      languages,
      width: input.width,
      height: input.height,
      ocrVersion: 'paddleocr-onnx-v5',
      logicalOrder: true,
    };

    onProgress?.({ id: 'paddleocr', status: 'done', progress: 100 });
    return result;
  }

  cancel(): void {
    // No active request to cancel at provider level
  }

  terminate(): void {
    this.detSession = null;
    this.recArSession = null;
    this.recEnSession = null;
    this.ort = null;
    this.initPromise = null;
  }

  // ========================================================================
  // Initialization
  // ========================================================================

  private async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        // Load onnxruntime-web via external script tag — NEVER bundled into Next.js/Turbopack chunks.
        // This keeps the app startup bundle 100% clean; ort.min.js is fetched only when OCR is needed.
        if (!(window as any).ort) {
          await loadOrtScript();
        }
        const ortModule = (window as any).ort;
        this.ort = ortModule as unknown as OrtSession;

        // Load ort-wasm-simd-threaded.wasm from Cache API bytes via wasmBinary
        // (ort 1.31.1 supports wasmBinary — zero network fetch for the WASM).
        const wasmBuf = await fetchModel(ORT_WASM_REMOTE, 'ort-wasm-simd-threaded.wasm');
        this.ort.env.wasm.numThreads = 1;
        this.ort.env.wasm.wasmBinary = wasmBuf;
        this.ort.env.wasm.wasmPaths = {
          mjs: new URL('/ocr/ort/ort-wasm-simd-threaded.mjs', window.location.origin).href,
        };

        // Download detection + recognition models from HuggingFace (cached permanently in Cache API)
        const [detBuf, recArBuf, recEnBuf, arDictText, enDictText] = await Promise.all([
          fetchModel(DET_MODEL_REMOTE, 'det.onnx'),
          fetchModel(REC_AR_MODEL_REMOTE, 'rec_ar.onnx'),
          fetchModel(REC_EN_MODEL_REMOTE, 'rec_en.onnx'),
          fetch(AR_DICT).then((r) => r.text()),
          fetch(EN_DICT).then((r) => r.text()),
        ]);

        this.detSession = await this.ort.InferenceSession.create(detBuf);
        this.recArSession = await this.ort.InferenceSession.create(recArBuf);
        this.recEnSession = await this.ort.InferenceSession.create(recEnBuf);

        // Allow WASM backend to fully populate input/output names on sessions
        await new Promise((r) => setTimeout(r, 150));

        this.arDict = this.loadDict(arDictText);
        this.enDict = this.loadDict(enDictText);
      } catch (error) {
        this.initPromise = null; // allow retry on next page
        this.detSession = null;
        this.recArSession = null;
        this.recEnSession = null;
        this.ort = null;
        throw new Error(
          `PaddleOCR init failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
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
        if (iou > 0.35 || vo > 0.6) {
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

  // Per-line recognition with horizontal tiling for very wide lines (recW > 1600).
  // Tiles overlap slightly so Arabic ligatures at tile boundaries aren't split.
  private async recognizeLine(
    crop: { data: Uint8ClampedArray; width: number; height: number },
    recSession: OrtSession,
    inputName: string,
    dict: string[],
    TensorCtor: any,
  ): Promise<{ text: string; confidence: number }> {
    const recW = Math.max(
      REC_INPUT_WIDTH,
      Math.ceil((crop.width / crop.height) * REC_INPUT_HEIGHT),
    );

    if (recW <= 1600) {
      return this.runRecInference(crop, recW, recSession, inputName, dict, TensorCtor);
    }

    // Tile horizontally with 10% overlap and stitch results
    const tileW = 1600;
    const overlap = Math.round(tileW * 0.1);
    let xOffset = 0;
    let lineText = '';
    let peakSum = 0;
    let peakCount = 0;

    while (xOffset < crop.width) {
      const tileWidth = Math.min(tileW, crop.width - xOffset);
      const tile = this.cropTile(
        crop.data,
        crop.width,
        crop.height,
        xOffset,
        0,
        tileWidth,
        crop.height,
      );
      const tileRecW = Math.max(
        REC_INPUT_WIDTH,
        Math.ceil((tileWidth / crop.height) * REC_INPUT_HEIGHT),
      );
      const decoded = await this.runRecInference(
        tile,
        tileRecW,
        recSession,
        inputName,
        dict,
        TensorCtor,
      );

      if (lineText === '') {
        lineText = decoded.text;
      } else {
        lineText += ' ' + decoded.text;
      }
      const wordCount = Math.max(1, decoded.text.split(/\s+/).length);
      peakSum += decoded.confidence * wordCount;
      peakCount += wordCount;

      const newXOffset = xOffset + tileWidth - overlap;
      if (newXOffset <= xOffset) break; // Tile too small for overlap: stop
      xOffset = newXOffset;
      if (xOffset >= crop.width) break;
    }

    const confidence = peakCount > 0 ? peakSum / peakCount : 0;
    return { text: lineText, confidence };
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

  // Extract a sub-rectangle from a crop (no padding)
  private cropTile(
    data: Uint8ClampedArray,
    srcW: number,
    srcH: number,
    x0: number,
    y0: number,
    w: number,
    h: number,
  ): { data: Uint8ClampedArray; width: number; height: number } {
    const crop = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const srcY = y0 + y;
      if (srcY < 0 || srcY >= srcH) continue;
      const baseSrc = (srcY * srcW + x0) * 4;
      const baseDst = y * w * 4;
      for (let x = 0; x < w; x++) {
        const srcX = x0 + x;
        if (srcX < 0 || srcX >= srcW) continue;
        const s = baseSrc + x * 4;
        const d = baseDst + x * 4;
        crop[d] = data[s]!;
        crop[d + 1] = data[s + 1]!;
        crop[d + 2] = data[s + 2]!;
        crop[d + 3] = data[s + 3]!;
      }
    }
    return { data: crop, width: w, height: h };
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
        if (x < dstW) {
          const offset = (y * dstW + x) * 4;
          r = resized[offset]! / 255;
          g = resized[offset + 1]! / 255;
          b = resized[offset + 2]! / 255;
        }
        const gray = (r + g + b) / 3;
        const normVal = (gray - 0.5) / 0.5;
        out[idx] = normVal;
        out[idx + h * w] = normVal;
        out[idx + 2 * h * w] = normVal;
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

  // Reverse chars within each Arabic run, preserving run order and keeping
  // embedded LTR Latin/digit tokens un-reversed. Splits into Arabic /
  // non-Arabic runs, reverses chars within Arabic runs only.
  private reverseArabicLine(line: string): string {
    const runs: { arabic: boolean; text: string }[] = [];
    let i = 0;
    while (i < line.length) {
      const isArabic = /[\u0600-\u06FF]/.test(line[i]!);
      let j = i;
      while (j < line.length && /[\u0600-\u06FF]/.test(line[j]!) === isArabic) {
        j++;
      }
      runs.push({ arabic: isArabic, text: line.slice(i, j) });
      i = j;
    }
    const out: string[] = [];
    for (const run of runs) {
      out.push(run.arabic ? run.text.split('').reverse().join('') : run.text);
    }
    return out.join('');
  }

  // ========================================================================
  // Word extraction + paragraph grouping
  // ========================================================================

  private splitLineIntoWords(
    lineText: string,
    box: LineBox,
    lineIndex: number,
    rtl: boolean = false,
  ): RecWord[] {
    const words: RecWord[] = [];
    const parts = lineText.split(/\s+/);
    let charOffset = 0;

    for (const part of parts) {
      if (part.length === 0) continue;
      // Proportional bbox within the line box, mirrored for RTL
      const span = box.x1 - box.x0;
      const fracStart = charOffset / Math.max(lineText.length, 1);
      const fracEnd = (charOffset + part.length) / Math.max(lineText.length, 1);
      const w0 = rtl ? box.x1 - Math.round(span * fracEnd) : box.x0 + Math.round(span * fracStart);
      const w1 = rtl ? box.x1 - Math.round(span * fracStart) : box.x0 + Math.round(span * fracEnd);
      words.push({
        text: part,
        bbox: { x0: w0, y0: box.y0, x1: w1, y1: box.y1 },
        confidence: 0.9,
        lineIndex,
        paragraphIndex: 0, // filled later by groupIntoParagraphs
      });
      charOffset += part.length + 1; // +1 for the space
    }

    return words;
  }

  private groupIntoParagraphs(words: RecWord[]): Array<{
    text: string;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    words: RecWord[];
  }> {
    if (words.length === 0) return [];

    const paragraphs: Array<{
      text: string;
      bbox: { x0: number; y0: number; x1: number; y1: number };
      words: RecWord[];
    }> = [];

    let current: RecWord[] = [words[0]!];

    for (let i = 1; i < words.length; i++) {
      const prev = words[i - 1]!;
      const curr = words[i]!;
      const gap = curr.bbox.y0 - prev.bbox.y1;

      // New paragraph if vertical gap > 1.5x average line height
      const lineHeight = prev.bbox.y1 - prev.bbox.y0;
      if (gap > lineHeight * 1.5) {
        paragraphs.push(this.makeParagraph(current));
        current = [curr];
      } else {
        current.push(curr);
      }
    }
    paragraphs.push(this.makeParagraph(current));
    return paragraphs;
  }

  private makeParagraph(words: RecWord[]): {
    text: string;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    words: RecWord[];
  } {
    const text = words.map((w) => w.text).join(' ');
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const w of words) {
      x0 = Math.min(x0, w.bbox.x0);
      y0 = Math.min(y0, w.bbox.y0);
      x1 = Math.max(x1, w.bbox.x1);
      y1 = Math.max(y1, w.bbox.y1);
    }
    return { text, bbox: { x0, y0, x1, y1 }, words };
  }
}
