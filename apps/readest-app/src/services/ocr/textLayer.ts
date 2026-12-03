// Injects OCR word spans into the existing pdf.js `.textLayer` (integration
// plan §4, Approach A). The layer keeps selection, Overlayer and TTS working
// because the spans live in the same container pdf.js already manages.
//
// Geometry mirrors pdfjsLib.TextLayer: absolute CSS-px boxes, a font-size equal
// to the box height, `transform: scaleX(sx)` with `transform-origin: 0 0`, and
// NO fixed CSS width (a width would shift `dir="rtl"` Arabic spans). A trailing
// space text node is required by `joinPDFLines`.

import type { OCRBBox, OCRPageOutcome, OCRWord, TextLayerItem } from './types';
import type { PageArea } from './scannedPage';
import { pdfBoxToDisplay, type ViewportLike } from './ocrGeometry';

const MIN_SCALE_X = 0.25;
const MAX_SCALE_X = 4;

export const dominantLang = (words: readonly OCRWord[]): 'ar' | 'en' => {
  let arabic = 0;
  let latin = 0;
  for (const word of words) {
    if (word.script === 'arabic') arabic++;
    else if (word.script === 'latin') latin++;
  }
  return arabic > latin ? 'ar' : 'en';
};

/** Existing pdf.js text items, reduced to what the usability profile needs. */
export const collectTextItems = (doc: Document): TextLayerItem[] => {
  const layer = doc.querySelector('.textLayer');
  if (!layer) return [];
  const layerRect = layer.getBoundingClientRect();
  const items: TextLayerItem[] = [];
  layer.querySelectorAll('span').forEach((span) => {
    const rect = span.getBoundingClientRect();
    items.push({
      str: span.textContent ?? '',
      x: rect.left - layerRect.left,
      y: rect.top - layerRect.top,
      width: rect.width,
      height: rect.height,
    });
  });
  return items;
};

/** Text items from pdf.js's `page.getTextContent()`, avoiding DOM race
 * conditions where `.textLayer` spans haven't rendered yet. Transform items
 * ([xScale, 0, 0, yScale, x, y]) into viewport CSS-px TextLayerItems. */
export const collectTextItemsFromPage = async (
  page: { getTextContent: () => Promise<{ items: Array<{ str: string; transform: number[] }> }> },
  pageArea: PageArea,
): Promise<TextLayerItem[]> => {
  const { items } = await page.getTextContent();
  return items.map((item) => {
    const [xScale, , yScale, , tx, ty] = item.transform ?? [1, 0, 0, 1, 0, 0];
    const width = pageArea.width;
    const height = pageArea.height;
    return {
      str: item.str ?? '',
      x: (tx ?? 0) * width,
      y: (ty ?? 0) * height,
      width: Math.abs(xScale ?? 1) * width,
      height: Math.abs(yScale ?? 1) * height,
    };
  });
};

const measureTextWidth = (text: string, fontSize: number): number => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return 0;
  context.font = `${fontSize}px sans-serif`;
  const width = context.measureText(text).width;
  canvas.width = 0;
  canvas.height = 0;
  return width;
};

const clampScaleX = (value: number): number =>
  Number.isFinite(value) ? Math.min(MAX_SCALE_X, Math.max(MIN_SCALE_X, value)) : 1;

/** Page-number-like line: optional brackets/dashes around Arabic or Western digits. */
const PAGE_NUMBER_RE = /^[\s\-–—()[\]{}<>]*[0-9٠-٩\u0660-\u0669]+[\s\-–—()[\]{}<>]*$/;

export interface MarginaliaOptions {
  /** Fraction of page height treated as the running header/footer band. */
  marginRatio?: number;
  /** Maximum words in a short running title inside the margin band. */
  maxShortLineWords?: number;
}

/**
 * Whether a line is running header/footer marginalia: it sits in the top or
 * bottom margin band AND is either a page number or a short running title.
 * The main body is never dropped, so sentence flow across pages stays intact.
 */
export const isMarginaliaLine = (
  words: readonly OCRWord[],
  boxes: readonly OCRBBox[],
  pageHeight: number,
  options: MarginaliaOptions = {},
): boolean => {
  if (!words.length || pageHeight <= 0) return false;
  const marginRatio = options.marginRatio ?? 0.07;
  const maxShortLineWords = options.maxShortLineWords ?? 8;
  const margin = pageHeight * marginRatio;
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < words.length; i++) {
    const box = boxes[i];
    if (!box) continue;
    top = Math.min(top, box.y0);
    bottom = Math.max(bottom, box.y1);
  }
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return false;
  const center = (top + bottom) / 2;
  if (center > margin && center < pageHeight - margin) return false;
  const text = words
    .map((word) => word.text)
    .join(' ')
    .trim();
  if (PAGE_NUMBER_RE.test(text)) return true;
  return words.length <= maxShortLineWords && text.length <= 80;
};

const makeSpan = (
  doc: Document,
  word: OCRWord,
  box: OCRBBox,
  lang: 'ar' | 'en',
  marginal = false,
): HTMLSpanElement => {
  const span = doc.createElement('span');
  span.className = 'ocr-word';
  span.textContent = word.text;
  span.dir = word.dir;
  span.lang = lang;
  span.dataset['ocrWord'] = '';
  span.dataset['ocrBbox'] = JSON.stringify(box);
  if (marginal) {
    span.dataset['ocrMarginalia'] = 'true';
    span.setAttribute('aria-hidden', 'true');
  }

  const height = Math.max(1, box.y1 - box.y0);
  const width = Math.max(0, box.x1 - box.x0);
  span.style.position = 'absolute';
  span.style.left = `${box.x0}px`;
  span.style.top = `${box.y0}px`;
  span.style.fontSize = `${height}px`;
  span.style.lineHeight = '1';
  span.style.transformOrigin = '0 0';
  span.style.whiteSpace = 'pre';
  span.style.color = 'transparent';

  const measured = measureTextWidth(word.text, height);
  if (measured > 0 && width > 0) {
    const sx = clampScaleX(width / measured);
    if (Math.abs(sx - 1) > 0.01) span.style.transform = `scaleX(${sx})`;
  }
  return span;
};

