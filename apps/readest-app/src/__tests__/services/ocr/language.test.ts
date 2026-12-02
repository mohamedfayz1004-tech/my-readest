import { describe, expect, it } from 'vitest';
import {
  arabicFrac,
  languagesForPlan,
  planParagraph,
  planParagraphLangs,
  scriptOfText,
  splitScriptRuns,
} from '@/services/ocr/language';

describe('script detection', () => {
  it('detects Arabic, Latin, mixed and other text', () => {
    expect(scriptOfText('مرحبا')).toBe('arabic');
    expect(scriptOfText('hello')).toBe('latin');
    expect(scriptOfText('مرحبا hello')).toBe('mixed');
    expect(scriptOfText('123 456')).toBe('other');
  });

  it('computes the Arabic fraction of letters', () => {
    expect(arabicFrac('مرحبا')).toBe(1);
    expect(arabicFrac('hello')).toBe(0);
    expect(arabicFrac('مرحبا hello world')).toBeCloseTo(1 / 3, 6);
  });
});

describe('per-paragraph language planning', () => {
  it('plans a pure Arabic paragraph as a single ara run', () => {
    const plan = planParagraph(0, 'مرحبا بالعالم كيف حالك');
    expect(plan.mode).toBe('single');
    expect(plan.runs).toHaveLength(1);
    expect(plan.runs[0]!.lang).toBe('ara');
  });

  it('plans a pure English paragraph as a single eng run', () => {
    const plan = planParagraph(0, 'The quick brown fox jumps over the lazy dog');
    expect(plan.mode).toBe('single');
    expect(plan.runs[0]!.lang).toBe('eng');
  });

  it('splits a mixed paragraph by script instead of using ara+eng', () => {
    const plan = planParagraph(0, 'مرحبا hello world');
    expect(plan.mode).toBe('split');
    expect(plan.runs.length).toBeGreaterThan(1);
    expect(plan.runs.map((run) => run.lang)).toEqual(['ara', 'eng']);
    // No run ever carries a combined model.
    for (const run of plan.runs) expect(['ara', 'eng']).toContain(run.lang);
  });

  it('keeps an English paragraph with an Arabic phrase split by script', () => {
    const plan = planParagraph(0, 'The word مرحبا means hello');
    expect(plan.mode).toBe('split');
    expect(plan.runs.some((run) => run.lang === 'ara')).toBe(true);
    expect(plan.runs.some((run) => run.lang === 'eng')).toBe(true);
  });

  it('keeps Latin numbers and dates in a Latin paragraph', () => {
    const plan = planParagraph(0, 'Version 2024-01-02 build 5');
    expect(plan.runs.every((run) => run.lang === 'eng')).toBe(true);
  });

  it('attaches Arabic-Indic digits to an Arabic run', () => {
    const plan = planParagraph(0, 'مرحبا ١٢٣');
    expect(plan.mode).toBe('single');
    expect(plan.runs[0]!.lang).toBe('ara');
  });

  it('plans a set of paragraphs and reports the union of languages', () => {
    const plans = planParagraphLangs([
      { index: 0, text: 'مرحبا بالعالم' },
      { index: 1, text: 'A plain English sentence.' },
    ]);
    expect(languagesForPlan(plans)).toEqual(['ara', 'eng']);
  });
});

describe('script run splitting', () => {
  it('attaches combining marks to the current run', () => {
    const runs = splitScriptRuns('مُحَمَّد hello');
    expect(runs[0]!.lang).toBe('ara');
    expect(runs[0]!.text).toContain('مُحَمَّد');
    expect(runs[1]!.lang).toBe('eng');
  });

  it('merges adjacent runs of the same model', () => {
    const runs = splitScriptRuns('one two مرحبا three');
    expect(runs.map((run) => run.lang)).toEqual(['eng', 'ara', 'eng']);
  });
});