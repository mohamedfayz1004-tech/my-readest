// Injects OCR word spans into the existing pdf.js `.textLayer` (integration
// plan §4, Approach A). Each paragraph is a single full-page `<p data-ocr-para>`
// element (`inset: 0`) containing one `<span class="ocr-word">` per OCR word,
// absolutely positioned in exact percentages of `displayViewport`. TTS reads
// each paragraph's contiguous text stream; Range.getClientRects() on word spans
// gives precise per-word highlight rects.
//
// `data-ocr-boxes` JSON is NOT read by the highlighter — the highlighter uses
// DOM Range on text nodes inside `<span class="ocr-word">`.

import type { OCRBBox, OCRPageOutcome, OCRWord, TextLayerItem } from './types';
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
 * from PDF user space (bottom-left origin) into viewport CSS-px TextLayerItems
 * with Y=0 at the top of the page. */
export const collectTextItemsFromPage = async (
  page: {
    getTextContent: () => Promise<{
      items: Array<{ str: string; transform?: number[]; width?: number; height?: number }>;
    }>;
  },
  viewport: {
    width: number;
    height: number;
    scale?: number;
    convertToViewportPoint?: (x: number, y: number) => number[];
  },
): Promise<TextLayerItem[]> => {
  const { items } = await page.getTextContent();
  const scale = viewport.scale ?? 1;
  const out: TextLayerItem[] = [];
  for (const item of items) {
    const str = item.str ?? '';
    // Skip non-string or whitespace-only items safely.
    if (typeof str !== 'string' || !str.trim()) continue;
    const t = item.transform ?? [1, 0, 0, 1, 0, 0];
    const fontH = Math.hypot(t[2] ?? 0, t[3] ?? 0) || Math.abs(t[3] ?? 1) || 1;
    // pdf.js items often report height: 0 or omit width entirely; `??` does not
    // catch `0`, so guard explicitly and fall back to a font-derived size so
    // line-band clustering and `arabicLtrRunRatio` stay stable.
    const rawH = typeof item.height === 'number' && item.height > 0 ? item.height : fontH;
    const h = Math.max(rawH * scale, 1);
    const rawW =
      typeof item.width === 'number' && item.width > 0
        ? item.width
        : Math.max(str.length * fontH * 0.5, 1);
    const w = Math.max(rawW * scale, 1);
    let x: number;
    let yTop: number;
    if (viewport.convertToViewportPoint) {
      const pt = viewport.convertToViewportPoint(t[4] ?? 0, t[5] ?? 0);
      x = pt[0] ?? 0;
      yTop = pt[1] ?? 0;
    } else {
      x = (t[4] ?? 0) * scale;
      yTop = viewport.height - (t[5] ?? 0) * scale;
    }
    out.push({ str, x, y: yTop - h, width: w, height: h });
  }
  return out;
};

/** Page-number-like line: optional brackets/dashes around Arabic or Western digits. */
const PAGE_NUMBER_RE = /^[\s\-–—()[\]{}<>]*[0-9٠-٩\u0660-\u0669]+[\s\-–—()[\]{}<>]*$/;

export interface MarginaliaOptions {
  /** Fraction of page height treated as the running header/footer band. */
  marginRatio?: number;
  /** Maximum words in a short running title inside the margin band. */
  maxShortLineWords?: number;
}

