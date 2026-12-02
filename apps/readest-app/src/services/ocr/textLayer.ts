// Injects OCR word spans into the existing pdf.js `.textLayer` (integration
// plan §4, Approach A). The layer keeps selection, Overlayer and TTS working
// because the spans live in the same container pdf.js already manages.
//
// Geometry mirrors pdfjsLib.TextLayer: absolute CSS-px boxes, a font-size equal
// to the box height, `transform: scaleX(sx)` with `transform-origin: 0 0`, and
// NO fixed CSS width (a width would shift `dir="rtl"` Arabic spans). A trailing
// space text node is required by `joinPDFLines`.

import type { OCRBBox, OCRPageOutcome, OCRWord, TextLayerItem } from './types';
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

const makeSpan = (
  doc: Document,
  word: OCRWord,
  box: OCRBBox,
  lang: 'ar' | 'en',
  trailingSpace: boolean,
): HTMLSpanElement => {
  const span = doc.createElement('span');
  span.className = 'ocr-word';
  span.textContent = trailingSpace ? `${word.text} ` : word.text;
  span.dir = word.dir;
  span.lang = lang;
  span.dataset['ocrWord'] = '';
  span.dataset['ocrBbox'] = JSON.stringify(box);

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

/** Build a detached fragment; pure with respect to the live document. */
export const buildOCRFragment = (
  doc: Document,
  outcome: OCRPageOutcome,
  pdfBoxes: readonly OCRBBox[],
  displayViewport: ViewportLike,
): DocumentFragment => {
  const fragment = doc.createDocumentFragment();
  const words = outcome.result?.words ?? [];
  if (!words.length || pdfBoxes.length !== words.length) return fragment;

  const lang = dominantLang(words);
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const pdfBox = pdfBoxes[i]!;
    const box = pdfBoxToDisplay(displayViewport, pdfBox);
    const next = words[i + 1];
    const last = i === words.length - 1;
    fragment.appendChild(makeSpan(doc, word, box, lang, !last));
    if (
      !last &&
      next &&
      (next.lineIndex !== word.lineIndex || next.paragraphIndex !== word.paragraphIndex)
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
): boolean => {
  const layer = doc.querySelector('.textLayer');
  if (!layer || outcome.source !== 'ocr' || !outcome.result?.words.length) return false;
  const fragment = buildOCRFragment(doc, outcome, pdfBoxes, displayViewport);
  if (!fragment.childNodes.length) return false;
  const lang = dominantLang(outcome.result.words);
  layer.replaceChildren(fragment);
  (layer as HTMLElement).lang = lang;
  (layer as HTMLElement).dir = lang === 'ar' ? 'rtl' : 'ltr';
  return true;
};

export const clearOCRSpans = (doc: Document): void => {
  const layer = doc.querySelector('.textLayer');
  if (layer) layer.replaceChildren();
};
