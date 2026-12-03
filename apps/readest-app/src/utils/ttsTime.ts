import { BookProgress } from '@/types/book';
import { getWordCount } from './word';

const ARABIC_WPM = 150;
const ENGLISH_WPM = 165;
const DEFAULT_WORDS_PER_SCANNED_PAGE = 250;

type SectionLike = { loadText?: () => Promise<string | null> };
type BookLike = {
  sections?: SectionLike[];
  primaryLanguage?: string;
  rendition?: { layout?: string };
};

export type OCRWordStats = { pages: number; words: number };

const wordCountCache = new Map<string, number>();
const wordCountInflight = new Map<string, Promise<number>>();

export const getBookWordCount = async (bookKey: string, book: BookLike): Promise<number> => {
  const cached = wordCountCache.get(bookKey);
  if (cached !== undefined) return cached;
  const existing = wordCountInflight.get(bookKey);
  if (existing) return existing;
  const pending = (async () => {
    let total = 0;
    for (const section of book.sections ?? []) {
      if (!section.loadText) continue;
      try {
        total += getWordCount((await section.loadText()) ?? '');
      } catch {}
    }
    wordCountCache.set(bookKey, total);
    wordCountInflight.delete(bookKey);
    return total;
  })();
  wordCountInflight.set(bookKey, pending);
  return pending;
};

export const estimateBookRemainingBaseSec = ({
  book,
  layout,
  progress,
  totalWords,
  ocrStats,
}: {
  book: BookLike | null | undefined;
  layout?: string;
  progress: BookProgress | null;
  totalWords: number | null;
  ocrStats?: OCRWordStats;
}): number | null => {
  const totalMinutes = progress?.timeinfo?.total;
  if (typeof totalMinutes === 'number' && Number.isFinite(totalMinutes) && totalMinutes > 0) {
    return Math.round(totalMinutes * 60);
  }

  const wpm = String(book?.primaryLanguage ?? '')
    .toLowerCase()
    .startsWith('ar')
    ? ARABIC_WPM
    : ENGLISH_WPM;

  if (layout === 'pre-paginated') {
    const totalPages = book?.sections?.length ?? progress?.pageinfo?.total ?? 0;
    const currentPage = progress?.pageinfo?.current ?? 0;
    const remainingPages = Math.max(totalPages - currentPage - 1, 0);
    const avgWords =
      ocrStats && ocrStats.pages > 0
        ? ocrStats.words / ocrStats.pages
        : DEFAULT_WORDS_PER_SCANNED_PAGE;
    return Math.round((remainingPages * avgWords * 60) / wpm);
  }

  if (totalWords !== null && totalWords > 0) {
    const fraction = Math.min(Math.max(progress?.fraction ?? 0, 0), 1);
    return Math.round((totalWords * (1 - fraction) * 60) / wpm);
  }

  return null;
};

const toSeconds = (minutes?: number) => {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return null;
  return Math.round(minutes * 60);
};

const getSafeRate = (rate?: number) => {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return 1;
  return rate;
};

const applyRate = (seconds: number | null, rate: number) => {
  if (seconds === null) return null;
  return Math.max(0, Math.round(seconds / rate));
};

export type TTSTimeEstimate = {
  chapterRemainingSec: number | null;
  bookRemainingSec: number | null;
  finishAtTimestamp: number | null;
};

export const estimateTTSTime = (
  progress: BookProgress | null,
  rate?: number,
  now = Date.now(),
): TTSTimeEstimate => {
  const safeRate = getSafeRate(rate);
  const chapterRemainingBaseSec = toSeconds(progress?.timeinfo?.section);
  const bookRemainingBaseSec = toSeconds(progress?.timeinfo?.total);

  const chapterRemainingSec = applyRate(chapterRemainingBaseSec, safeRate);
  const bookRemainingSec = applyRate(bookRemainingBaseSec, safeRate);

  const finishAtTimestamp =
    bookRemainingSec !== null && bookRemainingSec > 0 ? now + bookRemainingSec * 1000 : null;

  return {
    chapterRemainingSec,
    bookRemainingSec,
    finishAtTimestamp,
  };
};
