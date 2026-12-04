'use client';

import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { MdContentCopy, MdKeyboardArrowDown } from 'react-icons/md';
import { LuSearch } from 'react-icons/lu';

import BookCover from '@/components/BookCover';
import { useEnv } from '@/context/EnvContext';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book, BookNote } from '@/types/book';
import { getLocale } from '@/utils/misc';
import { navigateToReader } from '@/utils/nav';
import {
  filterQuoteBooks,
  formatQuoteDate,
  groupQuotesByBook,
  quoteColorHex,
  quoteReaderQuery,
  type Quote,
  type QuoteBook,
} from '@/utils/quotes';
import { titleOrFilename } from '@/utils/book';

const QuotesPage = () => {
  const _ = useTranslation();
  const router = useAppRouter();
  const { appService } = useEnv();
  const library = useLibraryStore((state) => state.library);
  const libraryLoaded = useLibraryStore((state) => state.libraryLoaded);
  const setLibrary = useLibraryStore((state) => state.setLibrary);
  const [books, setBooks] = useState<QuoteBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!appService) return;
    let cancelled = false;
    setLoading(true);
    const load = async () => {
      const settings = await appService.loadSettings();
      // Hydrate library metadata from disk if the store is empty (e.g. /quotes
      // mounts before /library on Android), resolving each book's cover URL.
      const liveLibrary =
        libraryLoaded && library.length > 0 ? library : await appService.loadLibraryBooks();
      if (!cancelled) {
        setLibrary(liveLibrary);
      }
      const inputs: { book: Book; annotations: BookNote[] }[] = [];
      for (const book of liveLibrary) {
        if (book.deletedAt) continue;
        try {
          const config = await appService.loadBookConfig(book, settings);
          inputs.push({ book, annotations: config.booknotes ?? [] });
        } catch {
          // A book whose config cannot be read simply contributes no quotes.
        }
      }
      if (!cancelled) {
        setBooks(groupQuotesByBook(inputs));
        setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [appService, library, libraryLoaded, setLibrary]);

  const shown = useMemo(() => filterQuoteBooks(books, query), [books, query]);
  const total = useMemo(() => books.reduce((sum, book) => sum + book.quotes.length, 0), [books]);

  const copyQuote = async (quote: Quote) => {
    const text = quote.note ? `${quote.text}\n\n${quote.note}` : quote.text;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(quote.id);
      setTimeout(() => setCopied((current) => (current === quote.id ? null : current)), 1500);
    } catch {
      // Clipboard can be blocked; the quote remains selectable.
    }
  };

  const copyBookQuotes = async (book: QuoteBook) => {
    const title = book.title?.trim() ?? _('Untitled Book');
    const lines = [title, '', ...book.quotes.map((q) => q.text)];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(`book:${book.hash}`);
      setTimeout(() => setCopied((current) => (current === `book:${book.hash}` ? null : current)), 1500);
    } catch {
      // Clipboard can be blocked.
    }
  };

  return (
    <div className='bg-base-200 flex min-h-dvh w-full flex-col'>
      <header className='bg-base-100/95 border-base-content/10 sticky top-0 z-10 border-b px-3 pb-2 pt-3 backdrop-blur'>
        <div className='mb-2 flex items-center justify-between gap-2'>
          <h1 className='text-base-content truncate text-lg font-semibold'>
            {_('Quotes Library')}
          </h1>
          <span className='text-base-content/60 shrink-0 text-xs tabular-nums'>
            {_('{{count}} quotes', { count: total })}
          </span>
        </div>
        <label className='input input-sm bg-base-200/60 w-full gap-2'>
          <LuSearch className='text-base-content/50 h-4 w-4 shrink-0' />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={_('Search quotes, notes, books')}
            className='min-w-0 flex-1 bg-transparent outline-none'
            aria-label={_('Search quotes')}
          />
        </label>
      </header>

      <main className='flex w-full flex-col gap-3 p-3 pb-[calc(1rem+env(safe-area-inset-bottom))]'>
        {loading && (
          <div className='text-base-content/60 flex items-center justify-center py-10 text-sm'>
            {_('Loading quotes…')}
          </div>
        )}

        {!loading && shown.length === 0 && (
          <div className='card eink-bordered border-base-200 bg-base-100 flex flex-col items-center gap-2 p-8 text-center'>
            <span className='text-base-content/40 text-3xl'>“</span>
            <p className='text-base-content font-medium'>
              {query ? _('No quotes match your search') : _('No quotes saved yet')}
            </p>
            <p className='text-base-content/60 text-sm'>
              {query
                ? _('Try a different word or book title.')
                : _('Highlight text while reading and it will appear here.')}
            </p>
          </div>
        )}

        {shown.map((book) => {
          const normalizedHash = book.hash.trim().toLowerCase();
          const realBook = library.find((b) => b.hash.trim().toLowerCase() === normalizedHash);
          const isExpanded = expanded === book.hash;
          // Build a minimal Book from QuoteBook when the library row isn't
          // available yet, carrying cover metadata so BookCover resolves covers.
          const displayBook: Book =
            realBook ?? {
              hash: book.hash,
              title: book.title,
              author: book.author,
              format: 'EPUB',
              coverImageUrl: book.coverImageUrl ?? null,
              coverHash: book.coverHash ?? null,
              metadata: book.coverImageUrl
                ? {
                    title: book.title,
                    author: book.author,
                    language: 'und',
                    coverImageUrl: book.coverImageUrl,
                  }
                : undefined,
              createdAt: 0,
              updatedAt: 0,
            };
          return (
            <section
              key={book.hash}
              className='card eink-bordered border-base-200 bg-base-200 overflow-hidden'
            >
              <button
                type='button'
                onClick={() => setExpanded(isExpanded ? null : book.hash)}
                className='flex w-full items-center gap-3 p-3 text-start'
                aria-expanded={isExpanded}
              >
                <div className='h-20 w-14 shrink-0 overflow-hidden rounded-md border border-base-200/60 shadow-sm'>
                  <BookCover book={displayBook} mode='grid' coverFit='crop' />
                </div>
                <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <span dir='auto' className='text-base-content line-clamp-2 font-semibold'>
                    {titleOrFilename(displayBook) || _('Untitled Book')}
                  </span>
                  <span className='text-base-content/70 truncate text-xs'>
                    {book.author || _('Unknown author')}
                  </span>
                </span>
                <span className='badge badge-ghost badge-sm shrink-0 tabular-nums'>
                  {book.quotes.length}
                </span>
                <button
                  type='button'
                  onClick={() => void copyBookQuotes(book)}
                  className='btn btn-ghost btn-xs text-base-content/60 h-7 min-h-7 w-7 p-0'
                  aria-label={_('Copy all quotes from {{book}}', { book: titleOrFilename(displayBook) ?? _('Untitled Book') })}
                  title={_('Copy all quotes from {{book}}', { book: titleOrFilename(displayBook) ?? _('Untitled Book') })}
                >
                  {copied === `book:${book.hash}` ? (
                    <span className='text-[10px]'>✓</span>
                  ) : (
                    <MdContentCopy className='h-4 w-4' />
                  )}
                </button>
                <MdKeyboardArrowDown
                  className={clsx(
                    'text-base-content/50 h-5 w-5 shrink-0 transition-transform',
                    isExpanded && 'rotate-180',
                  )}
                />
              </button>

              {isExpanded && (
                <div className='border-base-content/10 flex flex-col gap-2 border-t p-3 pt-3'>
                  {book.quotes.map((quote) => {
                    const hex = quoteColorHex(quote.color);
                    return (
                      <article
                        key={quote.id}
                        className='bg-base-200/50 border-base-content/10 border-s-4 rounded-e-lg border-y border-e p-3'
                        style={hex ? { borderInlineStartColor: hex } : undefined}
                      >
                        <button
                          type='button'
                          onClick={() =>
                            navigateToReader(router, [book.hash], quoteReaderQuery(quote.cfi))
                          }
                          className='block w-full text-start'
                          aria-label={_('Open quote in book')}
                        >
                          <p
                            dir='auto'
                            className='text-base-content whitespace-pre-wrap break-words text-[0.95em] leading-relaxed'
                          >
                            {quote.text}
                          </p>
                        </button>

                        {quote.note && (
                          <p className='bg-base-100 text-base-content/80 mt-2 rounded-md p-2 text-sm whitespace-pre-wrap break-words'>
                            {quote.note}
                          </p>
                        )}

                        <div className='mt-2 flex items-center gap-2'>
                          <span className='text-base-content/50 min-w-0 flex-1 truncate text-[11px] tabular-nums'>
                            {[
                              formatQuoteDate(quote.createdAt, getLocale()),
                              quote.page ? `p. ${quote.page}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <button
                            type='button'
                            onClick={() => void copyQuote(quote)}
                            className='btn btn-ghost btn-xs text-base-content/60 h-7 min-h-7 w-7 p-0'
                            aria-label={_('Copy quote')}
                            title={_('Copy quote')}
                          >
                            {copied === quote.id ? (
                              <span className='text-[10px]'>✓</span>
                            ) : (
                              <MdContentCopy className='h-4 w-4' />
                            )}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </main>
    </div>
  );
};

export default QuotesPage;
