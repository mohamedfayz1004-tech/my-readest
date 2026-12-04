import { describe, it, expect } from 'vitest';
import { buildOnlineOcrPrompt } from '@/services/ocr/onlineOcrPrompt';

describe('buildOnlineOcrPrompt', () => {
  it('includes table and mind map narration instructions when enabled', () => {
    const prompt = buildOnlineOcrPrompt({
      languages: ['eng'],
      includeTableDiagramNarration: true,
    });

    expect(prompt).toContain('TABLES & DIAGRAMS');
    expect(prompt).toContain('column headers');
    expect(prompt).toContain('mind map');
    expect(prompt).toContain('flowchart');
    expect(prompt).toContain('labeled diagram');
    expect(prompt).toContain('TTS-READY OUTPUT RULE');
    expect(prompt).toContain('Zero Markdown syntax');
    expect(prompt).not.toContain('```');
    expect(prompt).toContain('meta-commentary');
  });

  it('omits table and mind map narration instructions when disabled', () => {
    const prompt = buildOnlineOcrPrompt({
      languages: ['eng'],
      includeTableDiagramNarration: false,
    });

    expect(prompt).not.toContain('TABLES & DIAGRAMS');
    expect(prompt).not.toContain('column headers');
    expect(prompt).not.toContain('mind map');
    expect(prompt).not.toContain('flowchart');
    expect(prompt).not.toContain('labeled diagram');
    expect(prompt).toContain('STRICT RULES');
    expect(prompt).toContain('Transcribe the page text now:');
  });

  it('includes Arabic language label for Arabic pages', () => {
    const prompt = buildOnlineOcrPrompt({
      languages: ['ara'],
      includeTableDiagramNarration: true,
    });

    expect(prompt).toContain('Arabic');
  });

  it('includes English language label for English pages', () => {
    const prompt = buildOnlineOcrPrompt({
      languages: ['eng'],
      includeTableDiagramNarration: true,
    });

    expect(prompt).toContain('English');
  });

  it('defaults includeTableDiagramNarration to true', () => {
    const promptWithTrue = buildOnlineOcrPrompt({
      languages: ['eng'],
      includeTableDiagramNarration: true,
    });
    const promptDefault = buildOnlineOcrPrompt({
      languages: ['eng'],
      includeTableDiagramNarration: true,
    });

    expect(promptDefault).toEqual(promptWithTrue);
    expect(promptDefault).toContain('TABLES & DIAGRAMS');
  });
});
