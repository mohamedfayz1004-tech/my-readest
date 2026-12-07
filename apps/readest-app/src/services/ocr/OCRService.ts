// Single-page OCR orchestration (integration plan §1/§6/§8).
//
// Profiles the existing text layer first; OCR runs only when the layer is
// empty/corrupted/sparse/misordered. The source PDF is only read, never
// modified, and results live in the separate removable cache.

import { OCR_CACHE_SCHEMA_VERSION, type OCRCacheEntry } from './indexedDBCache';
import { collectTextItemsFromPage } from './textLayer';
import { canvasBoxToPdf, canvasBoxToDisplay, type ViewportLike } from './ocrGeometry';
import { profileTextLayer, TEXT_LAYER_THRESHOLDS } from './scannedPage';
import {
  inkRatioFromCanvas,
  preprocessForOcr,
  renderPageToCanvas,
  type PdfDocLike,
} from './pdfRender';
import type {
  OCRBBox,
  OCRLanguage,
  OCRPageOutcome,
  OCRPageResult,
  OCRProgress,
  OCRProvider,
  TextLayerItem,
} from './types';

export interface RecognizePageParams {
  doc: PdfDocLike;
  pageNumber: number;
  /** Existing pdf.js text items (may be empty for a scan). */
  textItems: TextLayerItem[];
  /** Scripts the book is expected to use. */
  expectedScripts: readonly ('arabic' | 'latin')[];
  provider: OCRProvider;
  /** Render scale S (canvas px per CSS px). */
  scale?: number;
  dpr?: number;
  rotation?: number;
  /** Display viewport; when set, returned boxes are mapped into CSS px. */
  displayViewport?: ViewportLike;
  /** Explicit language set; required for mixed-script pages. */
  languages?: OCRLanguage[];
  signal?: AbortSignal;
  onProgress?: (progress: OCRProgress) => void;
  cache?: {
    get<T>(bookHash: string, page: number): Promise<T | undefined>;
    set(bookHash: string, page: number, value: unknown): Promise<void>;
  };
  bookHash?: string;
  /** When true, skip the offline PaddleOCR tier entirely. */
  onlineOnly?: boolean;
}

export interface RecognizePDFPageParams extends Omit<RecognizePageParams, 'cache'> {
  cache?: {
    get(bookHash: string, page: number): Promise<OCRCacheEntry | undefined>;
    set(
      bookHash: string,
      page: number,
      entry: Omit<OCRCacheEntry, 'schemaVersion'> & { schemaVersion?: number },
    ): Promise<void>;
    delete?(bookHash: string, page: number): Promise<void>;
  };
}

const DEFAULT_SCALE = 1.5;
const DEFAULT_DPR = 1;

const languagesFor = (
  expectedScripts: readonly ('arabic' | 'latin')[],
  explicit?: OCRLanguage[],
): OCRLanguage[] => {
  if (explicit?.length) return explicit;
  if (expectedScripts.includes('arabic') && expectedScripts.includes('latin')) {
    // Region-level script split is a later phase; a mixed page with no explicit
    // plan falls back to both models (the plan's "split failed" case).
    return ['ara', 'eng'];
  }
  return expectedScripts.includes('arabic') ? ['ara'] : ['eng'];
};

const mapBox = (box: OCRBBox, viewport: ViewportLike, display?: ViewportLike): OCRBBox =>
  display ? canvasBoxToDisplay(viewport, display, box) : box;

const mapResult = (
  result: OCRPageResult,
  viewport: ViewportLike,
  display?: ViewportLike,
): OCRPageResult => {
  if (!display) return result;
  return {
    ...result,
    words: result.words.map((word) => ({ ...word, bbox: mapBox(word.bbox, viewport, display) })),
    lines: result.lines.map((line) => ({ ...line, bbox: mapBox(line.bbox, viewport, display) })),
    paragraphs: result.paragraphs.map((paragraph) => ({
      ...paragraph,
      bbox: mapBox(paragraph.bbox, viewport, display),
    })),
  };
};

