// Shared online OCR block builder — pure, no DOM/network.
// Used by GeminiOcrProvider and OpenRouterOcrProvider so both providers
// produce identical line/word/paragraph structure from the model's JSON.

import type {
  OCRBBox,
  OCRLanguage,
  OCRDirection,
  OCRPageResult,
  OCRParagraph,
  OCRScript,
  OCRWord,
  OCRLine,
} from './types';
import { normalizeOnlineBoxes } from './onlineBoxes';

export type RawBox = [number, number, number, number];

export interface OnlineBlock {
  text: string;
  box: RawBox | null;
}

/** Parse a model JSON response into OnlineBlock[].
 * Strips markdown fences (\r\n tolerant), accepts blocks/pages[0].blocks/lines/top-level array,
 * normalizes text, keeps box only when it is a 4-finite-number array (else null). */
export const parseOnlineJsonBlocks = (raw: string): OnlineBlock[] => {
  let cleaned = raw.trim();

  // Strip markdown code fences (with optional \r\n), tolerant of surrounding prose.
  const fenceMatch = cleaned.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/);
  if (fenceMatch) {
    cleaned = fenceMatch[1]!.trim();
  }

  let json: any;
  try {
    json = JSON.parse(cleaned);
  } catch {
    // Fallback: find first { .. last } or top-level [ .. ]
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        json = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return [];
      }
    } else {
      const s2 = cleaned.indexOf('[');
      const e2 = cleaned.lastIndexOf(']');
      if (s2 >= 0 && e2 > s2) {
        try {
          json = JSON.parse(cleaned.slice(s2, e2 + 1));
        } catch {
          return [];
        }
      } else {
        return [];
      }
    }
  }

  let blocks: any[];
  if (Array.isArray(json)) {
    blocks = json;
  } else if (Array.isArray(json.blocks)) {
    blocks = json.blocks;
  } else if (Array.isArray(json.pages?.[0]?.blocks)) {
    blocks = json.pages[0].blocks;
  } else if (Array.isArray(json.lines)) {
    blocks = json.lines;
  } else if (Array.isArray(json.paragraphs)) {
    blocks = json.paragraphs;
  } else if (typeof json.text === 'string' && json.text.trim().length > 0) {
    // Accept top-level { "text": "..." } object (plain text fallback)
    blocks = [{ text: json.text.trim(), box: null }];
  } else {
    return [];
  }

  return blocks
    .map((b: any) => {
      const t = String(b.text ?? b.content ?? '')
        .trim()
        .replace(/[ \t]+/g, ' ');
      if (t.length === 0) return null;
      const rawBox = b.box ?? b.bbox ?? b.box_2d ?? null;
      let box: RawBox | null = null;
      if (
        Array.isArray(rawBox) &&
        rawBox.length === 4 &&
        rawBox.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        box = rawBox as RawBox;
      }
      return { text: t, box };
    })
    .filter((b): b is OnlineBlock => b !== null);
};

const ARABIC_RE = /\p{Script=Arabic}/u;
const LATIN_RE = /\p{Script=Latin}/u;

export const detectTokenScript = (token: string): 'rtl' | 'ltr' | 'neutral' => {
  const arabic = (token.match(ARABIC_RE) || []).length;
  const latin = (token.match(LATIN_RE) || []).length;
  if (arabic > latin) return 'rtl';
  if (latin > arabic) return 'ltr';
  return 'neutral';
};

export const detectLineScriptDir = (
  text: string,
  fallbackDir: OCRDirection,
): { script: OCRScript; dir: OCRDirection } => {
  const arabicLetters = (text.match(ARABIC_RE) || []).length;
  const latinLetters = (text.match(LATIN_RE) || []).length;
  const total = arabicLetters + latinLetters;
  if (total === 0) {
    return { script: 'other', dir: fallbackDir };
  }
  if (arabicLetters > latinLetters) {
    return { script: 'arabic', dir: 'rtl' };
  }
  if (latinLetters > arabicLetters) {
    return { script: 'latin', dir: 'ltr' };
  }
  // Substantial mix on both sides (>20% each) -> mixed script with majority dir.
  return { script: 'mixed', dir: arabicLetters >= latinLetters ? 'rtl' : 'ltr' };
};

