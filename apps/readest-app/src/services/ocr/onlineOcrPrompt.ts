// Shared online Vision OCR prompt used by GeminiOcrProvider and
// OpenRouterOcrProvider. Supports two modes:
//   - Verbatim: normal body-text transcription only.
//   - With tables & diagrams: additionally narrates tables, mind maps,
//     flowcharts, and labeled diagrams as clean spoken prose.
//
// Output is always TTS-ready: plain paragraphs, zero Markdown,
// zero code fences, zero meta-commentary.

const BASE_INSTRUCTIONS = `You are a high-accuracy OCR engine. Transcribe ALL visible body text from this page image exactly as it appears, preserving natural reading order (right-to-left for Arabic, left-to-right for English).

STRICT RULES:
1. Output ONLY the plain text content — no markdown, no code blocks, no commentary, no labels.
2. Preserve paragraphs with blank lines between them.
3. Skip headers, footers, page numbers, and decorative borders.
4. Preserve word spacing exactly — do not merge or split words.
5. For Arabic: maintain RTL logical reading order, do not reverse characters.
6. For English: maintain LTR reading order.
7. Do not translate, summarize, or interpret — only transcribe verbatim.`;

const TABLE_DIAGRAM_NARRATION = `

TABLES & DIAGRAMS (TTS-READY NARRATION):
When you encounter a table, convert it into clear spoken sentences: read the column headers first, then narrate each row by linking each cell value to its header (for example: "Column A: value, Column B: value"). Do not use pipe characters, Markdown table syntax, or raw cell grids.

When you encounter a mind map, flowchart, or labeled diagram, describe the central topic, branches, sub-branches, arrows, and labeled steps as structured natural spoken paragraphs following the logical hierarchy or flow. Never output Markdown, code fences, arrows (->), bullet lists with dashes or asterisks, or heading markers (#). Use plain sentences only.

TTS-READY OUTPUT RULE: The final output must be clean plain text paragraphs suitable for text-to-speech. Zero Markdown syntax (|, #, *, -), zero code fences, and zero meta-commentary such as "Here is the transcription".`;

export type OnlineOcrPromptConfig = {
  languages: string[];
  includeTableDiagramNarration: boolean;
};

export const buildOnlineOcrPrompt = (config: OnlineOcrPromptConfig): string => {
  const isArabic = config.languages.includes('ara');
  const langLabel = isArabic ? 'Arabic' : 'English';
  const parts = [BASE_INSTRUCTIONS];

  if (config.includeTableDiagramNarration) {
    parts.push(TABLE_DIAGRAM_NARRATION);
  }

  parts.push(`\nAll output must be in ${langLabel}, matching the language of the page content.\nTranscribe the page text now:`);

  return parts.join('\n');
};
