// Pure engine-name helpers extracted from version strings and live provider state.
//
// Engine names are recognized case-insensitively from strings like
//   "Gemini:gemini-3.5-flash-lite", "Cached:Gemini:gemini-3.5-flash-lite",
//   "Groq:groq-whisper-large-v3", "Mistral:pixtral-12b",
//   "PaddleOCR:paddleocr-onnx-v5-rtl2", "OpenRouter:...".
// Repeated leading "Cached:" prefixes are stripped before matching.

export type OcrEngineName = 'Cached' | 'Gemini' | 'OpenRouter' | 'Groq' | 'Mistral' | 'PaddleOCR';

const ENGINE_PREFIXES: Array<[string, OcrEngineName]> = [
  ['gemini', 'Gemini'],
  ['openrouter', 'OpenRouter'],
  ['groq', 'Groq'],
  ['mistral', 'Mistral'],
  ['paddle', 'PaddleOCR'],
];

const CACHED_PREFIX = 'Cached:';

/** Strip repeated leading `Cached:` prefixes, then match the leading engine
 * token case-insensitively. Returns null when no known engine prefix matches. */
export const extractOcrEngine = (version?: string | null): OcrEngineName | null => {
  if (!version) return null;
  let v = version;
  while (v.startsWith(CACHED_PREFIX)) v = v.slice(CACHED_PREFIX.length);
  const lower = v.toLowerCase();
  for (const [prefix, name] of ENGINE_PREFIXES) {
    if (lower.startsWith(prefix)) return name;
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

/** True for engines that make online API calls (require network). */
export const isOnlineOcrEngine = (engineOrVersion: string | OcrEngineName | null): boolean => {
  if (!engineOrVersion) return false;
  const engine =
    typeof engineOrVersion === 'string' ? extractOcrEngine(engineOrVersion) : engineOrVersion;
  return (
    engine === 'Gemini' || engine === 'OpenRouter' || engine === 'Groq' || engine === 'Mistral'
  );
};
