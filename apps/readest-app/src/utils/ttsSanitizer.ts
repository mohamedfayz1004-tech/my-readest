// Pre-TTS text sanitizer: strips noisy artifacts that sound bad read aloud.
// Non-destructive to the DOM — only transforms the plain-text string.

// Bracketed footnote / citation numbers like [12], [1-3], [42a]
const FOOTNOTE_RE = /\[\s*\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?\s*\]/g;
// Raw URLs: http://..., https://..., ftp://...
const URL_RE = /\bhttps?:\/\/[^\s<>"'()]+/g;
// Repeated divider symbols: ___, ***, --- (3+ repeats)
const DIVIDER_RE = /([_*\-])\1{2,}/g;

export const sanitizeTTSText = (text: string): string => {
  return text
    .replace(FOOTNOTE_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(DIVIDER_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};
