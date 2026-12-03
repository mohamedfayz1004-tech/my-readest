import { describe, expect, it } from 'vitest';
import type { Book, BookNote } from '@/types/book';
import {
  filterQuoteBooks,
  groupQuotesByBook,
  isQuoteNote,
  quoteColorHex,
  quoteReaderQuery,
} from '@/utils/quotes';
import { titleOrFilename } from '@/utils/book';

const book = (hash: string, title: string, author = 'Author'): Book =>
  ({ hash, title, author, format: 'EPUB' }) as Book;

const note = (overrides: Partial<BookNote>): BookNote =>
  ({
    id: overrides.id ?? 'n1',
    type: 'annotation',
    cfi: overrides.cfi ?? 'epubcfi(/6/4!/4/10)',
    text: overrides.text ?? 'A quote',
    note: overrides.note ?? '',
    color: overrides.color ?? 'yellow',
    createdAt: overrides.createdAt ?? 100,
    updatedAt: overrides.updatedAt ?? 100,
    deletedAt: overrides.deletedAt,
  }) as BookNote;

describe('quotes library data', () => {
  it('groups quotes by book and drops deleted notes and empty books', () => {
    const books = groupQuotesByBook([
      {
        book: book('a', 'Arabic Book'),
        annotations: [
          note({ id: 'a1', text: 'مرحبا', createdAt: 10 }),
          note({ id: 'a2', text: 'deleted', deletedAt: 20 }),
        ],
      },
      { book: book('b', 'Empty'), annotations: [] },
      {
        book: book('c', 'English Book'),
        annotations: [note({ id: 'c1', text: 'Hello', createdAt: 30 })],
      },
    ]);

    expect(books.map((entry) => entry.hash)).toEqual(['c', 'a']);
    expect(books[0]!.quotes.map((quote) => quote.id)).toEqual(['c1']);
    expect(books[1]!.quotes.map((quote) => quote.id)).toEqual(['a1']);
  });

  it('sorts quotes newest first within a book', () => {
    const [entry] = groupQuotesByBook([
      {
        book: book('a', 'Book'),
        annotations: [
          note({ id: 'old', createdAt: 1 }),
          note({ id: 'new', createdAt: 9 }),
          note({ id: 'mid', createdAt: 5 }),
        ],
      },
    ]);
    expect(entry!.quotes.map((quote) => quote.id)).toEqual(['new', 'mid', 'old']);
    expect(entry!.latestAt).toBe(9);
  });

  it('filters Arabic and English queries across text, notes and titles', () => {
    const books = groupQuotesByBook([
      {
        book: book('a', 'كتاب الفقه'),
        annotations: [
          note({ id: 'a1', text: 'الفقهميسر', note: 'ملاحظة' }),
          note({ id: 'a2', text: 'نص آخر' }),
        ],
      },
      {
        book: book('b', 'English Book'),
        annotations: [note({ id: 'b1', text: 'A gentle quote', note: 'remember this' })],
      },
    ]);

    expect(filterQuoteBooks(books, 'فقه').map((entry) => entry.hash)).toEqual(['a']);
    expect(filterQuoteBooks(books, 'ملاحظة').map((entry) => entry.hash)).toEqual(['a']);
    expect(filterQuoteBooks(books, 'gentle').map((entry) => entry.hash)).toEqual(['b']);
    expect(filterQuoteBooks(books, 'English').map((entry) => entry.hash)).toEqual(['b']);
    expect(filterQuoteBooks(books, 'nothing')).toEqual([]);
  });

  it('builds an exact reader query for a quote CFI', () => {
    expect(quoteReaderQuery('epubcfi(/6/4!/4/10)')).toBe(
      `cfi=${encodeURIComponent('epubcfi(/6/4!/4/10)')}`,
    );
  });

  it('recognizes quote notes and resolves highlight colors', () => {
    expect(isQuoteNote(note({ id: 'x' }))).toBe(true);
    expect(isQuoteNote(note({ id: 'x', deletedAt: 1 }))).toBe(false);
    expect(isQuoteNote(note({ id: 'x', text: '   ' }))).toBe(false);
    expect(quoteColorHex('yellow')).toBe('#facc15');
    expect(quoteColorHex('#123456')).toBe('#123456');
    expect(quoteColorHex(undefined)).toBeUndefined();
  });

  describe('titleOrFilename', () => {
    it('returns the real title when present', () => {
      expect(titleOrFilename(book('a', 'الكتاب', 'Author'))).toBe('الكتاب');
      expect(titleOrFilename(book('b', 'English Book', 'Author'))).toBe('English Book');
    });

    it('falls back to filename stem when title is blank', () => {
      const pdf = book('c', '', 'Author') as Book;
      pdf.originalFilename = 'Full English Book.pdf';
      expect(titleOrFilename(pdf)).toBe('Full English Book');

      const noExt = book('d', '   ', 'Author') as Book;
      noExt.originalFilename = 'Arabic Book.v2.pdf';
      expect(titleOrFilename(noExt)).toBe('Arabic Book.v2');

      const nothing = book('e', null as unknown as string, 'Author') as Book;
      expect(titleOrFilename(nothing)).toBe('');
    });
  });

  describe('groupQuotesByBook cover resolution', () => {
    it('carries resolved coverImageUrl and coverHash into QuoteBook', () => {
      const bookWithCover = {
        ...book('a', 'Book with Cover', 'Author'),
        metadata: { coverImageUrl: 'asset://books/a/cover.png' },
        coverHash: 'abc123',
      } as Book;
      const resolved = groupQuotesByBook([
        {
          book: bookWithCover,
          annotations: [note({ id: 'a1', text: 'Hello', createdAt: 10 })],
        },
      ]);
      expect(resolved[0]!.coverImageUrl).toBe('asset://books/a/cover.png');
      expect(resolved[0]!.coverHash).toBe('abc123');
    });
  });
});
