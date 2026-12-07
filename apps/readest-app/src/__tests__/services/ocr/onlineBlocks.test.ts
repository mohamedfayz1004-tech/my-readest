import { describe, expect, it } from 'vitest';
import {
  parseOnlineJsonBlocks,
  detectTokenScript,
  detectLineScriptDir,
  sliceLineWords,
  buildOnlinePageResult,
  type OnlineBlock,
} from '@/services/ocr/onlineBlocks';

describe('parseOnlineJsonBlocks', () => {
  it('parses fenced JSON with CRLF and surrounding prose', () => {
    const crlf = String.fromCharCode(13, 10);
    const raw =
      'Here is the output:' +
      crlf +
      '```json' +
      crlf +
      '{"blocks":[{"text":"Hello","box":[100,200,200,400]}]}' +
      crlf +
      '```' +
      crlf +
      'Done.';
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe('Hello');
    expect(blocks[0]!.box).toEqual([100, 200, 200, 400]);
  });

  it('accepts pages[0].blocks', () => {
    const raw = JSON.stringify({
      pages: [{ blocks: [{ text: 'Page one', box: [0, 0, 100, 100] }] }],
    });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe('Page one');
  });

  it('accepts top-level lines array', () => {
    const raw = JSON.stringify({ lines: [{ text: 'Line one', box: [10, 10, 50, 50] }] });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe('Line one');
  });

  it('accepts top-level array', () => {
    const raw = JSON.stringify([
      { text: 'A', box: [0, 0, 10, 10] },
      { text: 'B', box: [10, 10, 20, 20] },
    ]);
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(2);
  });

  it('normalizes text and drops empty blocks', () => {
    const raw = JSON.stringify({
      blocks: [
        { text: '  Hello   World  ', box: [0, 0, 100, 100] },
        { text: '', box: [0, 0, 10, 10] },
        { content: 'Only content field', box: [0, 0, 10, 10] },
      ],
    });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.text).toBe('Hello World');
    expect(blocks[1]!.text).toBe('Only content field');
  });

  it('keeps box null when missing or not 4 finite numbers (never [0,0,1000,1000])', () => {
    const raw = JSON.stringify({
      blocks: [
        { text: 'No box', box: null },
        { text: 'Bad box', box: [1, 2] },
        { text: 'Good box', box: [0, 0, 100, 100] },
      ],
    });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]!.box).toBeNull();
    expect(blocks[1]!.box).toBeNull();
    expect(blocks[2]!.box).toEqual([0, 0, 100, 100]);
    // Verify none are [0,0,1000,1000]
    for (const b of blocks) {
      expect(b.box).not.toEqual([0, 0, 1000, 1000]);
    }
  });

  it('reads box from b.bbox and b.box_2d aliases', () => {
    const raw = JSON.stringify({
      blocks: [
        { text: 'A', bbox: [0, 0, 10, 10] },
        { text: 'B', box_2d: [10, 10, 20, 20] },
      ],
    });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks[0]!.box).toEqual([0, 0, 10, 10]);
    expect(blocks[1]!.box).toEqual([10, 10, 20, 20]);
  });

  it('accepts top-level { "text": "..." } object (plain-text fallback)', () => {
    const raw = JSON.stringify({ text: 'سطر أول\nسطر ثاني' });
    const blocks = parseOnlineJsonBlocks(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe('سطر أول\nسطر ثاني');
    expect(blocks[0]!.box).toBeNull();
  });
});

describe('detectTokenScript', () => {
  it('Arabic token -> rtl', () => {
    expect(detectTokenScript('مرحبا')).toBe('rtl');
  });
  it('Latin token -> ltr', () => {
    expect(detectTokenScript('Hello')).toBe('ltr');
  });
  it('Digits only -> neutral', () => {
    expect(detectTokenScript('123')).toBe('neutral');
  });
  it('Punctuation only -> neutral', () => {
    expect(detectTokenScript('،؛')).toBe('neutral');
  });
});

