// Measurable PDF text-layer usability profiling (integration plan §1).
//
// Presence of a text layer is NOT the criterion: a scanned page can carry an
// empty, corrupted, sparse or misordered layer. Only genuinely unusable layers
// trigger the OCR fallback; short-but-valid layers (chapter titles,
// dedications, copyright pages with a few clean words) stay on the text layer.
//
// `empty` means there is no meaningful text at all (blank page, or only a few
// stray punctuation/page-number characters). A page with even a handful of
// readable Latin or Arabic letters is never `empty` — it is `usable` and OCR
// is skipped.
//
// `broken-arabic` means strong evidence of a corrupted Arabic text layer:
// long Arabic text (>= 40 Arabic chars) with concatenated words / missing
// spaces (high average Arabic token length) AND abnormal visual LTR layout.
// Clean Arabic PDFs are never `broken-arabic`.

import type { TextLayerClass, TextLayerItem, TextLayerProfile } from './types';

/** Versioned thresholds. Bump `version` when any default changes. */
export const TEXT_LAYER_THRESHOLDS = {
  version: 4,
  emptyCharCount: 0,
  strayCharMax: 4,
  replacementRatio: 0.05,
  controlRatio: 0.1,
  alnumRatio: 0.5,
  sparseBboxCoverage: 0.05,
  sparseWordCount: 15,
  sparseInkRatio: 0.02,
  misorderedScore: 0.6,
  presentationFormsRatio: 0.15,
  arabicAvgTokenLength: 14,
  arabicLtrRunRatio: 0.6,
} as const;

const LETTER = /\p{L}/gu;
const ALNUM = /[\p{L}\p{N}]/gu;
const CONTROL = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu;
const WHITESPACE = /\s/gu;
const PRESENTATION_FORMS = /[\uFB50-\uFDFF\uFE70-\uFEFF]/gu;
const ARABIC_TOKEN = /\p{Script=Arabic}/gu;
// Non-global variant for .test() — avoids lastIndex state leaking between calls
// (the /g flag on ARABIC_TOKEN causes skip-matching on repeated invocations).
const HAS_ARABIC = /\p{Script=Arabic}/u;
// Bidi/invisible format chars stripped before counting.
// ZWJ/ZWNJ are included so Persian/Arabic pages (heavy ZWNJ usage) do not
// exceed controlRatio and get misclassified as corrupted.
const BIDI_FORMAT_CHARS =
  /[\u200C\u200D\u200E\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\u061C]/gu;

const stripBidiFormat = (text: string): string => text.replace(BIDI_FORMAT_CHARS, '');

const SCRIPT_PATTERNS = {
  arabic: /\p{Script=Arabic}/gu,
  latin: /\p{Script=Latin}/gu,
} as const;

export interface PageArea {
  width: number;
  height: number;
}

const countChars = (text: string, pattern: RegExp): number => {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
};

