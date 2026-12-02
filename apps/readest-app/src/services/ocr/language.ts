// Per-paragraph language planning for OCR (integration plan §3).
//
// There is no per-page single-language assumption and no routine `ara+eng`:
//   arabicFrac ≥ 0.6 → `ara`
//   arabicFrac ≤ 0.2 → `eng`
//   otherwise        → split the paragraph into script runs, one model each.
// `ara+eng` is only ever an explicit user override or a failed split.

import type { LangRun, OCRLanguage, OCRScript, ParagraphLangPlan } from './types';

const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /\p{Script=Latin}/u;
const MARK = /\p{M}/u;

export const ARABIC_FRAC_ARA = 0.6;
export const ARABIC_FRAC_ENG = 0.2;

const scriptOfChar = (char: string): OCRScript | 'mark' => {
  if (ARABIC.test(char)) return 'arabic';
  if (LATIN.test(char)) return 'latin';
  if (MARK.test(char)) return 'mark';
  return 'other';
};

export const scriptOfText = (text: string): OCRScript => {
  let arabic = 0;
  let latin = 0;
  for (const char of text) {
    const script = scriptOfChar(char);
    if (script === 'arabic') arabic++;
    else if (script === 'latin') latin++;
  }
  if (arabic > 0 && latin > 0) return 'mixed';
  if (arabic > 0) return 'arabic';
  if (latin > 0) return 'latin';
  return 'other';
};

export const arabicFrac = (text: string): number => {
  let arabic = 0;
  let letters = 0;
  for (const char of text) {
    const script = scriptOfChar(char);
    if (script === 'arabic') {
      arabic++;
      letters++;
    } else if (script === 'latin') {
      letters++;
    }
  }
  return letters === 0 ? 0 : arabic / letters;
};

export const selectLangForText = (text: string): OCRLanguage =>
  arabicFrac(text) >= ARABIC_FRAC_ARA ? 'ara' : 'eng';

const langForScript = (script: OCRScript): OCRLanguage => (script === 'arabic' ? 'ara' : 'eng');

/** Split text into maximal same-script runs, attaching marks/numbers to neighbours. */
export const splitScriptRuns = (text: string): LangRun[] => {
  const runs: LangRun[] = [];
  let buffer = '';
  let current: OCRScript | null = null;
  const flush = () => {
    if (buffer.length > 0 && current) {
      runs.push({ lang: langForScript(current), text: buffer });
    }
    buffer = '';
  };
  for (const char of text) {
    const script = scriptOfChar(char);
    if (script === 'mark') {
      buffer += char;
      continue;
    }
    const effective: OCRScript = script === 'other' ? (current ?? 'other') : script;
    if (current === null) current = effective;
    if (effective !== current) {
      flush();
      current = effective;
    }
    buffer += char;
  }
  flush();
  // Merge adjacent runs that resolve to the same model.
  const merged: LangRun[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.lang === run.lang) last.text += run.text;
    else merged.push({ ...run });
  }
  return merged;
};

export const planParagraph = (paragraphIndex: number, text: string): ParagraphLangPlan => {
  const frac = arabicFrac(text);
  if (frac >= ARABIC_FRAC_ARA || frac <= ARABIC_FRAC_ENG) {
    const lang: OCRLanguage = frac >= ARABIC_FRAC_ARA ? 'ara' : 'eng';
    return {
      paragraphIndex,
      arabicFrac: frac,
      mode: 'single',
      runs: [{ lang, text }],
    };
  }
  const runs = splitScriptRuns(text);
  return {
    paragraphIndex,
    arabicFrac: frac,
    mode: runs.length > 1 ? 'split' : 'single',
    runs: runs.length > 0 ? runs : [{ lang: selectLangForText(text), text }],
  };
};

export const planParagraphLangs = (
  paragraphs: { index: number; text: string }[],
): ParagraphLangPlan[] => paragraphs.map((p) => planParagraph(p.index, p.text));

export const languagesForPlan = (plans: ParagraphLangPlan[]): OCRLanguage[] => {
  const set = new Set<OCRLanguage>();
  for (const plan of plans) for (const run of plan.runs) set.add(run.lang);
  return [...set];
};