describe('detectLineScriptDir', () => {
  it('Arabic majority -> rtl/arabic', () => {
    expect(detectLineScriptDir('مرحبا بالعربية', 'ltr')).toEqual({ script: 'arabic', dir: 'rtl' });
  });
  it('Latin majority -> ltr/latin', () => {
    expect(detectLineScriptDir('Hello World', 'rtl')).toEqual({ script: 'latin', dir: 'ltr' });
  });
  it('No letters -> fallbackDir / other', () => {
    expect(detectLineScriptDir('123 ،؛', 'ltr')).toEqual({ script: 'other', dir: 'ltr' });
    expect(detectLineScriptDir('123 ،؛', 'rtl')).toEqual({ script: 'other', dir: 'rtl' });
  });
  it('Substantial mix -> mixed with majority dir', () => {
    // Equal Arabic and Latin letters -> mixed, dir by which is >= (Arabic wins tie)
    expect(detectLineScriptDir('مرحبا Hello', 'ltr')).toEqual({ script: 'mixed', dir: 'rtl' });
  });
});

describe('sliceLineWords', () => {
  it('RTL Arabic line: logical order preserved, first word rightmost', () => {
    const words = sliceLineWords('ومن شرط العامل', { x0: 0, y0: 0, x1: 1000, y1: 50 }, 'rtl');
    expect(words.map((w) => w.text)).toEqual(['ومن', 'شرط', 'العامل']);
    // First word (ومن) is rightmost (largest x0)
    expect(words[0]!.bbox.x0).toBeGreaterThan(words[1]!.bbox.x0);
    expect(words[1]!.bbox.x0).toBeGreaterThan(words[2]!.bbox.x0);
    // All words are rtl/arabic
    for (const w of words) {
      expect(w.dir).toBe('rtl');
      expect(w.script).toBe('arabic');
    }
    // Longer word gets wider box: 'العامل' (7 chars) > 'ومن' (3 chars)
    const w0 = words[0]!;
    const w2 = words[2]!;
    expect(w2.bbox.x1 - w2.bbox.x0).toBeGreaterThan(w0.bbox.x1 - w0.bbox.x0);
  });

  it('English line with ara in languages: detected ltr, Winner leftmost', () => {
    const words = sliceLineWords(
      'Winner Reader OCR test',
      { x0: 0, y0: 0, x1: 1000, y1: 50 },
      'ltr',
    );
    expect(words.map((w) => w.text)).toEqual(['Winner', 'Reader', 'OCR', 'test']);
    expect(words[0]!.bbox.x0).toBeLessThan(words[words.length - 1]!.bbox.x0);
    // Winner is leftmost
    expect(words[0]!.bbox.x0).toBe(0);
    for (const w of words) {
      expect(w.dir).toBe('ltr');
      expect(w.script).toBe('latin');
    }
  });

  it('Mixed RTL line: LTR run intact between Arabic tokens', () => {
    const words = sliceLineWords(
      'قرأت كتاب Winner Reader اليوم',
      { x0: 0, y0: 0, x1: 1000, y1: 50 },
      'rtl',
    );
    const texts = words.map((w) => w.text);
    expect(texts).toEqual(['قرأت', 'كتاب', 'Winner', 'Reader', 'اليوم']);
    // 'Winner' left of 'Reader' (LTR run intact)
    const wWinner = words.find((w) => w.text === 'Winner')!;
    const wReader = words.find((w) => w.text === 'Reader')!;
    expect(wWinner.bbox.x0).toBeLessThan(wReader.bbox.x0);
    expect(wWinner.dir).toBe('ltr');
    expect(wWinner.script).toBe('latin');
    expect(wReader.dir).toBe('ltr');
    expect(wReader.script).toBe('latin');
    // The LTR run sits between 'كتاب' (right) and 'اليوم' (left)
    const wKtab = words.find((w) => w.text === 'كتاب')!;
    const wAlyoum = words.find((w) => w.text === 'اليوم')!;
    expect(wKtab.bbox.x0).toBeGreaterThan(wWinner.bbox.x0);
    expect(wAlyoum.bbox.x0).toBeLessThan(wReader.bbox.x0);
    // Arabic words are rtl/arabic
    for (const w of words) {
      if (w.text === 'Winner' || w.text === 'Reader') continue;
      expect(w.dir).toBe('rtl');
      expect(w.script).toBe('arabic');
    }
  });

  it('Digits attach to preceding run', () => {
    const words = sliceLineWords('page 42 bottom', { x0: 0, y0: 0, x1: 1000, y1: 50 }, 'ltr');
    const texts = words.map((w) => w.text);
    expect(texts).toEqual(['page', '42', 'bottom']);
    // '42' is neutral, attaches to 'page' run (ltr)
    expect(words[1]!.dir).toBe('ltr');
    expect(words[1]!.script).toBe('other');
  });

  it('Never re-sorts tokens by x0', () => {
    // Even though tokens are listed in logical order, x0 positions should follow
    // that order for LTR, not be re-sorted.
    const words = sliceLineWords('Alpha Beta Gamma', { x0: 0, y0: 0, x1: 1000, y1: 50 }, 'ltr');
    for (let i = 1; i < words.length; i++) {
      expect(words[i]!.bbox.x0).toBeGreaterThanOrEqual(words[i - 1]!.bbox.x0);
    }
  });
});

