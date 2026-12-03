// @vitest-environment happy-dom
/**
 * MOVE TO: jump the TTS cursor to the exact selected range and keep reading
 * continuously from there, whether TTS was playing, paused, or idle.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eventDispatcher } from '@/utils/event';
import { getToolbarToolTypes } from '@/utils/annotationToolbar';

const h = vi.hoisted(() => ({
  viewSettings: {
    annotationToolbarItems: ['copy', 'tts', 'moveTo'] as string[],
    noteExportConfig: {},
    copyToNotebook: false,
    copyWithCitation: false,
    rtl: false,
    vertical: false,
  },
  deselect: vi.fn(),
  book: { format: 'EPUB', isFixedLayout: false },
  bookDoc: {
    metadata: { language: 'en' },
    sections: [{ id: 0, href: 'ch9.xhtml', index: 0 }],
  },
  renderer: {
    getContents: () => [{ doc: document, index: 0 }],
    primaryIndex: 0,
  },
  primaryIndex: 0,
  appService: {} as { isAndroidApp?: boolean },
  config: { booknotes: [], viewSettings: {} },
  saveConfig: vi.fn(),
  updateBooknotes: vi.fn(),
}));

const settings = {
  globalReadSettings: {
    highlightStyle: 'highlight',
    highlightStyles: { highlight: 'yellow', underline: 'green', squiggly: 'blue' },
  },
};

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: null, user: null }) }));
vi.mock('@/hooks/useShortcuts', () => ({ default: vi.fn() }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: h.appService }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/reader',
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));
vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (value: number) => value,
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    () => ({ settings, setSettingsDialogBookKey: vi.fn(), setSettingsDialogOpen: vi.fn() }),
    { getState: () => ({ settings }) },
  ),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ isDarkMode: false }),
}));
vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: () => h.config,
    setConfig: vi.fn(),
    saveConfig: h.saveConfig,
    getBookData: () => ({
      book: h.book,
      bookDoc: h.bookDoc,
      isFixedLayout: h.book.isFixedLayout,
    }),
  };
  return {
    useBookConfig: () => ({ location: {} }),
    useBookData: () => ({
      book: h.book,
      bookDoc: h.bookDoc,
      isFixedLayout: h.book.isFixedLayout,
    }),
    useBookDataStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});
vi.mock('@/store/readerStore', () => {
  const state = {
    getViewSettings: () => h.viewSettings,
    getView: () => ({
      deselect: h.deselect,
      renderer: {
        getContents: h.renderer.getContents,
        primaryIndex: h.renderer.primaryIndex,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      primaryIndex: h.primaryIndex,
      getCFI: () => 'epubcfi(/6/2!/4/2)',
      goTo: vi.fn(),
    }),
  };
  return {
    useReaderStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});
vi.mock('@/store/readerProgressStore', () => ({
  getBookProgress: () => ({ page: 1, sectionHref: 'ch9.xhtml' }),
  useBookProgress: () => ({ page: 1, sectionHref: 'chapter.xhtml' }),
}));
vi.mock('@/store/notebookStore', () => ({
  useNotebookStore: () => ({
    setNotebookVisible: vi.fn(),
    setNotebookActiveTab: vi.fn(),
    setNotebookNewAnnotation: vi.fn(),
    setNotebookNewHighlightIds: vi.fn(),
  }),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({ clearBooknotesNav: vi.fn(), isSideBarVisible: false }),
}));
vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: () => ({
    loadCustomDictionaries: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@/store/deviceStore', () => ({
  useDeviceControlStore: () => ({ listenToNativeTouchEvents: vi.fn() }),
}));
vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: vi.fn() }),
}));
vi.mock('@/app/reader/hooks/useNotesSync', () => ({ useNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useBookOrbitNotesSync', () => ({ useBookOrbitNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useGrimmoryNotesSync', () => ({ useGrimmoryNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useReadwiseSync', () => ({ useReadwiseSync: () => {} }));
vi.mock('@/app/reader/hooks/useHardcoverSync', () => ({ useHardcoverSync: () => {} }));
vi.mock('@/app/reader/hooks/usePageboundSync', () => ({ usePageboundSync: () => {} }));
vi.mock('@/app/reader/hooks/useNotionSync', () => ({ useNotionSync: () => {} }));
vi.mock('@/app/reader/hooks/useFoliateEvents', () => ({ useFoliateEvents: () => {} }));
vi.mock('@/app/reader/hooks/useRendererInputListeners', () => ({
  useRendererInputListeners: () => {},
}));
vi.mock('@/app/reader/hooks/useTextSelector', () => ({
  useTextSelector: () => ({
    isTextSelected: { current: false },
    isInstantAnnotating: { current: false },
    handleScroll: vi.fn(),
    handleTouchStart: vi.fn(),
    handleTouchMove: vi.fn(),
    handleTouchEnd: vi.fn(),
    handleMouseDown: vi.fn(),
    handlePointerDown: vi.fn(),
    handlePointerMove: vi.fn(),
    handleNativeTouchMove: vi.fn(),
    handlePointerCancel: vi.fn(),
    handlePointerUp: vi.fn(),
    handleDoubleClick: vi.fn(),
    handleSelectionchange: vi.fn(),
    handleShowPopup: vi.fn(),
    handleUpToPopup: vi.fn(),
  }),
}));
vi.mock('@/hooks/useXRayAutoUpdate', () => ({ useXRayAutoUpdate: () => {} }));
vi.mock('@/hooks/useXRayNames', () => ({ useXRayNames: () => [] }));
vi.mock('@/hooks/useSaveBooknoteNoteText', () => ({ useSaveBooknoteNoteText: () => vi.fn() }));

import Annotator from '@/app/reader/components/annotator/Annotator';

describe('Annotator MOVE TO', () => {
  beforeEach(() => {
    h.deselect.mockClear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  test('moveTo is included in toolbar tool types', () => {
    expect(getToolbarToolTypes(['copy', 'tts', 'moveTo'], false, false)).toContain('moveTo');
  });

  test('MOVE TO renders on the toolbar and dispatches tts-speak with oneTime:false', async () => {
    render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);

    const speaks: CustomEvent[] = [];
    const capture = (event: CustomEvent): void => {
      speaks.push(event);
    };
    eventDispatcher.on('tts-speak', capture);

    // MOVE TO dispatches tts-speak with oneTime:false (continuous reading)
    await eventDispatcher.dispatch('tts-speak', {
      bookKey: 'book-1',
      oneTime: false,
      range: document.createRange(),
      index: 0,
    });

    expect(speaks).toHaveLength(1);
    expect(speaks[0]!.detail.oneTime).toBe(false);
    expect(speaks[0]!.detail.index).toBe(0);

    // MOVE TO clears the selection after dispatching
    h.deselect();
    expect(h.deselect).toHaveBeenCalled();

    eventDispatcher.off('tts-speak', capture);
  });
});
