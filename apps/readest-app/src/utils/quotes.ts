import { HIGHLIGHT_COLOR_HEX } from '@/services/constants';
import type { Book, BookNote, HighlightColor } from '@/types/book';

export interface Quote {
  id: string;
  cfi: string;
  text: string;
  note: string;
  color?: HighlightColor;
  page?: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuoteBook {
  hash: string;
  title: string;
  author: string;
  coverImageUrl?: string | null;
  coverHash?: string | null;
  quotes: Quote[];
  latestAt: number;
}

export interface QuoteBookInput {
  book: Book;
  annotations: BookNote[];
}

export const isQuoteNote = (note: BookNote): boolean =>
  note.type === 'annotation' && !note.deletedAt && !!note.text?.trim();

export const quoteColorHex = (color?: HighlightColor): string | undefined => {
  if (!color) return undefined;
  if (color.startsWith('#')) return color;
  return HIGHLIGHT_COLOR_HEX[color as keyof typeof HIGHLIGHT_COLOR_HEX];
};

const toQuote = (note: BookNote): Quote => ({
  id: note.id,
  cfi: note.cfi,
  text: note.text?.trim() ?? '',
  note: note.note?.trim() ?? '',
  color: note.color,
  page: note.page,
  createdAt: note.createdAt,
  updatedAt: note.updatedAt,
});

export const groupQuotesByBook = (inputs: QuoteBookInput[]): QuoteBook[] => {
  const books: QuoteBook[] = [];
  for (const { book, annotations } of inputs) {
    if (book.deletedAt) continue;
    const quotes = annotations
      .filter(isQuoteNote)
      .map(toQuote)
      .sort((a, b) => b.createdAt - a.createdAt);
    if (quotes.length === 0) continue;
    books.push({
      hash: book.hash,
      title: book.title,
      author: book.author,
      coverImageUrl: book.metadata?.coverImageUrl ?? book.coverImageUrl,
      coverHash: book.coverHash,
      quotes,
      latestAt: quotes[0]!.createdAt,
    });
  }
  return books.sort((a, b) => b.latestAt - a.latestAt);
};

export const filterQuoteBooks = (books: QuoteBook[], query: string): QuoteBook[] => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return books;
  const bookMatches = (book: QuoteBook) =>
    book.title.toLocaleLowerCase().includes(needle) ||
    book.author.toLocaleLowerCase().includes(needle);
  return books
    .map((book) => ({
      ...book,
      quotes: bookMatches(book)
        ? book.quotes
        : book.quotes.filter(
            (quote) =>
              quote.text.toLocaleLowerCase().includes(needle) ||
              quote.note.toLocaleLowerCase().includes(needle),
          ),
    }))
    .filter((book) => book.quotes.length > 0);
};

export const quoteReaderQuery = (cfi: string): string => `cfi=${encodeURIComponent(cfi)}`;

export const formatQuoteDate = (timestamp: number, locale?: string): string => {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(timestamp);
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
};