export const recognizePage = async (params: RecognizePageParams): Promise<OCRPageOutcome> => {
  if (!params.doc) {
    throw new Error(
      'OCR: pdf document is undefined — recognizePage called without a PDFDocumentProxy',
    );
  }
  const scale = params.scale ?? DEFAULT_SCALE;
  const dpr = params.dpr ?? DEFAULT_DPR;
  const rotation = params.rotation ?? 0;
  const { canvas, viewport } = await renderPageToCanvas(params.doc, params.pageNumber, {
    scale,
    dpr,
    rotation,
  });
  const cssScale = scale * dpr;
  const pageArea = { width: viewport.width / cssScale, height: viewport.height / cssScale };
  const profile = profileTextLayer({
    items: params.textItems,
    pageArea,
    inkRatio: inkRatioFromCanvas(canvas),
    expectedScripts: params.expectedScripts,
  });

  if (profile.class === 'usable') {
    return { source: 'text-layer', profile };
  }

  // A genuinely empty page (blank, no visual content) needs no OCR. A scanned
  // page with an image but no text layer still runs OCR.
  if (profile.class === 'empty' && profile.inkRatio < TEXT_LAYER_THRESHOLDS.sparseInkRatio) {
    return { source: 'text-layer', profile };
  }

  if (params.cache && params.bookHash) {
    const cached = await params.cache.get<OCRPageResult>(params.bookHash, params.pageNumber);
    if (cached && cached.words.length > 0) {
      return { source: 'ocr', profile, result: cached };
    }
  }

  const languages = languagesFor(params.expectedScripts, params.languages);
  try {
    const result = await params.provider.recognizePage(
      {
        image: canvas,
        width: canvas.width,
        height: canvas.height,
        languages,
        signal: params.signal,
        bookHash: params.bookHash,
        pageNumber: params.pageNumber,
        onlineOnly: params.onlineOnly,
      },
      params.onProgress,
    );
    // A 0-word result is not cacheable and not usable — keep the text layer.
    if (!result || result.words.length === 0) {
      return {
        source: 'text-layer',
        profile,
        error: 'OCR returned no text',
      };
    }
    const mapped = mapResult(
      {
        ...result,
        ocrVersion: result.ocrVersion || params.provider.getLastEngine?.() || 'unknown',
      },
      viewport,
      params.displayViewport,
    );
    if (params.cache && params.bookHash) {
      await params.cache.set(params.bookHash, params.pageNumber, mapped);
    }
    return { source: 'ocr', profile, result: mapped };
  } catch (error) {
    // OCR never breaks normal use: keep the original text layer and report.
    return {
      source: 'text-layer',
      profile,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};
/** Longest rendered edge, in backing pixels, for the OCR canvas. */
export const OCR_MAX_EDGE = 2500;

export interface OCRPDFPageOutcome {
  outcome: OCRPageOutcome;
  /** PDF-user-space boxes, parallel to `outcome.result?.words`. */
  pdfBoxes: OCRBBox[];
  /** Effective render scale actually used (after the edge cap). */
  scale: number;
}

/**
 * PDF-space entry point used by the reader. Renders offscreen at a bounded
 * scale, profiles the existing text layer, and only then runs OCR. Boxes are
 * returned in PDF points so the display text layer can be rebuilt on every
 * zoom/resize without re-running recognition. The source PDF is never mutated.
 */
export const recognizePDFPage = async (
  params: RecognizePDFPageParams,
): Promise<OCRPDFPageOutcome> => {
  if (!params.doc) {
    throw new Error(
      'OCR: pdf document is undefined — recognizePDFPage called without a PDFDocumentProxy',
    );
  }
  const baseScale = params.scale ?? DEFAULT_SCALE;
  const dpr = params.dpr ?? DEFAULT_DPR;
  const rotation = params.rotation ?? 0;
  const page = await params.doc.getPage(params.pageNumber);
  const baseViewport = page.getViewport({ scale: baseScale * dpr, rotation });

  let textItems = params.textItems;
  if (!textItems.length) {
    try {
      const p = page as unknown as {
        getTextContent?: () => Promise<{
          items: Array<{ str: string; transform?: number[]; width?: number; height?: number }>;
        }>;
      };
      if (typeof p.getTextContent === 'function') {
        textItems = await collectTextItemsFromPage(p as never, baseViewport as never);
      }
    } catch {
      // scanned page or unavailable text API — keep []
    }
  }

  const longest = Math.max(baseViewport.width, baseViewport.height);
  const scale = longest > OCR_MAX_EDGE ? baseScale * (OCR_MAX_EDGE / longest) : baseScale;

  if (params.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');

  let canvas: HTMLCanvasElement | null = null;
  try {
    const rendered = await renderPageToCanvas(params.doc, params.pageNumber, {
      scale,
      dpr,
      rotation,
    });
    canvas = rendered.canvas;
    const { viewport } = rendered;
    const cssScale = scale * dpr;
    const pageArea = { width: viewport.width / cssScale, height: viewport.height / cssScale };
    const profile = profileTextLayer({
      items: textItems,
      pageArea,
      inkRatio: inkRatioFromCanvas(canvas),
      expectedScripts: params.expectedScripts,
    });

    if (profile.class === 'usable') {
      return { outcome: { source: 'text-layer', profile }, pdfBoxes: [], scale };
    }

    // A genuinely empty page (blank, no visual content) needs no OCR. A scanned
    // page with an image but no text layer still runs OCR.
    if (profile.class === 'empty' && profile.inkRatio < TEXT_LAYER_THRESHOLDS.sparseInkRatio) {
      return { outcome: { source: 'text-layer', profile }, pdfBoxes: [], scale };
    }

    if (params.cache && params.bookHash) {
      const cached = await params.cache.get(params.bookHash, params.pageNumber);
      if (
        cached &&
        cached.result.words.length > 0 &&
        cached.pdfBoxes.length === cached.result.words.length
      ) {
        return {
          outcome: { source: 'ocr', profile, result: cached.result },
          pdfBoxes: cached.pdfBoxes,
          scale,
        };
      }
    }

    const languages = languagesFor(params.expectedScripts, params.languages);
    // Preprocess the canvas for OCR: grayscale, contrast stretch, white margin.
    preprocessForOcr(canvas!);
    try {
      const result = await params.provider.recognizePage(
        {
          image: canvas,
          width: canvas.width,
          height: canvas.height,
          languages,
          signal: params.signal,
          bookHash: params.bookHash,
          pageNumber: params.pageNumber,
          onlineOnly: params.onlineOnly,
        },
        params.onProgress,
      );
      const pdfBoxes = result.words.map((word) => canvasBoxToPdf(viewport, word.bbox));
      // A 0-word result is not cacheable and not usable — keep the text layer.
      if (result.words.length === 0) {
        return {
          outcome: {
            source: 'text-layer',
            profile,
            error: 'OCR returned no text',
          },
          pdfBoxes: [],
          scale,
        };
      }
      if (params.signal?.aborted) throw new DOMException('OCR cancelled', 'AbortError');
      const mapped = mapResult(
        {
          ...result,
          ocrVersion: result.ocrVersion || params.provider.getLastEngine?.() || 'unknown',
        },
        viewport,
        params.displayViewport,
      );
      if (params.cache && params.bookHash && !params.signal?.aborted) {
        await params.cache.set(params.bookHash, params.pageNumber, {
          result: mapped,
          pdfBoxes,
          schemaVersion: OCR_CACHE_SCHEMA_VERSION,
        });
      }
      return { outcome: { source: 'ocr', profile, result: mapped }, pdfBoxes, scale };
    } catch (error) {
      if (
        params.signal?.aborted ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        throw error;
      }
      return {
        outcome: {
          source: 'text-layer',
          profile,
          error: error instanceof Error ? error.message : String(error),
        },
        pdfBoxes: [],
        scale,
      };
    }
  } finally {
    // Release the offscreen backing store even on success/abort/throw.
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