export interface OCRFragmentOptions extends MarginaliaOptions {
  skipMarginalia?: boolean;
  renderScaleY?: number;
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

/**
 * Build one full-page paragraph `<p data-ocr-para>` containing one
 * `<span class="ocr-word">` per OCR word, absolutely positioned at exact
 * percentages of `displayViewport`. Y=0 is at the TOP of the page.
 *
 * The paragraph covers the whole page (`inset: 0`) so word span percentages
 * are relative to the full page. Each word span carries NO trailing space
 * inside; inter-word spaces are sibling text nodes so TTS reads a contiguous
 * stream while Range rects exclude trailing spaces.
 */
const makePara = (
  doc: Document,
  entries: Array<{ word: OCRWord; box: OCRBBox }>,
  paraIdx: number,
  displayViewport: ViewportLike,
  renderScaleY: number = 1,
): HTMLParagraphElement => {
  const paraLang = dominantLang(entries.map((e) => e.word));
  const para = doc.createElement('p');
  para.className = 'ocr-paragraph';
  para.dataset['ocrPara'] = String(paraIdx);
  para.dir = paraLang === 'ar' ? 'rtl' : 'ltr';
  para.lang = paraLang;

  // Full-page containing block: word spans inside use percentages relative
  // to the page. Paragraph itself is invisible — text is for TTS/highlight only.
  // pointerEvents=none on <p> lets taps/selection pass through to earlier
  // paragraphs; .ocr-word spans re-enable it for hit-testing.
  para.style.position = 'absolute';
  para.style.inset = '0';
  para.style.margin = '0';
  para.style.padding = '0';
  para.style.userSelect = 'text';
  para.style.pointerEvents = 'none';
  para.style.overflow = 'hidden';
  para.style.color = 'transparent';
  para.style.webkitTextFillColor = 'transparent';

  // Sanitize renderScaleY
  const scaleY =
    typeof renderScaleY === 'number' && Number.isFinite(renderScaleY) && renderScaleY > 0
      ? renderScaleY
      : 1;

  const lastIndex = entries.length - 1;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const box = entry.box;
    const span = doc.createElement('span');
    span.className = 'ocr-word';
    // NO trailing space inside the span; spaces are sibling text nodes
    span.textContent = entry.word.text;
    span.dir = entry.word.dir ?? (paraLang === 'ar' ? 'rtl' : 'ltr');
    span.style.position = 'absolute';
    span.style.whiteSpace = 'pre';
    span.style.pointerEvents = 'auto';
    span.style.left = `${(box.x0 / Math.max(displayViewport.width, 1)) * 100}%`;
    span.style.top = `${(box.y0 / Math.max(displayViewport.height, 1)) * 100}%`;
    span.style.width = `${((box.x1 - box.x0) / Math.max(displayViewport.width, 1)) * 100}%`;
    span.style.height = `${((box.y1 - box.y0) / Math.max(displayViewport.height, 1)) * 100}%`;

    const boxH = Math.max(1, (box.y1 - box.y0) * scaleY);
    span.style.fontSize = `${Math.max(1, boxH * 0.85)}px`;
    span.style.lineHeight = `${boxH}px`;

    para.appendChild(span);
    if (i < lastIndex) {
      para.appendChild(doc.createTextNode(' '));
    }
  }

  return para;
};

// Type helper for entries arrays (kept local to avoid exporting internal types)
type Entries = Array<{ word: OCRWord; box: OCRBBox }>;

const isArabicWord = (word: OCRWord): boolean => word.script === 'arabic';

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

/** Returns true when the OCR result already has words in logical reading order,
 * so orderLineWords() should be skipped to avoid reversing correctly-ordered
 * Arabic words emitted by online providers. Keys off ocrVersion (engine name)
 * matching anywhere in the string, so Cached:Gemini:… and bare model names
 * are both handled. */
export const isLogicalOrderResult = (ocrVersion?: string): boolean => {
  if (!ocrVersion) return false;
  return /gemini|openrouter|groq|mistral|paddle/i.test(ocrVersion);
};

/** Build a detached fragment; pure with respect to the live document.
 *
 * Marginalia lines (running headers/footers/page numbers) are pre-filtered
 * BEFORE grouping into paragraphs, so dropped words never shift the paragraph
 * text stream.
 */