describe('buildOnlinePageResult', () => {
  const baseBlock = (text: string, box?: [number, number, number, number]): OnlineBlock => ({
    text,
    box: box ?? null,
  });

  it('missing box -> compact band below cursorY, not full-page box', () => {
    const result = buildOnlinePageResult({
      blocks: [baseBlock('Line one'), baseBlock('Line two')],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'OpenRouter:test-model',
    });
    expect(result.logicalOrder).toBe(true);
    expect(result.ocrVersion).toBe('OpenRouter:test-model');
    // First line's box is NOT [0,0,1000,1000]
    expect(result.lines[0]!.bbox).not.toEqual({ x0: 0, y0: 0, x1: 1000, y1: 1400 });
    // Second line starts below first (cursorY advanced)
    expect(result.lines[1]!.bbox.y0).toBeGreaterThan(result.lines[0]!.bbox.y1);
  });

  it('paragraph split on vertical gap', () => {
    const result = buildOnlinePageResult({
      blocks: [
        baseBlock('Heading', [0, 0, 200, 50]),
        baseBlock('Body paragraph text here', [0, 200, 800, 250]), // large gap
      ],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'OpenRouter:test',
    });
    expect(result.paragraphs).toHaveLength(2);
  });

  it('paragraph split on dir change (English heading vs Arabic body)', () => {
    const result = buildOnlinePageResult({
      blocks: [
        baseBlock('Chapter Title', [0, 0, 400, 50]),
        baseBlock('نص عربي هنا', [0, 100, 600, 150]),
      ],
      languages: ['ara', 'eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'OpenRouter:test',
    });
    expect(result.paragraphs).toHaveLength(2);
    expect(result.paragraphs[0]!.dir).toBe('ltr');
    expect(result.paragraphs[1]!.dir).toBe('rtl');
  });

  it('ocrVersion uses real configured model for Gemini/Groq/Mistral', () => {
    const r1 = buildOnlinePageResult({
      blocks: [baseBlock('Hello', [0, 0, 100, 50])],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: true,
      ocrVersion: 'Gemini:custom-model',
    });
    expect(r1.ocrVersion).toBe('Gemini:custom-model');

    const r2 = buildOnlinePageResult({
      blocks: [baseBlock('Hello', [0, 0, 100, 50])],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'Groq:groq-model',
    });
    expect(r2.ocrVersion).toBe('Groq:groq-model');

    const r3 = buildOnlinePageResult({
      blocks: [baseBlock('Hello', [0, 0, 100, 50])],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'Mistral:mistral-model',
    });
    expect(r3.ocrVersion).toBe('Mistral:mistral-model');
  });

  it('consecutive missing boxes advance Y for each line', () => {
    const result = buildOnlinePageResult({
      blocks: [baseBlock('A', undefined), baseBlock('B', undefined), baseBlock('C', undefined)],
      languages: ['eng'],
      width: 1000,
      height: 1400,
      forcePermille: false,
      ocrVersion: 'OpenRouter:test',
    });
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]!.bbox.y1).toBeLessThan(result.lines[1]!.bbox.y0);
    expect(result.lines[1]!.bbox.y1).toBeLessThan(result.lines[2]!.bbox.y0);
    // None cover the full page
    for (const line of result.lines) {
      expect(line.bbox.x1 - line.bbox.x0).toBeLessThan(1000);
      expect(line.bbox.y1 - line.bbox.y0).toBeLessThan(1400);
    }
  });

  it('fenced JSON with \\r\\n integrates end-to-end', () => {
    const raw = '```json\r\n{"blocks":[{"text":"مرحبا بالعالم","box":[100,50,200,900]}]}\r\n```';
    const blocks = parseOnlineJsonBlocks(raw);
    const result = buildOnlinePageResult({
      blocks,
      languages: ['ara'],
      width: 1000,
      height: 1400,
      forcePermille: true,
      ocrVersion: 'Gemini:gemini-3.5-flash-lite',
    });
    expect(result.lines[0]!.text).toBe('مرحبا بالعالم');
    expect(result.logicalOrder).toBe(true);
  });

  describe('Y-band reading-order normalization', () => {
    it('Arabic same-band split heading emitted LEFT-first -> RTL coalesced', () => {
      const blocks = [
        { text: 'الثاني', box: [100, 100, 140, 420] as [number, number, number, number] },
        { text: 'الجزء', box: [100, 500, 140, 800] as [number, number, number, number] },
      ];
      const result = buildOnlinePageResult({
        blocks,
        languages: ['ara'],
        width: 1000,
        height: 1400,
        forcePermille: true,
        ocrVersion: 'Gemini:test',
      });
      expect(result.text).toBe('الجزء الثاني');
      expect(result.lines).toHaveLength(1);
      expect(result.lines[0]!.words.map((w) => w.text)).toEqual(['الجزء', 'الثاني']);
      expect(result.lines[0]!.words[0]!.bbox.x0).toBeGreaterThan(
        result.lines[0]!.words[1]!.bbox.x0,
      );
    });

    it('English same-band blocks emitted RIGHT-first -> LTR reading order', () => {
      const blocks = [
        { text: 'right', box: [100, 500, 140, 800] as [number, number, number, number] },
        { text: 'left', box: [100, 100, 140, 420] as [number, number, number, number] },
      ];
      const result = buildOnlinePageResult({
        blocks,
        languages: ['eng'],
        width: 1000,
        height: 1400,
        forcePermille: true,
        ocrVersion: 'OpenRouter:test',
      });
      expect(result.text).toBe('left right');
      expect(result.lines).toHaveLength(1);
      expect(result.lines[0]!.words.map((w) => w.text)).toEqual(['left', 'right']);
    });

    it('Blocks emitted out of top-to-bottom Y order -> lines ordered top-to-bottom', () => {
      const blocks = [
        { text: 'Bottom', box: [100, 700, 400, 800] as [number, number, number, number] },
        { text: 'Top', box: [100, 100, 400, 200] as [number, number, number, number] },
      ];
      const result = buildOnlinePageResult({
        blocks,
        languages: ['eng'],
        width: 1000,
        height: 1400,
        forcePermille: true,
        ocrVersion: 'OpenRouter:test',
      });
      expect(result.lines).toHaveLength(2);
      expect(result.lines[0]!.text).toBe('Top');
      expect(result.lines[1]!.text).toBe('Bottom');
      expect(result.lines[0]!.bbox.y0).toBeLessThan(result.lines[1]!.bbox.y0);
    });

    it('Blocks with missing/null box keep original emission order', () => {
      const blocks = [
        { text: 'First', box: null },
        { text: 'Second', box: null },
      ];
      const result = buildOnlinePageResult({
        blocks,
        languages: ['eng'],
        width: 1000,
        height: 1400,
        forcePermille: false,
        ocrVersion: 'OpenRouter:test',
      });
      expect(result.lines).toHaveLength(2);
      expect(result.lines[0]!.text).toBe('First');
      expect(result.lines[1]!.text).toBe('Second');
    });
  });
});
