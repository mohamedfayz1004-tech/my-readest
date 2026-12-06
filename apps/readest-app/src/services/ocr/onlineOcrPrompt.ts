// Shared online Vision OCR prompt used by GeminiOcrProvider and
// OpenRouterOcrProvider. Supports two modes:
//   - Verbatim: normal body-text transcription only.
//   - With tables & diagrams: additionally narrates tables, mind maps,
//     flowcharts, and labeled diagrams as clean spoken prose.
//
// Output is a strict JSON object:
//   { "blocks": [ { "text": "...", "box": [ymin, xmin, ymax, xmax] } ] }
// Box values are integers 0-1000 normalized to page height/width:
//   [ymin, xmin, ymax, xmax] where 0 = top/left edge, 1000 = bottom/right edge.

const BASE_INSTRUCTIONS = `You are a high-accuracy OCR engine. Transcribe ALL visible body text from this page image exactly as it appears, preserving natural reading order (right-to-left for Arabic, left-to-right for English).

STRICT RULES:
1. Output ONLY a strict JSON object — no markdown, no code fences, no commentary, no labels.
2. The JSON must be exactly: { "blocks": [ { "text": "...", "box": [ymin, xmin, ymax, xmax] } ] }
3. Each block is one text line. box values are integers 0-1000: [ymin, xmin, ymax, xmax] normalized to page height/width.
4. Preserve word spacing exactly — do not merge or split words.
5. Skip headers, footers, page numbers, and decorative borders.
6. For Arabic: maintain RTL logical reading order, do not reverse characters.
7. For English: maintain LTR reading order.
8. Do not translate, summarize, or interpret — only transcribe verbatim.`;

const TABLE_DIAGRAM_NARRATION = `

TABLES & DIAGRAMS (TTS-READY NARRATION):
When you encounter a table, convert it into clear spoken sentences as separate blocks: read column headers first, then narrate each row linking each cell value to its header.
When you encounter a mind map, flowchart, or labeled diagram, describe the central topic, branches, arrows, and labeled steps as structured natural spoken blocks following the logical hierarchy or flow.
Each block must have its own box [ymin, xmin, ymax, xmax].
TTS-READY OUTPUT RULE: Zero Markdown syntax (|, #, *, -), zero code fences, and zero meta-commentary such as "Here is the transcription".`;

export type OnlineOcrPromptConfig = {
  languages: string[];
  includeTableDiagramNarration: boolean;
};

export const buildOnlineOcrPrompt = (config: OnlineOcrPromptConfig): string => {
  const hasArabic = config.languages.includes('ara');
  const hasEnglish = config.languages.includes('eng');
  const parts = [BASE_INSTRUCTIONS];

  if (config.includeTableDiagramNarration) {
    parts.push(TABLE_DIAGRAM_NARRATION);
  }

  let langInstruction: string;
  if (hasArabic && hasEnglish) {
    langInstruction =
      '\nOutput language: preserve each line\'s original language — Arabic lines stay Arabic, English lines stay English. Never translate. Do not convert Arabic to English or vice versa. Preserve any embedded Latin terms within Arabic lines as-is, and any embedded Arabic within English lines as-is.\n';
  } else if (hasArabic) {
    langInstruction =
      '\nOutput language: Arabic. Preserve any embedded Latin/English terms within Arabic lines as-is — never translate them to Arabic. Do not translate any content.\n';
  } else {
    langInstruction =
      '\nOutput language: English. Preserve any embedded Arabic terms within English lines as-is — never translate them to English. Do not translate any content.\n';
  }

  parts.push(langInstruction);
  parts.push('Return the JSON object now:');

  return parts.join('\n');
};