export interface SlicedWord {
  text: string;
  script: OCRScript;
  dir: OCRDirection;
  bbox: OCRBBox;
}

/** Slice a line's text into words with proportional widths based on character weight.
 * Logical token order is preserved (never re-sorted by x0). Neutral tokens attach to
 * the preceding run (or following run if first). RTL lines place runs right-to-left. */
export const sliceLineWords = (
  text: string,
  bbox: OCRBBox,
  lineDir: OCRDirection,
): SlicedWord[] => {
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return [];

  // Group consecutive tokens into runs by script. Neutral tokens attach to the
  // preceding run, or the following run if first; isolated neutrals take lineDir.
  const runs: { tokens: string[]; dir: OCRDirection }[] = [];
  let currentRun: { tokens: string[]; dir: OCRDirection } | null = null;
  let pendingNeutral: string[] = [];

  const flushNeutrals = (targetDir: OCRDirection) => {
    if (pendingNeutral.length === 0) return;
    if (currentRun) {
      currentRun.tokens.push(...pendingNeutral);
    } else {
      // No preceding run — start a run with these neutrals.
      currentRun = { tokens: [...pendingNeutral], dir: targetDir };
      runs.push(currentRun);
    }
    pendingNeutral = [];
  };

  for (const token of tokens) {
    const ts = detectTokenScript(token);
    if (ts === 'neutral') {
      pendingNeutral.push(token);
      continue;
    }
    const tokenDir = ts === 'rtl' ? 'rtl' : 'ltr';
    if (currentRun && currentRun.dir === tokenDir) {
      // Same run — add pending neutrals then this token.
      flushNeutrals(tokenDir);
      currentRun.tokens.push(token);
    } else {
      // New run — flush pending neutrals into previous run first.
      if (currentRun) {
        flushNeutrals(currentRun.dir);
      }
      currentRun = { tokens: [token], dir: tokenDir };
      runs.push(currentRun);
    }
  }
  // Flush any trailing neutrals into the last run (or create one).
  if (currentRun) {
    flushNeutrals(currentRun.dir);
  } else if (pendingNeutral.length > 0) {
    currentRun = { tokens: [...pendingNeutral], dir: lineDir };
    runs.push(currentRun);
  }

  // Compute weights per run.
  // Token weight = max(1, token.length) * (1.1 if Arabic-script token else 1)
  // Inter-run boundary space weight = 1 between adjacent runs.
  const runWeights: number[] = [];
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]!;
    let weight = 0;
    for (let ti = 0; ti < run.tokens.length; ti++) {
      const token = run.tokens[ti]!;
      const tokScript = detectTokenScript(token);
      const tokWeight = Math.max(1, token.length) * (tokScript === 'rtl' ? 1.1 : 1);
      weight += tokWeight;
      if (ti < run.tokens.length - 1) weight += 1; // space between tokens inside a run
    }
    if (r < runs.length - 1) weight += 1; // boundary space between runs
    runWeights.push(weight);
  }

  const totalWeight = runWeights.reduce((a, b) => a + b, 0);

  // Place runs: RTL -> from x1 towards x0; LTR -> from x0 towards x1.
  const words: SlicedWord[] = [];
  let cursor = lineDir === 'rtl' ? bbox.x1 : bbox.x0;

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]!;
    const runWeight = runWeights[r]!;
    const runSpan = bbox.x1 - bbox.x0 > 0 ? (runWeight / totalWeight) * (bbox.x1 - bbox.x0) : 0;
    const runWidth = Math.max(1, Math.round(runSpan));
    let runX0: number;
    let runX1: number;
    if (lineDir === 'rtl') {
      runX1 = cursor;
      runX0 = cursor - runWidth;
      cursor = runX0;
    } else {
      runX0 = cursor;
      runX1 = cursor + runWidth;
      cursor = runX1;
    }

    // Inside a run, slice tokens in their natural direction.
    const tokenWeights: number[] = [];
    let tw = 0;
    for (const token of run.tokens) {
      const tokScript = detectTokenScript(token);
      const w = Math.max(1, token.length) * (tokScript === 'rtl' ? 1.1 : 1);
      tw += w;
      tokenWeights.push(w);
    }
    const totalTw = tw || run.tokens.length;

    let tcursor = run.dir === 'rtl' ? runX1 : runX0;
    for (let ti = 0; ti < run.tokens.length; ti++) {
      const token = run.tokens[ti]!;
      const tokWeight = tokenWeights[ti]!;
      const tokSpan = (tokWeight / totalTw) * (runX1 - runX0);
      const tokWidth = Math.max(1, Math.round(tokSpan));
      let tokX0: number;
      let tokX1: number;
      if (run.dir === 'rtl') {
        tokX1 = tcursor;
        tokX0 = tcursor - tokWidth;
        tcursor = tokX0;
      } else {
        tokX0 = tcursor;
        tokX1 = tcursor + tokWidth;
        tcursor = tokX1;
      }
      const tokScript = detectTokenScript(token);
      const script: OCRScript =
        tokScript === 'rtl' ? 'arabic' : tokScript === 'ltr' ? 'latin' : 'other';
      const dir: OCRDirection = tokScript === 'rtl' ? 'rtl' : 'ltr';
      words.push({
        text: token,
        script,
        dir,
        bbox: { x0: tokX0, y0: bbox.y0, x1: tokX1, y1: bbox.y1 },
      });
    }
  }

  return words;
};

