import { useCallback } from 'react';

import { transferManager } from '@/services/transferManager';
import type { Book } from '@/types/book';

/**
 * "Download for Offline" on an Audiobookshelf book. This personal offline
 * build treats the feature as entitled, so no Premium badge or upgrade route
 * is shown.
 */
export const useAbsOfflineDownload = () => {
  const handleBookOfflineDownload = useCallback((book: Book) => {
    transferManager.queueAbsOfflineDownload(book, 1);
  }, []);

  const handleBooksOfflineDownload = useCallback((books: Book[]) => {
    for (const book of books) transferManager.queueAbsOfflineDownload(book, 1);
  }, []);

  return {
    handleBookOfflineDownload,
    handleBooksOfflineDownload,
    offlinePremiumLabel: undefined,
  };
};
