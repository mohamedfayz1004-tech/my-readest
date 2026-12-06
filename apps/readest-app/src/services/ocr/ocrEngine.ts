// Pure engine-name helpers extracted from version strings and live provider state.
//
// Engine names are recognized case-insensitively from strings like
//   "Gemini:gemini-3.5-flash-lite", "Cached:Gemini:gemini-3.5-flash-lite",
//   "Groq:groq-whisper-large-v3", "Mistral:pixtral-12b",
//   "PaddleOCR:paddleocr-onnx-v5-rtl2", "OpenRouter:...".
// Repeated leading "Cached:" prefixes (any case, optional whitespace) are stripped
// before matching. A bare "Cached" (no engine suffix) returns null — it is not
// an engine name, only a cache marker that must be stripped before engine matching.

export type OcrEngineName = 'Cached' | 'Gemini' | 'OpenRouter' | 'Groq' | 'Mistral' | 'PaddleOCR';

const CACHED_PREFIX_RE = /^(?:\s*cached\s*:\s*)+/i;

// Engine prefix + token boundary: the prefix must be followed by ':', '-', or
// end-of-string (case-insensitive). This prevents matching words that merely
// start with a prefix (e.g. "geminish:v1" -> null).
const ENGINE_PREFIXES: Array<[RegExp, OcrEngineName]> = [
  [/^gemini([:\-]|$)/i, 'Gemini'],
  [/^openrouter([:\-]|$)/i, 'OpenRouter'],
  [/^groq([:\-]|$)/i, 'Groq'],
  [/^mistral([:\-]|$)/i, 'Mistral'],
  [/^pixtral([:\-]|$)/i, 'Mistral'],
  [/^paddleocr([:\-]|$)/i, 'PaddleOCR'],
  [/^paddle([:\-]|$)/i, 'PaddleOCR'],
];

/** Strip repeated leading `Cached:` prefixes (case-insensitive, optional
 * whitespace), then match the leading engine token case-insensitively with a
 * token boundary. Returns null when no known engine prefix matches. A bare
 * "Cached" returns null — it is never an engine name. */
export const extractOcrEngine = (version?: string | null): OcrEngineName | null => {
  if (!version) return null;
  let v = version.replace(CACHED_PREFIX_RE, '');
  if (!v) return null; // bare "Cached" -> null
  const lower = v.toLowerCase();
  for (const [pattern, name] of ENGINE_PREFIXES) {
    if (pattern.test(lower)) return name;
  }
  return null;
};

/** Resolve the engine that produced a page result, preferring the embedded
 * `ocrVersion` (authoritative, survives cache round-trips) over the racy
 * `provider.getLastEngine()` live value. Returns null when neither is
 * available. */
export const resolveOcrEngine = (
  pageResult: { ocrVersion?: string | null } | null | undefined,
  liveEngine: OcrEngineName | null,
): OcrEngineName | null => {
  if (pageResult?.ocrVersion) {
    const extracted = extractOcrEngine(pageResult.ocrVersion);
    if (extracted) return extracted;
  }
  return liveEngine ?? null;
};

/** True for engines that make online API calls (require network).
 * Accepts engine names, version strings (e.g. 'Cached:Gemini:...'), null, or undefined. */
export const isOnlineOcrEngine = (engineOrVersion: string | OcrEngineName | null): boolean => {
  if (!engineOrVersion) return false;
  const engine =
    typeof engineOrVersion === 'string' ? extractOcrEngine(engineOrVersion) : engineOrVersion;
  return (
    engine === 'Gemini' || engine === 'OpenRouter' || engine === 'Groq' || engine === 'Mistral'
  );
};