export const buildOCRFragment = (
  doc: Document,
  outcome: OCRPageOutcome,
  pdfBoxes: readonly OCRBBox[],
  displayViewport: ViewportLike,
  options: OCRFragmentOptions = {},
): DocumentFragment => {
  const fragment = doc.createDocumentFragment();
  const words = outcome.result?.words ?? [];
  if (!words.length || pdfBoxes.length !== words.length) return fragment;

  const entries0 = words.map((word, i) => ({ word, box: pdfBoxes[i]! }));
  const ordered =
    outcome.result?.logicalOrder || isLogicalOrderResult(outcome.result?.ocrVersion)
      ? entries0
      : orderLineWords(entries0);
  // Map boxes to display viewport coordinates (top-down, Y=0 at top).
  const entries = ordered.map((entry) => ({
    word: entry.word,
    box: pdfBoxToDisplay(displayViewport, entry.box),
  }));

  // Pre-filter marginalia lines BEFORE grouping into paragraphs so dropped
  // words never shift the paragraph text stream.
  const skipMarginalia = options.skipMarginalia ?? true;
  const marginalLineIndices = new Set<number>();
  if (skipMarginalia && entries.length) {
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
        for (const i of indices) marginalLineIndices.add(entries[i]!.word.lineIndex);
      }
    }
  }

  // Group remaining ordered words into contiguous paragraph <p> elements.
  const paragraphs = new Map<number, Entries>();
  entries.forEach((entry) => {
    if (marginalLineIndices.has(entry.word.lineIndex)) return;
    const paraIdx = entry.word.paragraphIndex;
    const group = paragraphs.get(paraIdx);
    if (group) group.push(entry);
    else paragraphs.set(paraIdx, [entry]);
  });

  let paraCounter = 0;
  for (const [, paraEntries] of paragraphs) {
    if (!paraEntries.length) continue;
    const para = makePara(doc, paraEntries, paraCounter, displayViewport, options.renderScaleY);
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
  options: OCRFragmentOptions = {},
): boolean => {
  const layer = doc.querySelector('.textLayer');
  if (!layer || outcome.source !== 'ocr' || !outcome.result?.words.length) return false;
  if (pdfBoxes.length !== outcome.result.words.length) return false;

  // Measure actual rendered layer height before building fragment.
  const layerEl = layer as HTMLElement;
  const measuredH = layerEl.getBoundingClientRect().height || layerEl.clientHeight || 0;
  const renderScaleY =
    measuredH > 0 && displayViewport.height > 0 ? measuredH / displayViewport.height : 1;

  // Preserve pdf.js's selection sentinel if present.
  const endOfContent = layer.querySelector('.endOfContent');

  const fragment = buildOCRFragment(doc, outcome, pdfBoxes, displayViewport, {
    ...options,
    renderScaleY,
  });

  // Require at least one actual word span (covers all-marginalia-filtered pages).
  if (!fragment.querySelector('.ocr-word')) return false;

  // Count words BEFORE fragment is emptied by replaceChildren.
  const wordCount = fragment.querySelectorAll('.ocr-word').length;

  const lang = dominantLang(outcome.result.words);
  // Pin .textLayer inline (globals.css does not load inside foliate-js PDF
  // blob iframes — only text_layer_builder.css loads there).
  layerEl.style.position = 'absolute';
  layerEl.style.inset = '0';
  layerEl.style.width = '100%';
  layerEl.style.height = '100%';
  layerEl.dataset['ocrLayer'] = 'true';
  layerEl.lang = lang;
  layerEl.dir = lang === 'ar' ? 'rtl' : 'ltr';

  layer.replaceChildren(fragment);

  // Re-append endOfContent sentinel after replacing children.
  if (endOfContent) layer.appendChild(endOfContent);

  // Stamp diagnostics.
  layerEl.dataset['ocrWords'] = String(wordCount);
  layerEl.dataset['ocrVersion'] = outcome.result.ocrVersion ?? '';

  return true;
};

export const clearOCRSpans = (doc: Document): void => {
  const layer = doc.querySelector('.textLayer');
  if (layer) {
    layer.replaceChildren();
    (layer as HTMLElement).removeAttribute('data-ocr-layer');
  }
};