const isArabicWord = (word: OCRWord): boolean => word.script === 'arabic';

/**
 * Put an Arabic-dominant line into logical right-to-left order: Arabic runs
 * rightmost-first, embedded non-Arabic runs left-to-right, and runs themselves
 * ordered right-to-left. Tesseract normally emits logical order; this is a
 * guard against engines that emit visual left-to-right order.
 */
export const orderLineWords = <T extends { word: OCRWord; box: OCRBBox }>(
  entries: readonly T[],
): T[] => {
  if (!entries.length) return [];
  const lines = new Map<number, T[]>();
  for (const entry of entries) {
    const key = entry.word.lineIndex;
    const line = lines.get(key);
    if (line) line.push(entry);
    else lines.set(key, [entry]);
  }

  const ordered: T[] = [];
  for (const line of lines.values()) {
    const arabic = line.filter((e) => isArabicWord(e.word)).length;
    if (arabic === 0) {
      ordered.push(...line);
      continue;
    }
    const runs: T[][] = [];
    for (const entry of line) {
      const last = runs[runs.length - 1];
      if (last && isArabicWord(last[0]!.word) === isArabicWord(entry.word)) last.push(entry);
      else runs.push([entry]);
    }
    for (const run of runs) {
      if (isArabicWord(run[0]!.word)) run.sort((a, b) => b.box.x0 - a.box.x0);
      else run.sort((a, b) => a.box.x0 - b.box.x0);
    }
    runs.sort((a, b) => Math.max(...b.map((e) => e.box.x0)) - Math.max(...a.map((e) => e.box.x0)));
    ordered.push(...runs.flat());
  }
  return ordered;
};

/** Build a detached fragment; pure with respect to the live document. */
export const buildOCRFragment = (
  doc: Document,
  outcome: OCRPageOutcome,
  pdfBoxes: readonly OCRBBox[],
  displayViewport: ViewportLike,
  options: MarginaliaOptions & { skipMarginalia?: boolean } = {},
): DocumentFragment => {
  const fragment = doc.createDocumentFragment();
  const words = outcome.result?.words ?? [];
  if (!words.length || pdfBoxes.length !== words.length) return fragment;

  const lang = dominantLang(words);
  const ordered = orderLineWords(words.map((word, i) => ({ word, box: pdfBoxes[i]! })));
  const displayBoxes = ordered.map(({ box }) => pdfBoxToDisplay(displayViewport, box));
  const skipMarginalia = options.skipMarginalia ?? true;
  const marginalLines = new Set<number>();
  if (skipMarginalia) {
    const lines = new Map<number, number[]>();
    ordered.forEach((entry, i) => {
      const indices = lines.get(entry.word.lineIndex);
      if (indices) indices.push(i);
      else lines.set(entry.word.lineIndex, [i]);
    });
    for (const indices of lines.values()) {
      const lineWords = indices.map((i) => ordered[i]!.word);
      const lineBoxes = indices.map((i) => displayBoxes[i]!);
      if (isMarginaliaLine(lineWords, lineBoxes, displayViewport.height, options)) {
        for (const i of indices) marginalLines.add(ordered[i]!.word.lineIndex);
      }
    }
  }

  for (let position = 0; position < ordered.length; position++) {
    const { word } = ordered[position]!;
    const box = displayBoxes[position]!;
    const next = ordered[position + 1];
    const last = position === ordered.length - 1;
    fragment.appendChild(makeSpan(doc, word, box, lang, marginalLines.has(word.lineIndex)));
    if (!last) fragment.appendChild(doc.createTextNode(' '));
    if (
      !last &&
      next &&
      (next.word.lineIndex !== word.lineIndex || next.word.paragraphIndex !== word.paragraphIndex)
    ) {
      fragment.appendChild(doc.createElement('br'));
    }
  }
  return fragment;
};

/** Replace the text layer contents with OCR spans for the given viewport. */
export const injectOCRSpans = (
  doc: Document,
  outcome: OCRPageOutcome,
  pdfBoxes: readonly OCRBBox[],
  displayViewport: ViewportLike,
  options: MarginaliaOptions & { skipMarginalia?: boolean } = {},
): boolean => {
  const layer = doc.querySelector('.textLayer');
  if (!layer || outcome.source !== 'ocr' || !outcome.result?.words.length) return false;
  const fragment = buildOCRFragment(doc, outcome, pdfBoxes, displayViewport, options);
  if (!fragment.childNodes.length) return false;
  const lang = dominantLang(outcome.result.words);
  layer.replaceChildren(fragment);
  (layer as HTMLElement).lang = lang;
  (layer as HTMLElement).dir = lang === 'ar' ? 'rtl' : 'ltr';
  (layer as HTMLElement).dataset['ocrLayer'] = 'true';
  return true;
};

export const clearOCRSpans = (doc: Document): void => {
  const layer = doc.querySelector('.textLayer');
  if (layer) layer.replaceChildren();
};