export interface BuildOnlinePageResultInput {
  blocks: OnlineBlock[];
  languages: OCRLanguage[];
  width: number;
  height: number;
  forcePermille: boolean;
  ocrVersion: string;
}

export const buildOnlinePageResult = (input: BuildOnlinePageResultInput): OCRPageResult => {
  const { blocks, languages, width, height, forcePermille, ocrVersion } = input;
  const fallbackDir: OCRDirection = languages.includes('ara') ? 'rtl' : 'ltr';

  // Normalize all valid boxes to pixel space first.
  const pxBoxByIndex = new Map<number, OCRBBox>();
  const validBoxes: RawBox[] = [];
  const validIdxs: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.box) {
      validIdxs.push(i);
      validBoxes.push(b.box);
    }
  }
  const pxBoxes = normalizeOnlineBoxes(validBoxes, width, height, forcePermille);
  for (let vi = 0; vi < validIdxs.length; vi++) {
    pxBoxByIndex.set(validIdxs[vi]!, pxBoxes[vi]!);
  }

  // --- Y-band reading-order normalization ---
  // Reorders blocks into top-to-bottom Y bands, sorts within band by x0
  // (rtl descending / ltr ascending), and coalesces adjacent same-dir blocks.
  // Only applied when ALL non-empty blocks have valid pixel boxes; otherwise
  // the original emission-order path is preserved (synthesized cursorY bands
  // depend on emission order).
  const getValidPxBox = (i: number): OCRBBox | undefined => {
    const pxBox = pxBoxByIndex.get(i);
    if (!pxBox) return undefined;
    const w = pxBox.x1 - pxBox.x0;
    const h = pxBox.y1 - pxBox.y0;
    if (w <= 1 || h <= 1) return undefined;
    if (w * h > width * height * 0.9) return undefined;
    return pxBox;
  };

  const nonEmptyIdxs: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i]!.text.split(/\s+/).filter((w) => w.length > 0).length > 0) {
      nonEmptyIdxs.push(i);
    }
  }

  const allHaveValidBoxes =
    nonEmptyIdxs.length >= 2 && nonEmptyIdxs.every((i) => getValidPxBox(i) !== undefined);

  interface EffBlock {
    text: string;
    origIndex: number;
    pxBox?: OCRBBox;
  }
  let effBlocks: EffBlock[];

  if (allHaveValidBoxes) {
    // Sort by center-Y ascending (tie-break: original index).
    const sortedIdxs = [...nonEmptyIdxs].sort((a, b) => {
      const boxA = getValidPxBox(a)!;
      const boxB = getValidPxBox(b)!;
      const cyA = (boxA.y0 + boxA.y1) / 2;
      const cyB = (boxB.y0 + boxB.y1) / 2;
      if (cyA !== cyB) return cyA - cyB;
      return a - b;
    });

    // Greedily build horizontal Y-bands.
    type Band = { indices: number[]; y0: number; y1: number; cy: number };
    const bands: Band[] = [];
    let currentBand: Band | null = null;

    for (const idx of sortedIdxs) {
      const box = getValidPxBox(idx)!;
      const blockH = box.y1 - box.y0;
      const blockCy = (box.y0 + box.y1) / 2;

      if (currentBand === null) {
        currentBand = { indices: [idx], y0: box.y0, y1: box.y1, cy: blockCy };
      } else {
        const bandH = currentBand.y1 - currentBand.y0;
        const vOverlap = Math.max(
          0,
          Math.min(box.y1, currentBand.y1) - Math.max(box.y0, currentBand.y0),
        );
        const joins =
          vOverlap >= 0.5 * Math.min(blockH, bandH) ||
          Math.abs(blockCy - currentBand.cy) <= 0.6 * Math.min(blockH, bandH);

        if (joins) {
          currentBand.indices.push(idx);
          currentBand.y0 = Math.min(currentBand.y0, box.y0);
          currentBand.y1 = Math.max(currentBand.y1, box.y1);
          currentBand.cy = (currentBand.y0 + currentBand.y1) / 2;
        } else {
          bands.push(currentBand);
          currentBand = { indices: [idx], y0: box.y0, y1: box.y1, cy: blockCy };
        }
      }
    }
    if (currentBand) bands.push(currentBand);

    // Process each band: sort by x0, coalesce adjacent same-dir blocks.
    effBlocks = [];
    for (const band of bands) {
      const bandTexts = band.indices.map((i) => blocks[i]!.text);
      const { dir: bandDir } = detectLineScriptDir(bandTexts.join(' '), fallbackDir);

      const bandSorted = [...band.indices].sort((a, b) => {
        const boxA = getValidPxBox(a)!;
        const boxB = getValidPxBox(b)!;
        let cmp = bandDir === 'rtl' ? boxB.x0 - boxA.x0 : boxA.x0 - boxB.x0;
        if (cmp !== 0) return cmp;
        return a - b;
      });

      let coalesced: { text: string; pxBox: OCRBBox }[] = [];
      for (const idx of bandSorted) {
        const box = getValidPxBox(idx)!;
        const blockDir = detectLineScriptDir(blocks[idx]!.text, fallbackDir).dir;

        if (coalesced.length > 0) {
          const last = coalesced[coalesced.length - 1]!;
          const lastBox = last.pxBox;
          const lastDir = detectLineScriptDir(last.text, fallbackDir).dir;

          const gap = bandDir === 'rtl' ? lastBox.x0 - box.x1 : box.x0 - lastBox.x1;
          const hA = lastBox.y1 - lastBox.y0;
          const hB = box.y1 - box.y0;
          const wA = lastBox.x1 - lastBox.x0;
          const wB = box.x1 - box.x0;

          if (
            lastDir === blockDir &&
            gap <= 1.5 * Math.max(hA, hB) &&
            gap >= -0.5 * Math.min(wA, wB)
          ) {
            last.text = last.text + ' ' + blocks[idx]!.text;
            last.pxBox = {
              x0: Math.min(lastBox.x0, box.x0),
              y0: Math.min(lastBox.y0, box.y0),
              x1: Math.max(lastBox.x1, box.x1),
              y1: Math.max(lastBox.y1, box.y1),
            };
            continue;
          }
        }

        coalesced.push({ text: blocks[idx]!.text, pxBox: box });
      }

      for (const c of coalesced) {
        effBlocks.push({ text: c.text, origIndex: -1, pxBox: c.pxBox });
      }
    }
  } else {
    effBlocks = blocks.map((b, i) => ({ text: b.text, origIndex: i }));
  }

  const allLines: OCRLine[] = [];
  const allWords: OCRWord[] = [];
  let wordIndex = 0;
  let lineIndex = 0;
  let cursorY = 0;
  const validLineBoxes: OCRBBox[] = [];

  const defaultLineH = Math.max(16, Math.round(height * 0.025));

  const medianHeightOf = (boxes: OCRBBox[]): number => {
    if (boxes.length === 0) return defaultLineH;
    const hs = boxes.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
    return hs[Math.floor(hs.length / 2)]!;
  };

  for (let ei = 0; ei < effBlocks.length; ei++) {
    const eff = effBlocks[ei]!;
    const parts = eff.text.split(/\s+/).filter((w) => w.length > 0);
    if (parts.length === 0) continue;

    const lineText = parts.join(' ');
    const { dir } = detectLineScriptDir(lineText, fallbackDir);

    let bbox: OCRBBox;

    if (eff.pxBox) {
      bbox = eff.pxBox;
    } else {
      const pxBox = pxBoxByIndex.get(eff.origIndex);
      if (
        pxBox &&
        pxBox.x1 - pxBox.x0 > 1 &&
        pxBox.y1 - pxBox.y0 > 1 &&
        (pxBox.x1 - pxBox.x0) * (pxBox.y1 - pxBox.y0) <= width * height * 0.9
      ) {
        bbox = pxBox;
      } else {
        // Missing / degenerate / covers >90% of page — synthesize compact band.
        const lineH = validLineBoxes.length ? medianHeightOf(validLineBoxes) : defaultLineH;
        bbox = {
          x0: Math.round(width * 0.08),
          x1: Math.round(width * 0.92),
          y0: cursorY,
          y1: Math.min(cursorY + lineH, height),
        };
      }
    }

    validLineBoxes.push(bbox);

    const slicedWords = sliceLineWords(lineText, bbox, dir);
    const words: OCRWord[] = slicedWords.map((w, wi) => ({
      index: wordIndex + wi,
      text: w.text,
      bbox: w.bbox,
      confidence: 1.0,
      paragraphIndex: 0,
      lineIndex,
      script: w.script,
      dir: w.dir,
    }));

    // Advance cursorY below this line.
    const lineHeight = bbox.y1 - bbox.y0;
    cursorY = Math.max(cursorY, bbox.y1 + 0.4 * lineHeight);

    const line: OCRLine = {
      index: lineIndex++,
      text: lineText,
      bbox,
      paragraphIndex: 0,
      dir,
      words,
    };
    allLines.push(line);
    allWords.push(...words);
  }

  // Compute median line height.
  const medianLineHeight = medianHeightOf(validLineBoxes);

  // Group lines into paragraphs.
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
      pArabic += (l.text.match(ARABIC_RE) || []).length;
      pLatin += (l.text.match(LATIN_RE) || []).length;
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
      pDir = fallbackDir;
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

  const overlapPct = (a: OCRBBox, b: OCRBBox): number => {
    const ox = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    if (ox <= 0) return 0;
    const minWidth = Math.min(a.x1 - a.x0, b.x1 - b.x0);
    return minWidth > 0 ? ox / minWidth : 0;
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

  // Assign paragraphIndex to words and lines.
  for (const p of paragraphs) {
    for (const l of p.lines) {
      l.paragraphIndex = p.index;
      for (const w of l.words) {
        w.paragraphIndex = p.index;
      }
    }
  }

  // Re-assign sequential global word.index (in provider/emission order).
  for (const w of allWords) {
    w.index = wordIndex++;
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
    ocrVersion,
    logicalOrder: true,
  };
};