/** Area of the union of axis-aligned boxes, via a vertical sweep. */
export const unionArea = (boxes: { x0: number; y0: number; x1: number; y1: number }[]): number => {
  if (boxes.length === 0) return 0;
  const xs = [...new Set(boxes.flatMap((b) => [b.x0, b.x1]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const left = xs[i]!;
    const right = xs[i + 1]!;
    const width = right - left;
    if (width <= 0) continue;
    const mid = (left + right) / 2;
    const intervals = boxes
      .filter((b) => b.x0 <= mid && b.x1 >= mid)
      .map((b) => [b.y0, b.y1] as const)
      .sort((a, b) => a[0] - b[0]);
    let merged = 0;
    let curStart = Number.POSITIVE_INFINITY;
    let curEnd = Number.NEGATIVE_INFINITY;
    for (const [y0, y1] of intervals) {
      if (y0 > curEnd) {
        if (curEnd > curStart) merged += curEnd - curStart;
        curStart = y0;
        curEnd = y1;
      } else {
        curEnd = Math.max(curEnd, y1);
      }
    }
    if (curEnd > curStart) merged += curEnd - curStart;
    area += width * merged;
  }
  return area;
};

/** Order score: cluster items into horizontal line bands first. Within a band,
 * both LTR and RTL horizontal orders are valid — never penalize X inversions.
 * Count only cross-line Y inversions between items whose X spans overlap.
 * Items in horizontally-disjoint spans (side-by-side columns) have no
 * cross-column Y-order constraint and are skipped entirely. Returns 1 for
 * perfectly ordered (top-to-bottom bands), lower when bands are out of sequence. */
export const orderScore = (items: TextLayerItem[]): number => {
  const n = items.length;
  if (n < 2) return 1;
  const heights = items.map((it) => it.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)]!;
  const bandThreshold = Math.max(0.6 * medianHeight, 1);

  // Sort indices by center Y (top to bottom)
  const sortedIndices = items
    .map((item, index) => ({ index, centerY: item.y + item.height / 2 }))
    .sort((a, b) => a.centerY - b.centerY);

  // Cluster into bands by vertical overlap (>=50% of min height) or center-Y proximity
  const bands: number[][] = [];
  for (const { index } of sortedIndices) {
    const item = items[index]!;
    const centerY = item.y + item.height / 2;
    let placed = false;
    for (const band of bands) {
      const repIdx = band[0]!;
      const rep = items[repIdx]!;
      const repCenterY = rep.y + rep.height / 2;
      const overlap = Math.min(item.y + item.height, rep.y + rep.height) - Math.max(item.y, rep.y);
      const minHeight = Math.min(item.height, rep.height);
      const overlaps = minHeight > 0 ? overlap / minHeight >= 0.5 : overlap > 0;
      if (overlaps || Math.abs(centerY - repCenterY) <= bandThreshold) {
        band.push(index);
        placed = true;
        break;
      }
    }
    if (!placed) {
      bands.push([index]);
    }
  }

  // Map each item index to its band index
  const itemToBand = new Map<number, number>();
  bands.forEach((band, bandIdx) => {
    for (const itemIdx of band) {
      itemToBand.set(itemIdx, bandIdx);
    }
  });

  // Count inversions over CROSS-BAND item pairs whose X spans overlap.
  // Same-band pairs are skipped (within-line order is never penalized).
  // Horizontally-disjoint pairs (side-by-side columns) are skipped — no
  // cross-column Y-order constraint exists.
  let crossPairs = 0;
  let inversions = 0;
  for (let i = 0; i < n; i++) {
    const bandI = itemToBand.get(i)!;
    const itemI = items[i]!;
    for (let j = i + 1; j < n; j++) {
      const bandJ = itemToBand.get(j)!;
      if (bandI === bandJ) continue;
      const itemJ = items[j]!;
      const overlapX =
        Math.min(itemI.x + Math.max(itemI.width, 1), itemJ.x + Math.max(itemJ.width, 1)) -
        Math.max(itemI.x, itemJ.x);
      if (overlapX <= 0) continue; // different columns — no Y-order constraint
      crossPairs++;
      if (bandI > bandJ) inversions++;
    }
  }

  return crossPairs === 0 ? 1 : 1 - (2 * inversions) / crossPairs;
};

/** Fraction of same-line Arabic item pairs whose x increases (visual LTR). */
export const arabicLtrRunRatio = (items: TextLayerItem[]): number => {
  const arabic = items.filter((item) => HAS_ARABIC.test(item.str));
  if (arabic.length < 2) return 0;
  let pairs = 0;
  let ltr = 0;
  for (let i = 0; i < arabic.length; i++) {
    for (let j = i + 1; j < arabic.length; j++) {
      const a = arabic[i]!;
      const b = arabic[j]!;
      if (Math.abs(a.y - b.y) > Math.max(a.height, b.height)) continue;
      pairs++;
      if (b.x > a.x) ltr++;
    }
  }
  return pairs === 0 ? 0 : ltr / pairs;
};

export const classifyTextLayer = (profile: Omit<TextLayerProfile, 'class'>): TextLayerClass => {
  const t = TEXT_LAYER_THRESHOLDS;
  // Truly empty: blank page, or only a few stray punctuation / page-number
  // characters with no readable letters. Short-but-valid pages (chapter titles,
  // dedications, copyright pages with 5-40 clean words) are NOT empty — they
  // stay usable and OCR is skipped.
  const strayPunctOnly =
    profile.charCount > 0 && profile.charCount < t.strayCharMax && profile.letters === 0;
  if (profile.charCount === 0 || strayPunctOnly) return 'empty';
  // Broken Arabic layer: strong evidence of concatenated / missing-space
  // Arabic text. Clean Arabic PDFs never reach here. Requires at least 30
  // Arabic letters (tiny stray fragments on English pages don't trigger OCR)
  // AND both disconnected-token and visual-LTR signals to be present.
  if (
    profile.arabicLetters >= 30 &&
    profile.arabicAvgTokenLength > t.arabicAvgTokenLength &&
    profile.arabicLtrRunRatio > t.arabicLtrRunRatio
  ) {
    return 'broken-arabic';
  }
  if (
    profile.replacementRatio > t.replacementRatio ||
    profile.controlRatio > t.controlRatio ||
    profile.alnumRatio < t.alnumRatio ||
    profile.presentationFormsRatio > t.presentationFormsRatio
  ) {
    return 'corrupted';
  }
  // Sparse layer: mostly ink, almost no readable text — a scanned page with an
  // image but only stray page-number characters. Pages with any readable
  // letters stay usable (short chapter titles, dedications, etc.).
  if (
    profile.letters === 0 &&
    (profile.bboxCoverage < t.sparseBboxCoverage || profile.wordCount < t.sparseWordCount) &&
    profile.inkRatio > t.sparseInkRatio
  ) {
    return 'sparse';
  }
  // Misordered layer: visual text order doesn't match geometric order, but
  // only for non-Arabic pages. Clean Arabic pages aren't flagged just because
  // pdf.js emits RTL items in right-to-left visual order.
  const normalArabic =
    profile.arabicFrac >= 0.5 &&
    profile.arabicAvgTokenLength > 0 &&
    profile.arabicAvgTokenLength <= t.arabicAvgTokenLength;
  if (profile.orderScore < t.misorderedScore && !normalArabic) return 'misordered';
  return 'usable';
};

export interface ProfileInput {
  items: TextLayerItem[];
  pageArea: PageArea;
  /** Fraction of non-white pixels in a 64px thumbnail render. */
  inkRatio: number;
  /** Scripts the book is expected to use, e.g. ['arabic'] or ['latin']. */
  expectedScripts: readonly ('arabic' | 'latin')[];
}

export const profileTextLayer = (input: ProfileInput): TextLayerProfile => {
  const { items, pageArea, inkRatio, expectedScripts } = input;
  // Strip bidi/invisible format chars before all counting so they don't
  // inflate garbage/control metrics or dilute script fractions.
  const strippedItems = items.map((item) => ({
    ...item,
    str: stripBidiFormat(item.str),
  }));
  const text = strippedItems.map((item) => item.str).join(' ');
  const charCount = text.replace(WHITESPACE, '').length;
  const wordCount = text.split(WHITESPACE).filter((word) => word.length > 0).length;
  const letters = countChars(text, LETTER);
  const arabicLetters = countChars(text, ARABIC_TOKEN);
  const alnum = countChars(text, ALNUM);
  const expected = expectedScripts
    .map((script) => countChars(text, SCRIPT_PATTERNS[script]))
    .reduce((sum, value) => sum + value, 0);
  const area = Math.max(pageArea.width * pageArea.height, 1);
  const boxes = items.map((item) => ({
    x0: item.x,
    y0: item.y,
    x1: item.x + item.width,
    y1: item.y + item.height,
  }));
  const arabicTokens = text
    .split(WHITESPACE)
    .filter((word) => word.length > 0 && HAS_ARABIC.test(word));
  const arabicAvgTokenLength =
    arabicTokens.length === 0
      ? 0
      : arabicTokens.reduce((sum, word) => sum + word.length, 0) / arabicTokens.length;
  const arabicFrac = letters === 0 ? 0 : arabicLetters / letters;
  const base = {
    itemCount: items.length,
    charCount,
    wordCount,
    letters,
    arabicLetters,
    alnumRatio: charCount === 0 ? 0 : alnum / charCount,
    replacementRatio: charCount === 0 ? 0 : countChars(text, /\uFFFD/gu) / charCount,
    controlRatio: charCount === 0 ? 0 : countChars(text, CONTROL) / charCount,
    scriptFrac: letters === 0 ? 0 : expected / letters,
    bboxCoverage: unionArea(boxes) / area,
    orderScore: orderScore(strippedItems),
    inkRatio,
    presentationFormsRatio: charCount === 0 ? 0 : countChars(text, PRESENTATION_FORMS) / charCount,
    arabicAvgTokenLength,
    arabicLtrRunRatio: arabicLtrRunRatio(strippedItems),
    arabicFrac,
  };
  return { ...base, class: classifyTextLayer(base) };
};
