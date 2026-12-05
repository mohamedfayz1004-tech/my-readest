// Injects OCR paragraph nodes into the existing pdf.js `.textLayer` (integration
// plan §4, Approach A). Each paragraph is a single contiguous `<p class="ocr-paragraph">`
// element with normal spaces — just like a native EPUB paragraph — so TTS reads
// whole sentences/paragraphs instead of one word per utterance. Per-word bounding
// boxes are retained as JSON data attributes for selection/highlight support.
//
// Geometry mirrors pdfjsLib.TextLayer: `dir`/`lang` on the paragraph, and all
// per-word boxes stored as `data-ocr-boxes` JSON. No `position: absolute` spans.

import type { OCRBBox, OCRPageOutcome, OCRWord, TextLayerItem } from './types';
import type { PageArea } from './scannedPage';
import { pdfBoxToDisplay, type ViewportLike } from './ocrGeometry';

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
  layer.querySelectorAll('span, p').forEach((el) => {
    const rect = el.getBoundingClientRect();
    items.push({
      str: el.textContent ?? '',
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
 * ([xScale, 0, 0, yScale, x, y]) into viewport CSS-px TextLayerItems.
 * Falls back to reading `.textLayer` from `doc` when `page.getTextContent`
 * is unavailable (native Android PDF path) or returns empty items. */
export const collectTextItemsFromPage = async (
  page: { getTextContent?: () => Promise<{ items: Array<{ str: string; transform: number[] }> }> },
  pageArea: PageArea,
  doc?: Document,
): Promise<TextLayerItem[]> => {
  if (page.getTextContent) {
    const { items } = await page.getTextContent();
    if (items.length > 0) {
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
    }
  }
  // Native Android PDF path: page.getTextContent is not implemented.
  // Read real text items from the rendered DOM .textLayer instead.
  if (doc) {
    const domItems = collectTextItems(doc);
    if (domItems.length > 0) return domItems;
  }
  return [];
};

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

const makePara = (
  doc: Document,
  entries: Entries,
  lang: 'ar' | 'en',
  paraIdx: number,
  displayViewport: ViewportLike,
): HTMLParagraphElement => {
  const para = doc.createElement('p');
  para.className = 'ocr-paragraph';
  para.dataset['ocrPara'] = String(paraIdx);
  para.dir = lang === 'ar' ? 'rtl' : 'ltr';
  para.lang = lang;

  // Always invisible over the scanned page image — text is for TTS/highlight only.
  para.style.position = 'absolute';
  para.style.color = 'transparent';
  para.style.webkitTextFillColor = 'transparent';
  para.style.margin = '0';
  para.style.padding = '0';
  para.style.userSelect = 'text';
  para.style.pointerEvents = 'auto';
  para.style.overflow = 'hidden';
  para.style.lineHeight = '1.2';

  const textParts: string[] = [];
  const allBoxes: OCRBBox[] = [];
  for (const entry of entries) {
    textParts.push(entry.word.text);
    allBoxes.push(entry.box);
    textParts.push(' ');
  }
  if (textParts.length) textParts.pop(); // drop trailing space

  para.textContent = textParts.join('');

  if (allBoxes.length) {
    const minX0 = Math.min(...allBoxes.map((b) => b.x0));
    const minY0 = Math.min(...allBoxes.map((b) => b.y0));
    const maxX1 = Math.max(...allBoxes.map((b) => b.x1));
    const maxY1 = Math.max(...allBoxes.map((b) => b.y1));

    // Percentage coordinates relative to the display viewport so the
    // paragraph scales 1:1 with the rendered PDF page at any screen width
    // or zoom level. Y=0 is at the TOP of the page (no double Y-flip).
    para.style.left = `${Math.round((minX0 / displayViewport.width) * 100)}%`;
    para.style.top = `${Math.round((minY0 / displayViewport.height) * 100)}%`;
    para.style.width = `${Math.round(((maxX1 - minX0) / displayViewport.width) * 100)}%`;
    para.style.height = `${Math.round(((maxY1 - minY0) / displayViewport.height) * 100)}%`;

    para.dataset['ocrBoxes'] = JSON.stringify(
      allBoxes.map((b) => ({
        x0: Math.round(b.x0),
        y0: Math.round(b.y0),
        x1: Math.round(b.x1),
        y1: Math.round(b.y1),
      })),
    );
  } else {
    // Online provider returned paragraphs without real word boxes:
    // distribute cleanly across the page body area (8%–92% height) so no
    // floating text is ever visible on screen.
    const bodyTopPct = 8;
    const bodyHeightPct = 84;
    const bandHeightPct = bodyHeightPct / Math.max(entries.length, 1);
    const bandIndex = paraIdx % Math.max(entries.length, 1);
    para.style.left = '8%';
    para.style.top = `${Math.round(bodyTopPct + bandIndex * bandHeightPct)}%`;
    para.style.width = '84%';
    para.style.height = `${Math.round(bandHeightPct)}%`;
  }

  return para;
};

// Type helper for entries arrays (kept local to avoid exporting internal types)
type Entries = Array<{ word: OCRWord; box: OCRBBox }>;

const isArabicWord = (word: OCRWord): boolean => word.script === 'arabic';

/** Engine names whose OCR results already emit words in logical reading order.
 * Skipping orderLineWords() for these prevents corrupting Arabic RTL order
 * that the provider already emits correctly. */
const LOGICAL_ORDER_ENGINES = new Set([
  'Gemini',
  'OpenRouter',
  'Groq',
  'Mistral',
  'PaddleOCR',
  'Cached',
]);

/** Returns true when the OCR result already has words in logical reading order,
 * so orderLineWords() should be skipped to avoid reversing correctly-ordered
 * Arabic words emitted by online providers. */
const isLogicalOrderResult = (ocrVersion?: string): boolean => {
  if (!ocrVersion) return false;
  const engine = ocrVersion.split(':')[0]!;
  return LOGICAL_ORDER_ENGINES.has(engine);
};

/**
 * Put an Arabic-dominant line into logical right-to-left order: Arabic runs
 * rightmost-first, embedded non-Arabic runs left-to-right, and runs themselves
 * ordered right-to-left. Online engines normally emit logical order; this is a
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
  const entries = (isLogicalOrderResult(outcome.result?.ocrVersion)
    ? words.map((word, i) => ({ word, box: pdfBoxes[i]! }))
    : orderLineWords(words.map((word, i) => ({ word, box: pdfBoxes[i]! })))).map((entry) => ({
    word: entry.word,
    box: pdfBoxToDisplay(displayViewport, entry.box),
  }));
  const skipMarginalia = options.skipMarginalia ?? true;
  const marginalLines = new Set<number>();
  if (skipMarginalia) {
    const lines = new Map<number, number[]>();
    entries.forEach((entry, i) => {
      const indices = lines.get(entry.word.lineIndex);
      if (indices) indices.push(i);
      else lines.set(entry.word.lineIndex, [i]);
    });
    for (const indices of lines.values()) {
      const lineWords = indices.map((i) => entries[i]!.word);
      const lineBoxes = indices.map((i) => entries[i]!.box);
      if (isMarginaliaLine(lineWords, lineBoxes, displayViewport.height, options)) {
        for (const i of indices) marginalLines.add(entries[i]!.word.lineIndex);
      }
    }
  }

  // Group ordered words into contiguous paragraph <p> elements so TTS reads
  // whole sentences/paragraphs instead of one word per utterance.
  const paragraphs = new Map<number, Entries>();
  entries.forEach((entry) => {
    const paraIdx = entry.word.paragraphIndex;
    const group = paragraphs.get(paraIdx);
    if (group) group.push(entry);
    else paragraphs.set(paraIdx, [entry]);
  });

  let paraCounter = 0;
  for (const [, paraEntries] of paragraphs) {
    // Filter out marginalia lines, keep contiguous text with normal spaces
    const textParts: string[] = [];
    const allBoxes: OCRBBox[] = [];
    for (const entry of paraEntries) {
      if (marginalLines.has(entry.word.lineIndex)) continue;
      textParts.push(entry.word.text);
      allBoxes.push(entry.box);
      textParts.push(' ');
    }
    if (!textParts.length) continue; // skip entirely marginalia paragraphs
    textParts.pop(); // drop trailing space

    const para = makePara(doc, paraEntries as Entries, lang, paraCounter, displayViewport);
    para.textContent = textParts.join('');
    if (allBoxes.length) {
      para.dataset['ocrBoxes'] = JSON.stringify(
        allBoxes.map((b) => ({
          x0: Math.round(b.x0),
          y0: Math.round(b.y0),
          x1: Math.round(b.x1),
          y1: Math.round(b.y1),
        })),
      );
    }
    fragment.appendChild(para);
    paraCounter++;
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
  (layer as HTMLElement).dataset['ocrLayer'] = 'true';
  (layer as HTMLElement).lang = lang;
  (layer as HTMLElement).dir = lang === 'ar' ? 'rtl' : 'ltr';
  layer.replaceChildren(fragment);
  return true;
};

export const clearOCRSpans = (doc: Document): void => {
  const layer = doc.querySelector('.textLayer');
  if (layer) layer.replaceChildren();
};
