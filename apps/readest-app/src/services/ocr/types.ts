// Shared types for the optional, offline OCR pipeline.
//
// OCR is PDF-only, disabled by default, and never mutates the source PDF. The
// provider returns words in logical reading order with bounding boxes in the
// rendered canvas' backing-pixel space; `ocrGeometry` maps those boxes into PDF
// points and then into the display viewport used by the existing Overlayer.

export type OCRLanguage = 'ara' | 'eng';

export type OCRScript = 'arabic' | 'latin' | 'other' | 'mixed';

export type OCRDirection = 'rtl' | 'ltr';

/** Axis-aligned box in canvas backing pixels (origin top-left). */
export interface OCRBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OCRWord {
  /** Index in logical reading order; also the index of the injected span. */
  index: number;
  text: string;
  bbox: OCRBBox;
  confidence: number;
  paragraphIndex: number;
  lineIndex: number;
  script: OCRScript;
  dir: OCRDirection;
}

export interface OCRLine {
  index: number;
  text: string;
  bbox: OCRBBox;
  paragraphIndex: number;
  dir: OCRDirection;
  words: OCRWord[];
}

export interface OCRParagraph {
  index: number;
  text: string;
  bbox: OCRBBox;
  script: OCRScript;
  dir: OCRDirection;
  lines: OCRLine[];
}

export interface OCRPageResult {
  /** Full page text in logical reading order (words joined by single spaces). */
  text: string;
  words: OCRWord[];
  lines: OCRLine[];
  paragraphs: OCRParagraph[];
  /** Languages actually requested for this page (never a blind `ara+eng`). */
  languages: OCRLanguage[];
  /** Canvas backing size the boxes are expressed in. */
  width: number;
  height: number;
  ocrVersion: string;
  /** Provider guarantees words are already in logical reading order; skip geometric re-sorting. */
  logicalOrder?: boolean;
}

export type OCRProgressStatus =
  | 'loading paddle models'
  | 'initializing recognition'
  | 'loading language models'
  | 'initializing api'
  | 'recognizing text'
  | 'done';

export interface OCRProgress {
  id: string;
  status: OCRProgressStatus | string;
  progress: number;
}

export interface OCRPageInput {
  /** Canvas (or OffscreenCanvas/ImageBitmap) holding the rendered page. */
  image: CanvasImageSource;
  width: number;
  height: number;
  /** Per-paragraph language plan; omitted means auto-detect from the page. */
  languages?: OCRLanguage[];
  signal?: AbortSignal;
  /** Book hash for IndexedDB cache lookup (checked first by HybridOcrService). */
  bookHash?: string;
  /** Page number for IndexedDB cache lookup. */
  pageNumber?: number;
  /** When true, skip the offline PaddleOCR tier entirely. */
  onlineOnly?: boolean;
}

export interface OCRProvider {
  recognizePage(input: OCRPageInput, onProgress?: (p: OCRProgress) => void): Promise<OCRPageResult>;
  cancel(): void;
  terminate(): void;
  getLastEngine?: () => string | null;
}

export type TextLayerClass =
  | 'empty'
  | 'corrupted'
  | 'sparse'
  | 'misordered'
  | 'broken-arabic'
  | 'usable';

/** One pdf.js text item reduced to what the usability profile needs. */
export interface TextLayerItem {
  str: string;
  /** Top-left in viewport CSS pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextLayerProfile {
  itemCount: number;
  charCount: number;
  wordCount: number;
  letters: number;
  arabicLetters: number;
  alnumRatio: number;
  replacementRatio: number;
  controlRatio: number;
  scriptFrac: number;
  bboxCoverage: number;
  orderScore: number;
  /** Fraction of non-white pixels in the 64px thumbnail render. */
  inkRatio: number;
  /** Fraction of Arabic presentation-form code points (broken PDF layer). */
  presentationFormsRatio: number;
  /** Mean token length for Arabic-script tokens (missing-space detector). */
  arabicAvgTokenLength: number;
  /** Fraction of Arabic item pairs laid out left-to-right (visual order). */
  arabicLtrRunRatio: number;
  /** Arabic letters / total letters (excludes digits/punctuation; English titles
   *  do not prevent Arabic body from dominating). */
  arabicFrac: number;
  class: TextLayerClass;
}

/** A planned OCR run: one model applied to one span of a paragraph. */
export interface LangRun {
  lang: OCRLanguage;
  text: string;
  /** Canvas-space box of the run, when known; used to crop before OCR. */
  bbox?: OCRBBox;
}

export interface ParagraphLangPlan {
  paragraphIndex: number;
  arabicFrac: number;
  /** `single` when one model covers the paragraph; `split` when split by script. */
  mode: 'single' | 'split';
  runs: LangRun[];
}

export type OCRPageSource = 'text-layer' | 'ocr';

export interface OCRPageOutcome {
  source: OCRPageSource;
  profile: TextLayerProfile;
  result?: OCRPageResult;
  /** Set when OCR was attempted but failed; the text layer is still usable. */
  error?: string;
}
