import clsx from 'clsx';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  convertBlobUrlToDataUrl,
  BookDoc,
  getDirection,
  getPageProgressionRTL,
} from '@/libs/document';
import { BOOK_IDS_SEPARATOR } from '@/services/constants';
import { BookConfig, PageInfo, ViewSettings } from '@/types/book';
import { FoliateView, wrappedFoliateView } from '@/types/view';
import { Insets } from '@/types/misc';
import { useEnv } from '@/context/EnvContext';
import { useThemeStore } from '@/store/themeStore';
import { useReaderStore } from '@/store/readerStore';
import { getBookProgress, setPagePreview } from '@/store/readerProgressStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { useParallelViewStore } from '@/store/parallelViewStore';
import { useMouseEvent, useTouchEvent, useOpenMediaEvent } from '../hooks/useIframeEvents';
import { useCapturedTurn, applyPageTurnAttributes } from '../hooks/useCapturedTurn';
import { useBrightnessGesture } from '../hooks/useBrightnessGesture';
import { registerBookmarkPullDoc } from '../utils/bookmarkPullGesture';
import { captureImageRenderStyle, type ImageRenderStyle } from '../utils/imageRenderStyle';
import BrightnessOverlay from './BrightnessOverlay';
import { usePagination, viewPagination } from '../hooks/usePagination';
import { useFoliateEvents } from '../hooks/useFoliateEvents';
import { useProgressSync } from '../hooks/useProgressSync';
import { useABSProgressSync } from '../hooks/useABSProgressSync';
import { useProgressAutoSave } from '../hooks/useProgressAutoSave';
import {
  CHUNKED_SECTION_THRESHOLD,
  clearChapterScreens,
  getMeasuredChapterScreens,
  growChapterScreens,
  harvestLoadedChapterScreens,
  recordChapterScreens,
  snapshotChapterScreens,
} from '@/utils/chapterScreens';
import { useBackgroundTexture } from '@/hooks/useBackgroundTexture';
import { useAutoFocus } from '@/hooks/useAutoFocus';
import { useTranslation } from '@/hooks/useTranslation';
import { recognizePDFPage } from '@/services/ocr/OCRService';
import { ttsSessionManager, asTTSController } from '@/services/tts/TTSSessionManager';
import { findContentAtPoint } from '../utils/crossDocSelection';
import { HybridOcrService, summarizeOcrError } from '@/services/ocr/HybridOcrService';
import { OCRCache, OCR_CACHE_SCHEMA_VERSION } from '@/services/ocr/indexedDBCache';
import { OCRQueue } from '@/services/ocr/OCRQueue';
import { collectTextItemsFromPage, injectOCRSpans, clearOCRSpans } from '@/services/ocr/textLayer';
import { OCRPageOutcome } from '@/services/ocr/types';
import {
  OcrEngineName,
  extractOcrEngine,
  resolveOcrEngine,
  isOnlineOcrEngine,
} from '@/services/ocr/ocrEngine';
import { profileTextLayer } from '@/services/ocr/scannedPage';
import type { ViewportLike } from '@/services/ocr/ocrGeometry';
import { useEinkMode } from '@/hooks/useEinkMode';
import { bookOrbitProgressProvider } from '../hooks/bookOrbitProgressProvider';
import { grimmoryProgressProvider } from '../hooks/grimmoryProgressProvider';
import { useKOSync } from '../hooks/useKOSync';
import { useFileSync } from '../hooks/useFileSync';
import {
  applyEinkModeAttribute,
  applyOrientationMedia,
  applyViewportUnits,
  applyFixedlayoutStyles,
  applyImageStyle,
  applyNamespacedAttributes,
  applyLinkHitArea,
  applyScrollbarStyle,
  applyScrollModeClass,
  applyThemeModeClass,
  applyTranslationStyle,
  getOverlayerBlendMode,
  getPDFPageColors,
  getStyles,
  getThemeCode,
  keepTextAlignment,
  transformStylesheet,
} from '@/utils/style';
import { applyScrollableStyle, applyTableTouchScroll } from '@/utils/scrollable';
import { bindInlineEventHandlers } from '@/utils/inlineEventHandlers';
import { classifyAndTagStandaloneDiagrams } from '@/utils/imageClassifier';
import { mountAdditionalFonts, mountCustomFont } from '@/styles/fonts';
import { mountDarkMonochromeFilter, mountWhiteTransparencyFilter } from '@/utils/imageBackground';
import { layoutWarichu, relayoutWarichu } from '@/utils/warichu';
import { refreshSectionGlosses, whenSelectionClears } from '@/app/reader/utils/wordlensSection';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { vocabularyLang } from '@/services/vocabulary/entry';
import { initVocabularySync } from '@/services/vocabulary/vocabularySync';
import { getBookDirFromLanguage, getBookDirFromWritingMode } from '@/utils/book';
import { getIndexFromCfi } from '@/utils/cfi';
import { useUICSS } from '@/hooks/useUICSS';
import {
  handleKeydown,
  handleKeyup,
  handleMousedown,
  handleMouseup,
  handleMousemove,
  handleAuxclick,
  handleClick,
  handleClickCapture,
  handleWheel,
  handleTouchStart,
  handleTouchMove,
  handleTouchEnd,
  handleTouchCancel,
  resolveImageViewerGesture,
  setImageViewerGesture,
} from '../utils/iframeEventHandlers';
import { getCurrentRendererLayout, useDuoPose } from '@/hooks/useDuoPose';
import { applyRendererLayout } from '@/utils/duo';
import { getLockedPanX } from '../utils/lockedPan';
import { getDirFromUILanguage } from '@/utils/rtl';
import { isTauriAppPlatform } from '@/services/environment';
import { TransformContext } from '@/services/transformers/types';
import { transformContent } from '@/services/transformService';
import {
  getSectionDocumentType,
  normalizeMediaType,
  sanitizeSvg,
} from '@/services/transformers/sanitizer';
import { lockScreenOrientation, setSelectionSuppressed } from '@/utils/bridge';
import { useTextTranslation } from '../hooks/useTextTranslation';
import { useBookCoverAutoSave } from '../hooks/useAutoSaveBookCover';
import { useDiscordPresence } from '@/hooks/useDiscordPresence';
import { manageSyntaxHighlighting } from '@/utils/highlightjs';
import { isDialogueHighlightActive, manageDialogueHighlight } from '@/utils/dialogueHighlight';
import { getViewInsets } from '@/utils/insets';
import { collectDocumentImages, DocumentImage } from '../utils/documentImages';
import { footerReservesBand } from '../utils/footerBand';
import { showTransientHighlight } from '../utils/transientHighlight';
import { handleA11yNavigation } from '@/utils/a11y';
import { isCJKLang } from '@/utils/lang';
import { getLocale } from '@/utils/misc';
import { isMetered } from '@/utils/network';
import { eventDispatcher } from '@/utils/event';
import { isFontType } from '@/utils/font';
import { getScrollGapAttr } from '@/utils/webtoon';
import { observeDynamicResources } from '@/utils/dynamicResources';
import { setCoverSpread } from '@/utils/spread';
import { useMiddleClickAutoscroll } from '../hooks/useMiddleClickAutoscroll';
import { useAutoScroll } from '../hooks/useAutoScroll';
import { useAutoScrollSpeedGesture } from '../hooks/useAutoScrollSpeedGesture';
import { ParagraphControl } from './paragraph';
import AutoscrollIndicator from './AutoscrollIndicator';
import AutoScrollControl from './AutoScrollControl';
import AutoScrollSpeedOverlay from './AutoScrollSpeedOverlay';
import Spinner from '@/components/Spinner';
import KOSyncConflictResolver from './KOSyncResolver';
import ImageViewer from './ImageViewer';
import ImageContextMenu from './ImageContextMenu';
import TableViewer from './TableViewer';
import ExternalLinkConfirm from './ExternalLinkConfirm';
import { getTTSMiniPlayerClearance } from '../utils/ttsMiniPlayerPosition';
import { getDrawingDockClearance } from '../utils/drawingDock';

declare global {
  interface Window {
    eval(script: string): void;
  }
}

// The reading area is the foliate-view box: the sidebars overlay it, and the
// section iframes inside it are sized to their content.
const isLandscapeBox = (el: Element) => {
  const { width, height } = el.getBoundingClientRect();
  return width > height;
};

// The hooks that follow the reading position (progress sync and save, KOSync, file sync, the
// translation of the shown page) subscribe to the progress, which every page turn writes. Here they
// re-render on a turn without the viewer and everything it holds.
const PositionFollowers: React.FC<{
  bookKey: string;
  viewRef: React.RefObject<FoliateView | null>;
}> = ({ bookKey, viewRef }) => {
  useProgressSync(bookKey);
  useABSProgressSync(bookKey);
  useProgressAutoSave(bookKey);
  const syncs = [
    useKOSync(bookKey),
    useKOSync(bookKey, bookOrbitProgressProvider),
    useKOSync(bookKey, grimmoryProgressProvider),
  ];
  useFileSync(bookKey);
  useTextTranslation(bookKey, viewRef.current);

  return syncs.map((sync, i) =>
    sync.syncState === 'conflict' && sync.conflictDetails ? (
      <KOSyncConflictResolver
        key={i}
        details={sync.conflictDetails}
        onResolveWithLocal={sync.resolveWithLocal}
        onResolveWithRemote={sync.resolveWithRemote}
        onClose={sync.resolveWithLocal}
      />
    ) : null,
  );
};

// Foliate rounds a location down, so the book's last page reads total / total.
const pageInfoAt = ({ current, next, total }: PageInfo, atEnd: boolean): PageInfo => ({
  current: atEnd && total > 0 ? total - 1 : current,
  next,
  total,
});

const FoliateViewer: React.FC<{
  bookKey: string;
  bookDoc: BookDoc;
  config: BookConfig;
  gridInsets: Insets;
  contentInsets: Insets;
}> = ({ bookKey, bookDoc, config, gridInsets, contentInsets: insets }) => {
  const _ = useTranslation();
  const searchParams = useSearchParams();
  const { appService, envConfig } = useEnv();
  const { themeCode, isDarkMode, isIPhoneDuo, duoFold, safeAreaInsets, statusBarHiddenInsets } =
    useThemeStore();
  const duoPose = useDuoPose();
  const { settings } = useSettingsStore();
  const { loadFont, loadCustomFonts, getLoadedFonts, getAvailableFonts } = useCustomFontStore();
  // Per-field selectors — see store/readerProgressStore.ts header for the
  // "destructure-subscribes-the-whole-store" rationale.
  const getView = useReaderStore((s) => s.getView);
  const setFoliateView = useReaderStore((s) => s.setView);
  const setViewInited = useReaderStore((s) => s.setViewInited);
  const setProgress = useReaderStore((s) => s.setProgress);
  const setPreviewMode = useReaderStore((s) => s.setPreviewMode);
  const getViewState = useReaderStore((s) => s.getViewState);
  const getProgress = useReaderStore((s) => s.getProgress);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  const setViewSettings = useReaderStore((s) => s.setViewSettings);
  const getParallels = useParallelViewStore((s) => s.getParallels);
  const getSectionOffset = useParallelViewStore((s) => s.getSectionOffset);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const { applyBackgroundTexture } = useBackgroundTexture();
  const { applyEinkMode } = useEinkMode();
  const bookData = getBookData(bookKey);
  const viewState = getViewState(bookKey);
  const viewSettings = getViewSettings(bookKey);
  // PDF theme colors reach the canvas through CanvasRenderingContext2D.filter,
  // which WebKit lacks, so a setting synced from another device can't apply here.
  const getPageViewSettings = (vs: ViewSettings): ViewSettings =>
    appService?.supportsCanvasContext2DFilter ? vs : { ...vs, applyThemeToPDF: false };

  const viewRef = useRef<FoliateView | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isViewCreated = useRef(false);
  const doubleClickDisabled = useRef(!!viewSettings?.disableDoubleClick);
  const [toastMessage, setToastMessage] = useState('');
  const [ocrDebugInfo, setOcrDebugInfo] = useState('');
  const [capsuleStatus, setCapsuleStatus] = useState<{
    text: string;
    error: boolean;
    progress: number;
    engine?: 'Cached' | 'Gemini' | 'OpenRouter' | 'Groq' | 'Mistral' | 'PaddleOCR';
    fallbackReason?: string;
  } | null>(null);
  const lastOcrSection = useRef(0);
  const queueRef = useRef<OCRQueue | null>(null);
  const [ocrLang, setOcrLang] = useState<'ar' | 'en' | null>(null);
  const [capsuleOpen, setCapsuleOpen] = useState(false);
  const [capsulePos, setCapsulePos] = useState<{ x: number; y: number } | null>(null);
  const [capsuleDragging, setCapsuleDragging] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const ocrReadyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasDrag = useRef(false);

  // Sliding-window pre-playback gate for scanned PDFs.
  // When the user jumps to page P, we buffer pages P..P+9 before TTS starts.
  const [preparingWindow, setPreparingWindow] = useState<{
    start: number;
    end: number;
    readyCount: number;
    windowSize: number;
    engine?: 'Cached' | 'Gemini' | 'OpenRouter' | 'Groq' | 'Mistral' | 'PaddleOCR';
  } | null>(null);
  const preparingReadyPages = useRef<Set<number>>(new Set());
  const pagePReadyResolver = useRef<(() => void) | null>(null);
  const startNowRef = useRef<(() => void) | null>(null);
  const [startNowEnabled, setStartNowEnabled] = useState(false);

  // Holds the real PDF iframe Document (populated on PDF page load) so OCR
  // and profileNativePage can call page.getTextContent() directly.
  const activePdfDocRef = useRef<Document | null>(null);
  // Page indices whose native text layer is classified 'usable' — skip OCR
  // entirely for these pages. Reset when book/doc changes.
  const usableNativePagesRef = useRef<Set<number>>(new Set());

  // Single source of truth for the visible PDF page: walks the foliate
  // renderer's mounted contents, skips the top-level `document`, and returns
  // the primary (or first) mounted iframe Document with a .textLayer.
  const resolveVisiblePdfTarget = (
    preferredIndex?: number,
  ): { sectionIndex: number; doc: Document } | null => {
    const renderer = viewRef.current?.renderer as
      | {
          primaryIndex?: number;
          index?: number;
          getContents?: () => Array<{ index: number; doc: Document }>;
        }
      | null
      | undefined;
    const contents = renderer?.getContents?.() ?? [];
    const pdfDocs = contents.filter(
      (c): c is { index: number; doc: Document } =>
        !!c?.doc && c.doc !== document && !!c.doc.querySelector?.('.textLayer'),
    );
    const want = preferredIndex ?? renderer?.primaryIndex ?? renderer?.index;
    const picked =
      (want != null ? pdfDocs.find((c) => c.index === want) : undefined) ??
      (preferredIndex == null ? pdfDocs[0] : undefined);
    if (!picked) return null;
    return { sectionIndex: picked.index, doc: picked.doc };
  };

  // Shared retry entry point for AR/EN/Retry popover buttons. Resolves the
  // currently visible PDF page (never top-level `document`) and runs OCR with
  // force: true on it.
  const retryCurrentVisiblePage = (lang?: 'ar' | 'en') => {
    const target = resolveVisiblePdfTarget();
    if (!target) {
      setCapsuleStatus({
        text: 'PDF page is still loading — try again',
        error: true,
        progress: 0,
        engine: undefined,
        fallbackReason: undefined,
      });
      return;
    }
    lastOcrSection.current = target.sectionIndex;
    activePdfDocRef.current = target.doc;
    (target.doc as { __ocrSectionIndex?: number }).__ocrSectionIndex = target.sectionIndex;
    const book = bookData?.bookDoc as
      | {
          ocrSetLang?: (lang: 'ar' | 'en') => void;
          ocrPage?: (i: number, d: Document, opts?: { force?: boolean }) => Promise<boolean>;
        }
      | undefined;
    lang && book?.ocrSetLang?.(lang);
    void book?.ocrPage?.(target.sectionIndex, target.doc, { force: true });
  };

  // Persist capsule position in localStorage on mount.
  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      const saved = localStorage.getItem('winner-reader-ocr-capsule-pos');
      if (saved) {
        const pos = JSON.parse(saved);
        if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
          // Migrate old positions that were saved over the header (y < 56)
          const migrated = pos.y < 56 ? { x: pos.x, y: 72 } : pos;
          if (migrated !== pos) {
            try {
              localStorage.setItem('winner-reader-ocr-capsule-pos', JSON.stringify(migrated));
            } catch {}
          }
          setCapsulePos(migrated);
        }
      }
    } catch {}
  }, []);

  const clampCapsulePos = (x: number, y: number) => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pad = 8;
    const capW = 170;
    const capH = 36;
    return {
      x: Math.max(pad, Math.min(x, w - capW - pad)),
      y: Math.max(pad, Math.min(y, h - capH - pad)),
    };
  };

  const handleCapsulePointerDown = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      startX: rect.left,
      startY: rect.top,
      clientX: e.clientX,
      clientY: e.clientY,
    };
    setCapsuleDragging(true);
    e.stopPropagation();
  };

  const handleWindowPointerMove = (e: PointerEvent) => {
    if (!capsuleDragging || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.clientX;
    const dy = e.clientY - dragRef.current.clientY;
    const { x, y } = clampCapsulePos(dragRef.current.startX + dx, dragRef.current.startY + dy);
    setCapsulePos({ x, y });
  };

  const handleWindowPointerUp = () => {
    if (!capsuleDragging || !dragRef.current) return;
    setCapsuleDragging(false);
    dragRef.current = null;
    const { x, y } = capsulePos ?? { x: 0, y: 0 };
    try {
      localStorage.setItem('winner-reader-ocr-capsule-pos', JSON.stringify({ x, y }));
    } catch {}
  };

  useEffect(() => {
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [capsuleDragging, capsulePos]);

  useEffect(() => {
    if (!capsuleStatus) return;
    const settled =
      capsuleStatus.error ||
      capsuleStatus.text === 'Ready' ||
      capsuleStatus.text.startsWith('OCR cache cleared') ||
      capsuleStatus.text.startsWith('OCR paused');
    if (!settled) {
      setCapsuleOpen(true);
      return;
    }
    const timer = setTimeout(() => setCapsuleOpen(false), 3000);
    return () => clearTimeout(timer);
  }, [capsuleStatus]);
  const [loading, setLoading] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const navSpinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const librarySearchHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [scrollMargins, setScrollMargins] = useState({ top: 0, bottom: 0 });
  const docLoaded = useRef(false);

  // Commits the relocation an Auto Scroll wipe held back (see commitRelocate).
  const wipeCommitRef = useRef<(() => void) | null>(null);
  const autoScroll = useAutoScroll(bookKey, viewRef, wipeCommitRef);
  const { registerSpeedListeners, overlayVisible: speedOverlayVisible } =
    useAutoScrollSpeedGesture(autoScroll);
  // The page copy of an Auto Scroll wipe takes the page's touches while up.
  const { registerBrightnessListeners, overlayVisible, overlayLevel } = useBrightnessGesture(
    bookKey,
    autoScroll.wipeCopyRef,
  );

  // The book document outlives this view: bookDataStore keeps it for the next
  // open, so listeners left on its transformTarget would keep the closed view,
  // its iframes and their listeners alive, one more set per open (#6710).
  const removeTransformListenersRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);

  // A pending anti-flash timer must not fire setNavigating on an unmounted component.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      removeTransformListenersRef.current?.();
      if (navSpinnerTimerRef.current) clearTimeout(navSpinnerTimerRef.current);
      if (librarySearchHighlightTimerRef.current) {
        clearTimeout(librarySearchHighlightTimerRef.current);
      }
    };
  }, []);

  useAutoFocus<HTMLDivElement>({ ref: containerRef });

  useDiscordPresence(
    bookData?.book || null,
    !!viewState?.isPrimary,
    settings.discordRichPresenceEnabled,
  );

  useEffect(() => {
    const timer = setTimeout(() => setToastMessage(''), 2000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useUICSS(bookKey);
  useBookCoverAutoSave(bookKey);

  // Read OCR-relevant scalars so the effect only re-runs when they change —
  // not on every viewSettings/settings update (font/theme/rtl).
  const ocrScannedPages = (viewSettings as { ocrScannedPages?: boolean } | undefined)
    ?.ocrScannedPages;
  const ocrMode = settings.ocrMode;
  const ocrGeminiApiKey = settings.ocrGeminiApiKey;
  const ocrGeminiModel = settings.ocrGeminiModel;
  const ocrOpenRouterApiKey = settings.ocrOpenRouterApiKey;
  const ocrOpenRouterBaseUrl = settings.ocrOpenRouterBaseUrl;
  const ocrOpenRouterModel = settings.ocrOpenRouterModel;
  const ocrGroqApiKey = settings.ocrGroqApiKey;
  const ocrGroqModel = settings.ocrGroqModel;
  const ocrMistralApiKey = settings.ocrMistralApiKey;
  const ocrMistralModel = settings.ocrMistralModel;
  const ocrPrimaryOnlineProvider = settings.ocrPrimaryOnlineProvider;
  const ocrReadTablesDiagrams = settings.ocrReadTablesDiagrams;

  // Optional, default-off offline OCR for scanned PDFs. The hook is registered
  // on the foliate book; TTS calls it lazily and the pdf.js render hook rebuilds
  // spans on zoom/resize from the cached PDF-space boxes.
  useEffect(() => {
    // Register on the foliate BookDoc (the same object as `view.book`), NOT the
    // Book metadata in the store: TTSController reads `this.view.book.ocrPage`.
    const book = bookData?.bookDoc as {
      ocrPage?: (
        sectionIndex: number,
        doc: Document,
        opts?: { force?: boolean },
      ) => Promise<boolean>;
      ocrCancel?: () => void;
      ocrPause?: () => void;
      ocrResume?: () => void;
      ocrStartBook?: () => Promise<void>;
      ocrAutoInject?: (doc: Document, displayViewport?: ViewportLike) => Promise<void>;
      ocrStats?: () => { pages: number; words: number };
      ocrCacheStats?: () => Promise<{ pages: number; bytes: number }>;
      ocrClearCache?: () => Promise<void>;
      ocrSetLang?: (lang: 'ar' | 'en') => void;
      getPDFPage?: (index: number) => Promise<unknown>;
      /** Resolved pdf.js PDFDocumentProxy; implements `.getPage(pageNumber)`. */
      getPDFDoc?: () => unknown;
      primaryLanguage?: string;
    } | null;
    const meta = bookData?.book;
    if (!book || !bookData?.bookDoc) return;
    // Default-on: lazy OCR runs only when TTS hits an unusable text layer.
    // Set `ocrScannedPages: false` to opt out.
    if ((viewSettings as { ocrScannedPages?: boolean } | undefined)?.ocrScannedPages === false) {
      return;
    }

    const cache = new OCRCache();
    const provider = new HybridOcrService({
      mode: settings.ocrMode ?? 'auto',
      cache,
      geminiApiKey: settings.ocrGeminiApiKey,
      geminiModel: settings.ocrGeminiModel,
      openRouterApiKey: settings.ocrOpenRouterApiKey,
      openRouterBaseUrl: settings.ocrOpenRouterBaseUrl,
      openRouterModel: settings.ocrOpenRouterModel,
      groqApiKey: settings.ocrGroqApiKey,
      groqModel: settings.ocrGroqModel,
      mistralApiKey: settings.ocrMistralApiKey,
      mistralModel: settings.ocrMistralModel,
      primaryOnlineProvider: settings.ocrPrimaryOnlineProvider,
      includeTableDiagramNarration: settings.ocrReadTablesDiagrams,
    });
    const queue = new OCRQueue();
    queueRef.current = queue;
    // Negative memo: skip auto-retry for pages that recently failed OCR.
    const failedPages = new Map<string, { at: number; ttl: number; reason: string }>();
    const memoKeyFor = (pageNumber: number) =>
      `${pageNumber}|${scriptsFor().join('+')}|${settings.ocrMode ?? 'auto'}|${typeof navigator !== 'undefined' && navigator.onLine ? 'on' : 'off'}`;
    const memoTtlFor = (reason: string) => {
      const r = reason.toLowerCase();
      if (
        r.includes('402') ||
        r.includes('429') ||
        r.includes('timeout') ||
        r.includes('network') ||
        r.includes('all-tiers-failed') ||
        r.includes('insufficient credits')
      ) {
        return 45_000;
      }
      return 180_000;
    };
    const isMemoized = (pageNumber: number): boolean => {
      const key = memoKeyFor(pageNumber);
      const entry = failedPages.get(key);
      if (!entry) return false;
      if (Date.now() - entry.at > entry.ttl) {
        failedPages.delete(key);
        return false;
      }
      return true;
    };
    const recordMemo = (pageNumber: number, reason: string) => {
      const key = memoKeyFor(pageNumber);
      failedPages.set(key, { at: Date.now(), ttl: memoTtlFor(reason), reason });
    };
    const clearMemo = () => {
      failedPages.clear();
    };
    // Single-page mode: only the current page is scanned; never fall through
    // to main-thread PaddleOCR for background/preload pages.
    const singlePageMode =
      settings.ocrMode === 'offline-paddle' ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    const marginaliaOptionsFor = (version?: string) => ({
      skipMarginalia: isOnlineOcrEngine(version ?? '') ? false : true,
    });

    // Resolve engine from cached page result (authoritative) or live provider.
    const resolveBookEngine = (
      pageResult: { ocrVersion?: string | null } | null | undefined,
    ): OcrEngineName | null => resolveOcrEngine(pageResult, lastEngine);
    // The resolved pdf.js PDFDocumentProxy: the only object with `.getPage`.
    // The foliate `BookDoc` (this `book`) is NOT a PDFDocumentProxy, so it must
    // never be passed as OCR's `doc`. Capture once; stable for the book.
    const pdfDoc = book.getPDFDoc?.();
    // Reset native-page usability cache for each new book/doc.
    usableNativePagesRef.current.clear();
    activePdfDocRef.current = null;
    let current = new AbortController();
    let ocrPages = 0;
    let ocrWords = 0;
    let lastEngine: OcrEngineName | null = null;
    let ocrLangOverride: 'arabic' | 'latin' | null = null;
    const title = String(meta?.title ?? '');
    const arabicTitle = /[\u0600-\u06FF]/.test(title);
    const expectedScripts: ('arabic' | 'latin')[] =
      String((book as { primaryLanguage?: string }).primaryLanguage ?? '')
        .toLowerCase()
        .startsWith('ar') || arabicTitle
        ? ['arabic']
        : ['latin'];
    const scriptsFor = (): ('arabic' | 'latin')[] =>
      ocrLangOverride ? [ocrLangOverride] : expectedScripts;

    // Shared native-page usability check: returns true when the native text
    // layer is classified 'usable' (clean digital PDF — skip OCR entirely).
    // Results are memoized in `usableNativePagesRef`.
    const isUsableNativePage0 = async (index0: number): Promise<boolean> => {
      if (usableNativePagesRef.current.has(index0)) return true;
      try {
        const page = (await book.getPDFPage!(index0)) as {
          getViewport: (p: {
            scale: number;
            rotation: number;
          }) => import('@/services/ocr/ocrGeometry').ViewportLike;
          getTextContent?: () => Promise<{
            items: Array<{ str: string; transform?: number[]; width?: number; height?: number }>;
          }>;
        };
        const vp = page.getViewport({ scale: 1, rotation: 0 });
        const items = await collectTextItemsFromPage(page as never, vp as never);
        if (!items.length) return false;
        const prof = profileTextLayer({
          items,
          pageArea: { width: vp.width, height: vp.height },
          inkRatio: 0,
          expectedScripts: scriptsFor(),
        });
        if (prof.class === 'usable') {
          usableNativePagesRef.current.add(index0);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    };

    // True page identity — never trust doc.__ocrSectionIndex as the authority.
    const sectionIndexOfDoc = (doc: Document): number | undefined => {
      // 1. Fixed-layout iframe sets data-section-index on the frame element.
      const frameEl = doc.defaultView?.frameElement as HTMLElement | null;
      const raw = frameEl?.dataset?.['sectionIndex'];
      if (raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
        return Number(raw);
      }
      // 2. Fallback: ask the foliate renderer for the content matching this doc.
      try {
        const contents = viewRef.current?.renderer?.getContents?.();
        if (Array.isArray(contents)) {
          const found = contents.find((c) => c.doc === doc);
          if (found && Number.isFinite(found.index)) return found.index;
        }
      } catch {}
      return undefined;
    };

    // Debug stamping — single-line summary for capsule popover.
    const stampDebug = (
      doc: Document,
      sectionIndex: number,
      version?: string,
      note?: string,
      resultWords?: number,
      boxCount?: number,
    ) => {
      const layer = doc.querySelector('.textLayer') as HTMLElement | null;
      const layerRect = layer?.getBoundingClientRect();
      const vp = (doc as { __ocrDisplayViewport?: ViewportLike }).__ocrDisplayViewport;
      const paddleDebug = (provider as { getDebugInfo?: () => string } | null)?.getDebugInfo?.();
      const domWords = doc.querySelectorAll('.textLayer .ocr-word').length;
      const debugLine = `page=${sectionIndex + 1} docIdx=${sectionIndexOfDoc(doc) ?? '?'} | ocrWords=${resultWords ?? '?'} domWords=${domWords} boxes=${boxCount ?? '?'} hasLayer=${doc !== document && !!doc.querySelector('.textLayer')} topDoc=${doc === document} ver=${version || '—'} vp=${vp ? `${Math.round(vp.width)}x${Math.round(vp.height)}` : '?'} layer=${layerRect ? `${Math.round(layerRect.width)}x${Math.round(layerRect.height)}` : '?'} ${paddleDebug ? `| paddle=${paddleDebug}` : ''} ${note ? `| note=${note}` : ''} ${provider.getLastParseNote?.() ? `| parse=${provider.getLastParseNote()}` : ''}`;
      const rawError = provider.getLastRawError?.();
      const fullDebug = rawError ? `${debugLine}\nraw=${rawError}` : debugLine;
      setOcrDebugInfo(fullDebug);
    };

    // Shared guarded injection: verifies page identity, injects, stamps diagnostics, wires rerender.
    const injectForPage = (
      doc: Document,
      sectionIndex: number,
      outcome:
        | { source: 'ocr'; profile: never; result: import('@/services/ocr/types').OCRPageResult }
        | OCRPageOutcome,
      pdfBoxes: import('@/services/ocr/types').OCRBBox[],
      vp: ViewportLike,
    ): boolean => {
      // Strict page identity guard — never inject into the top-level document
      // or a stale/wrong page.
      if (doc === document) return false;
      const actual = sectionIndexOfDoc(doc);
      if (actual === undefined || actual !== sectionIndex) return false;
      if (!doc.querySelector('.textLayer')) return false;
      const opts = marginaliaOptionsFor(
        (outcome as { result?: { ocrVersion?: string } }).result?.ocrVersion,
      );
      const ok = injectOCRSpans(doc, outcome as OCRPageOutcome, pdfBoxes, vp, opts);
      if (ok) {
        const layer = doc.querySelector('.textLayer') as HTMLElement | null;
        layer?.setAttribute('data-ocr-section', String(sectionIndex));
        const engine = resolveBookEngine((outcome as { result?: { ocrVersion?: string } }).result);
        if (engine) lastEngine = engine;
        (doc as { __ocrRerender?: (nextVp: ViewportLike) => void }).__ocrRerender = (
          nextVp: ViewportLike,
        ) => {
          if (sectionIndexOfDoc(doc) === sectionIndex) {
            injectOCRSpans(doc, outcome as OCRPageOutcome, pdfBoxes, nextVp, opts);
          }
        };
        stampDebug(
          doc,
          sectionIndex,
          (outcome as { result?: { ocrVersion?: string } }).result?.ocrVersion,
          undefined,
          (outcome as { result?: { words?: number } }).result?.words,
          pdfBoxes.length,
        );
      } else {
        stampDebug(
          doc,
          sectionIndex,
          (outcome as { result?: { ocrVersion?: string } }).result?.ocrVersion,
          'inject=false',
          (outcome as { result?: { words?: number } }).result?.words,
          pdfBoxes.length,
        );
      }
      return ok;
    };

    const render = async (sectionIndex: number, doc: Document, signal: AbortSignal) => {
      const page = (await book.getPDFPage!(sectionIndex)) as {
        getTextContent: () => Promise<{ items: Array<{ str: string; transform: number[] }> }>;
        getViewport: (p: {
          scale: number;
          rotation: number;
        }) => import('@/services/ocr/ocrGeometry').ViewportLike;
      };
      if (!page || signal.aborted) return null;
      if (!pdfDoc) {
        throw new Error(
          'OCR: pdf document is not available on this platform (native Android PDF path does not expose pdf.js)',
        );
      }
      // TASK C: profileNativePage — check native text layer BEFORE any canvas
      // render or overlay. If clean digital text is usable, skip OCR entirely.
      if (await isUsableNativePage0(sectionIndex)) {
        return null; // clean digital PDF — no OCR, no overlay, no canvas render
      }
      const viewport = page.getViewport({ scale: 1, rotation: 0 });
      const textItems = await collectTextItemsFromPage(page, viewport);
      const { outcome, pdfBoxes } = await recognizePDFPage({
        doc: pdfDoc as never,
        pageNumber: sectionIndex + 1,
        textItems,
        expectedScripts: scriptsFor(),
        provider,
        signal,
        onProgress: (progress) => {
          if (signal.aborted) return;
          const raw = Number(progress.progress) || 0;
          const percent = Math.max(0, Math.min(99, Math.round(raw <= 1 ? raw * 100 : raw)));
          const progEngine =
            extractOcrEngine(progress.id ?? undefined) ??
            extractOcrEngine(provider.getLastEngine?.() ?? undefined) ??
            lastEngine ??
            undefined;
          if (progEngine) lastEngine = progEngine;
          setCapsuleStatus({
            text: `Scanning page ${sectionIndex + 1} — ${percent}%`,
            error: false,
            progress: percent,
            engine: progEngine,
            fallbackReason: provider.getLastFallbackReason?.() ?? progress.status ?? undefined,
          });
        },
      });
      if (signal.aborted) return null;
      const displayViewport =
        (doc as { __ocrDisplayViewport?: import('@/services/ocr/ocrGeometry').ViewportLike })
          .__ocrDisplayViewport ?? viewport;
      const ok = injectForPage(doc, sectionIndex, outcome, pdfBoxes, displayViewport);
      if (ok && (outcome.result?.words.length ?? 0) > 0 && !signal.aborted) {
        await cache.set(bookKey, sectionIndex + 1, {
          result: outcome.result!,
          pdfBoxes,
          schemaVersion: OCR_CACHE_SCHEMA_VERSION,
        });
        ocrPages += 1;
        ocrWords += outcome.result?.words.length ?? 0;
      }
      const engine = resolveBookEngine(outcome.result);
      if (engine) lastEngine = engine;
      const fallbackReason = provider.getLastFallbackReason?.() ?? undefined;
      return { outcome, pdfBoxes, ok, engine, fallbackReason };
    };

    const preload = (sectionIndex: number) => {
      if (singlePageMode) return;
      const signal = current.signal;
      for (let page = sectionIndex + 1; page <= sectionIndex + 3; page++) {
        if (usableNativePagesRef.current.has(page - 1)) continue;
        queue.add({
          id: `preload-${page}`,
          priority: 1,
          run: async () => {
            if (!pdfDoc || signal.aborted) return;
            if (await cache.get(bookKey, page)) return;
            try {
              await recognizePDFPage({
                doc: pdfDoc as never,
                pageNumber: page,
                textItems: [],
                expectedScripts: scriptsFor(),
                provider,
                signal,
                cache,
                bookHash: bookKey,
                onlineOnly: true,
              });
            } catch {}
          },
        });
      }
    };

    book.ocrCancel = () => {
      current.abort();
      provider.cancel();
    };
    book.ocrStats = () => ({ pages: ocrPages, words: ocrWords });
    book.ocrSetLang = (lang) => {
      ocrLangOverride = lang === 'ar' ? 'arabic' : 'latin';
      usableNativePagesRef.current.clear();
      clearMemo();
    };
    book.ocrCacheStats = () => cache.getBookCacheStats(bookKey);
    book.ocrClearCache = async () => {
      await cache.clearBookCache(bookKey);
      ocrPages = 0;
      ocrWords = 0;
      usableNativePagesRef.current.clear();
      clearMemo();
      try {
        if (activePdfDocRef.current) clearOCRSpans(activePdfDocRef.current);
      } catch {}
      setCapsuleStatus({
        text: 'OCR cache cleared',
        error: false,
        progress: 0,
        engine: extractOcrEngine(provider.getLastEngine?.() ?? undefined) ?? undefined,
        fallbackReason: provider.getLastFallbackReason?.() ?? undefined,
      });
    };
    const onSleepTimeout = () => {
      queue.pause();
      setCapsuleStatus({
        text: 'OCR paused (sleep timer)',
        error: false,
        progress: 0,
        engine: extractOcrEngine(provider.getLastEngine?.() ?? undefined) ?? undefined,
        fallbackReason: provider.getLastFallbackReason?.() ?? undefined,
      });
    };
    eventDispatcher.on('tts-sleep-timeout', onSleepTimeout);
    const onOnline = () => clearMemo();
    if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
    book.ocrPause = () => queue.pause();
    book.ocrResume = () => queue.resume();
    book.ocrAutoInject = async (doc: Document, passedVp?: ViewportLike) => {
      const sectionIndex = sectionIndexOfDoc(doc);
      if (sectionIndex === undefined) return;
      if (usableNativePagesRef.current.has(sectionIndex)) return;
      const entry = await cache.get(bookKey, sectionIndex + 1);
      if (!entry || sectionIndexOfDoc(doc) !== sectionIndex) return;
      let vp = passedVp ?? (doc as { __ocrDisplayViewport?: ViewportLike }).__ocrDisplayViewport;
      if (!vp) {
        const page = (await book.getPDFPage!(sectionIndex)) as {
          getViewport: (p: {
            scale: number;
            rotation: number;
          }) => import('@/services/ocr/ocrGeometry').ViewportLike;
        };
        if (sectionIndexOfDoc(doc) !== sectionIndex) return;
        vp = page.getViewport({ scale: 1, rotation: 0 });
      }
      injectForPage(
        doc,
        sectionIndex,
        { source: 'ocr', profile: { class: 'empty' } as never, result: entry.result },
        entry.pdfBoxes,
        vp,
      );
    };
    book.ocrPage = async (sectionIndex, doc, opts?: { force?: boolean }) => {
      // Cancel stale background OCR tasks from the previous page region.
      queueRef.current?.cancelAll();

      current.abort();
      current = new AbortController();
      const signal = current.signal;

      // Re-resolve the doc when callers pass the top-level document or a doc
      // without a text layer (e.g. popover buttons before the iframe mounts).
      let resolvedDoc = doc;
      if (!resolvedDoc || resolvedDoc === document || !resolvedDoc.querySelector?.('.textLayer')) {
        let target = resolveVisiblePdfTarget(sectionIndex);
        if (!target) {
          // Poll up to 15 × 100ms (abort-aware) for the iframe to mount.
          for (let i = 0; i < 15 && !signal.aborted; i++) {
            await new Promise((r) => setTimeout(r, 100));
            if (signal.aborted) break;
            target = resolveVisiblePdfTarget(sectionIndex);
            if (target) break;
          }
        }
        if (!target) {
          pagePReadyResolver.current?.();
          setCapsuleStatus({
            text: `PDF page ${sectionIndex + 1} is not mounted yet`,
            error: true,
            progress: 0,
            engine: undefined,
            fallbackReason: undefined,
          });
          return false;
        }
        resolvedDoc = target.doc;
        sectionIndex = target.sectionIndex;
      }
      // Trust the iframe's real index when it differs from the caller's stale value.
      const realIndex = sectionIndexOfDoc(resolvedDoc);
      if (realIndex !== undefined && realIndex !== sectionIndex) {
        sectionIndex = realIndex;
      }
      (resolvedDoc as { __ocrSectionIndex?: number }).__ocrSectionIndex = sectionIndex;
      lastOcrSection.current = sectionIndex;
      activePdfDocRef.current = resolvedDoc;
      doc = resolvedDoc;
      if (ocrReadyTimer.current) clearTimeout(ocrReadyTimer.current);

      // Never deadlock a previous TTS awaiter on page change / abort.
      pagePReadyResolver.current?.();

      const force = opts?.force ?? false;
      const pageNumber = sectionIndex + 1;
      const totalPages = bookData?.bookDoc?.sections?.length ?? 0;
      const start = pageNumber;
      const span = singlePageMode ? 1 : 10;
      const end = Math.min(totalPages, start + span - 1);
      const windowSize = end - start + 1;
      const minReady = Math.min(singlePageMode ? 1 : 5, windowSize);

      // Negative memo: skip auto-retry for recently-failed pages (no force).
      if (!force && isMemoized(pageNumber)) {
        const entry = failedPages.get(memoKeyFor(pageNumber));
        const reason = entry?.reason ?? 'no text recognized';
        pagePReadyResolver.current?.();
        stampDebug(doc, sectionIndex, undefined, 'memo:no-auto-retry');
        setCapsuleStatus({
          text: summarizeOcrError(reason),
          error: true,
          progress: 0,
          engine: undefined,
          fallbackReason: reason,
        });
        return false;
      }
      if (force) clearMemo();

      // Clear previous preparing state.
      setPreparingWindow(null);
      preparingReadyPages.current.clear();
      pagePReadyResolver.current = null;
      startNowRef.current = null;
      setStartNowEnabled(false);

      // Shared completion logic for page P (defined early so the
      // pendingPages === 0 fast path can use it).
      const completePageP = async (): Promise<boolean> => {
        // Guard against superseded/aborted calls: an old page's
        // pagePReady.then(...) must not overwrite the NEW page's capsule state.
        if (signal.aborted) return false;

        const entry = await cache.get(bookKey, pageNumber);
        if (signal.aborted) return false;
        if (await isUsableNativePage0(sectionIndex)) {
          if (signal.aborted) return false;
          if (!entry) {
            setCapsuleStatus(null);
            return false;
          }
        }
        if (entry) {
          const layer = doc.querySelector('.textLayer') as HTMLElement | null;
          const hasOCRWord =
            !!layer &&
            layer.getAttribute('data-ocr-layer') === 'true' &&
            layer.getAttribute('data-ocr-section') === String(sectionIndex) &&
            layer.querySelector('.ocr-word') !== null;
          let injected = false;
          if (!hasOCRWord) {
            const page = (await book.getPDFPage!(sectionIndex)) as {
              getViewport: (p: {
                scale: number;
                rotation: number;
              }) => import('@/services/ocr/ocrGeometry').ViewportLike;
            };
            if (signal.aborted) return false;
            const vp =
              (doc as { __ocrDisplayViewport?: import('@/services/ocr/ocrGeometry').ViewportLike })
                .__ocrDisplayViewport ?? page.getViewport({ scale: 1, rotation: 0 });
            if (signal.aborted) return false;
            injected = injectForPage(
              doc,
              sectionIndex,
              { source: 'ocr', profile: { class: 'empty' } as never, result: entry.result },
              entry.pdfBoxes,
              vp,
            );
          }
          if (hasOCRWord || injected) {
            setCapsuleStatus({
              text: 'Ready',
              error: false,
              progress: 100,
              engine: resolveBookEngine(entry.result) ?? lastEngine ?? undefined,
              fallbackReason: undefined,
            });
            setCapsuleOpen(false);
            return (
              !!layer &&
              layer.getAttribute('data-ocr-layer') === 'true' &&
              layer.getAttribute('data-ocr-section') === String(sectionIndex) &&
              layer.querySelector('.ocr-word') !== null
            );
          }
          // Injection failed — no words injected.
          recordMemo(pageNumber, 'OCR produced no injectable words on this page');
          setCapsuleStatus({
            text: 'OCR produced no injectable words on this page',
            error: true,
            progress: 0,
            engine: resolveBookEngine(entry.result) ?? undefined,
          });
          return false;
        }
        // OCR failed / empty: keep error status, return false so TTS falls back.
        recordMemo(pageNumber, 'no text recognized');
        return false;
      };

      // Fast path: page P already cached → inject immediately, 0ms delay.
      // (force: true bypasses cache and re-runs OCR)
      if (!force) {
        const cached = await cache.get(bookKey, pageNumber);
        if (signal.aborted) return false;
        if (cached) {
          // Do NOT set 'Ready' before injection — only set after confirmed inject.
          const page = (await book.getPDFPage!(sectionIndex)) as {
            getViewport: (p: {
              scale: number;
              rotation: number;
            }) => import('@/services/ocr/ocrGeometry').ViewportLike;
          };
          if (signal.aborted) return false;
          const vp =
            (doc as { __ocrDisplayViewport?: import('@/services/ocr/ocrGeometry').ViewportLike })
              .__ocrDisplayViewport ?? page.getViewport({ scale: 1, rotation: 0 });
          if (signal.aborted) return false;
          const injected = injectForPage(
            doc,
            sectionIndex,
            { source: 'ocr', profile: { class: 'empty' } as never, result: cached.result },
            cached.pdfBoxes,
            vp,
          );
          if (injected) {
            setCapsuleStatus({
              text: 'Ready',
              error: false,
              progress: 100,
              engine: resolveBookEngine(cached.result) ?? lastEngine ?? undefined,
              fallbackReason: undefined,
            });
            setCapsuleOpen(false);
            return true;
          }
          // Injection failed — keep good cache entries; only delete when the
          // entry itself is structurally invalid.
          const wordsLen = cached.result?.words?.length ?? 0;
          const boxesLen = cached.pdfBoxes?.length ?? 0;
          if (!wordsLen || boxesLen !== wordsLen) {
            await cache.delete(bookKey, pageNumber);
          } else {
            stampDebug(doc, sectionIndex, cached.result?.ocrVersion, 'guard-rejected-doc');
            setCapsuleStatus({
              text: 'OCR page could not be injected into the current iframe',
              error: true,
              progress: 0,
              engine: resolveBookEngine(cached.result) ?? undefined,
              fallbackReason: undefined,
            });
          }
          return false;
        }

        // Fast path: clean native text layer → no OCR, no overlay, no canvas.
        if (await isUsableNativePage0(sectionIndex)) {
          if (signal.aborted) return false;
          setCapsuleStatus(null);
          setCapsuleOpen(false);
          return false;
        }
      } else {
        // force: true — drop native-page memo, delete cache, clear injected spans.
        usableNativePagesRef.current.delete(sectionIndex);
        await cache.delete(bookKey, pageNumber);
        try {
          clearOCRSpans(doc);
        } catch {}
      }

      // force: true on a natively-usable page deadlocks — page P gets skipped
      // in the queue loop, so nobody ever resolves pagePReady.
      if (force && (await isUsableNativePage0(sectionIndex))) {
        if (signal.aborted) return false;
        setCapsuleStatus(null);
        setCapsuleOpen(false);
        return false;
      }

      // Single-pass window scan.
      const pendingPages: number[] = [];
      let cachedInWindow = 0;
      for (let p = start; p <= end; p++) {
        const idx0 = p - 1;
        if (await cache.get(bookKey, p)) {
          cachedInWindow++;
          continue;
        }
        if (await isUsableNativePage0(idx0)) {
          cachedInWindow++;
          continue;
        }
        pendingPages.push(p);
      }
      if (signal.aborted) return false;

      // If nothing is pending, resolve page P immediately (native pages count
      // as already satisfied).
      if (pendingPages.length === 0) {
        return completePageP();
      }

      const showOverlay = cachedInWindow < minReady;
      if (showOverlay) {
        setPreparingWindow({
          start,
          end,
          readyCount: cachedInWindow,
          windowSize,
          engine: undefined,
        });
      }

      const needed = pendingPages.length;

      // Resolves when page P has been OCR'd and its spans injected into `doc`.
      const pagePReady = new Promise<void>((resolve) => {
        pagePReadyResolver.current = resolve;
      });

      // Queue uncached pages in the window at high priority (skipping cached/native).
      // Page P uses priority 0 (immediate); the rest use priority 1 (preload).
      for (const p of pendingPages) {
        const isPageP = p === pageNumber;
        queueRef.current!.add({
          id: `window-${p}`,
          priority: isPageP ? 0 : 1,
          run: async () => {
            let pagePFailed = false;
            // If already cached from another task, skip OCR work but still
            // fall through to shared settle logic (page P will inject from cache).
            const cachedAgain = await cache.get(bookKey, p);
            try {
              if (!cachedAgain) {
                if (isPageP) {
                  // Page P: render into the current doc and inject spans.
                  const result = await render(sectionIndex, doc, signal);
                  if (signal.aborted) return;
                  if (result?.ok) {
                    setPreparingWindow((prev) =>
                      prev ? { ...prev, engine: result.engine ?? undefined } : prev,
                    );
                  } else if (!signal.aborted) {
                    pagePFailed = true;
                    const failReason = result?.outcome?.error ?? 'OCR failed: no text recognized';
                    recordMemo(pageNumber, failReason);
                    setCapsuleStatus({
                      text: failReason,
                      error: true,
                      progress: 0,
                      engine:
                        result?.engine ??
                        extractOcrEngine(provider.getLastEngine?.() ?? undefined) ??
                        undefined,
                      fallbackReason:
                        result?.fallbackReason ?? provider.getLastFallbackReason?.() ?? undefined,
                    });
                    setPreparingWindow(null);
                  }
                } else {
                  // Other pages: cache only, no doc injection. Online-only so
                  // background prefetch never falls through to PaddleOCR.
                  await recognizePDFPage({
                    doc: pdfDoc as never,
                    pageNumber: p,
                    textItems: [],
                    expectedScripts: scriptsFor(),
                    provider,
                    signal,
                    cache,
                    bookHash: bookKey,
                    onlineOnly: true,
                  });
                  if (signal.aborted) return;
                }
              }

              if (isPageP) {
                if (!pagePFailed) setStartNowEnabled(true);
                if (!showOverlay || pagePFailed) pagePReadyResolver.current?.();
              }
            } catch (err) {
              if (!signal.aborted && !(err instanceof DOMException && err.name === 'AbortError')) {
                if (isPageP) {
                  pagePFailed = true;
                  const failReason = err instanceof Error ? err.message : String(err);
                  recordMemo(pageNumber, failReason);
                  setCapsuleStatus({
                    text: failReason,
                    error: true,
                    progress: 0,
                    engine: extractOcrEngine(provider.getLastEngine?.() ?? undefined) ?? undefined,
                    fallbackReason: provider.getLastFallbackReason?.() ?? undefined,
                  });
                } else {
                  console.warn(
                    `Background page ${p} OCR failed:`,
                    err instanceof Error ? err.message : String(err),
                  );
                }
              } else if (isPageP) {
                pagePReadyResolver.current?.();
              }
            } finally {
              if (signal.aborted) {
                if (isPageP) pagePReadyResolver.current?.();
                return;
              }
              preparingReadyPages.current.add(p);
              setPreparingWindow((prev) =>
                prev ? { ...prev, readyCount: preparingReadyPages.current.size } : prev,
              );
              if (isPageP) {
                if (!pagePFailed) setStartNowEnabled(true);
                if (!showOverlay || pagePFailed) pagePReadyResolver.current?.();
              }
              if (preparingReadyPages.current.size >= needed) {
                setPreparingWindow(null);
                setStartNowEnabled(false);
                preload(end);
                if (showOverlay || pagePFailed) pagePReadyResolver.current?.();
              }
            }
          },
        });
      }

      if (showOverlay) {
        // Start Now tapped by user → start reading page P immediately.
        startNowRef.current = () => {
          setStartNowEnabled(false);
          pagePReadyResolver.current?.();
        };
        return pagePReady.then(async () => completePageP());
      }

      // Page P not cached but enough of the window is cached: wait for page P only.
      return pagePReady.then(async () => completePageP());
    };
    const total = bookData?.bookDoc?.sections?.length ?? 0;
    book.ocrStartBook = async () => {
      for (let page = 1; page <= total; page++) {
        if (await isUsableNativePage0(page - 1)) continue;
        queue.add({
          id: `book-${page}`,
          priority: 2,
          run: async () => {
            setCapsuleStatus({
              text: `Book OCR: ${page}/${total}`,
              error: false,
              progress: Math.min(99, Math.round((page / Math.max(total, 1)) * 100)),
              engine: extractOcrEngine(provider.getLastEngine?.() ?? undefined) ?? undefined,
            });
            await new Promise((r) => setTimeout(r, 200));
            if (await cache.get(bookKey, page)) return;
            try {
              await recognizePDFPage({
                doc: pdfDoc as never,
                pageNumber: page,
                textItems: [],
                expectedScripts: scriptsFor(),
                provider,
                signal: current.signal,
                cache,
                bookHash: bookKey,
                onlineOnly: true,
              });
            } catch {}
          },
        });
      }
    };

    return () => {
      current.abort();
      eventDispatcher.off('tts-sleep-timeout', onSleepTimeout);
      if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
      if (ocrReadyTimer.current) clearTimeout(ocrReadyTimer.current);
      provider.terminate();
      book.ocrPage = undefined;
      book.ocrCancel = undefined;
      book.ocrPause = undefined;
      book.ocrResume = undefined;
      book.ocrStartBook = undefined;
      book.ocrAutoInject = undefined;
      book.ocrStats = undefined;
      book.ocrSetLang = undefined;
      book.ocrCacheStats = undefined;
      book.ocrClearCache = undefined;
    };
  }, [
    bookData?.book,
    bookData?.bookDoc,
    bookKey,
    ocrScannedPages,
    ocrMode,
    ocrGeminiApiKey,
    ocrGeminiModel,
    ocrOpenRouterApiKey,
    ocrOpenRouterBaseUrl,
    ocrOpenRouterModel,
    ocrGroqApiKey,
    ocrGroqModel,
    ocrMistralApiKey,
    ocrMistralModel,
    ocrPrimaryOnlineProvider,
    ocrReadTablesDiagrams,
  ]);

  // Coalesce setProgress writes within a single animation frame.
  //
  // Why: foliate fires `relocate` multiple times during a swipe burst
  // (one per snap step / intermediate stabilize). Each call ends up in
  // `setProgress`, which writes to readerProgressStore + bookDataStore.
  // Even after we split progress into its own store, running the writes
  // back-to-back on the same frame is still wasted work — only the
  // last detail in the burst is what the user sees on screen.
  //
  // Earlier this used requestIdleCallback to defer the commit further,
  // but profiling on Android showed Fire Idle Callback ballooning to
  // 2.0+ seconds of total time per ~28 s session: rIC backed up under
  // sustained pressure and dumped the whole queue into the post-swipe
  // pause, producing exactly the "feels sluggish right after I let go"
  // jank we were trying to fix. rAF runs once per frame, gets scheduled
  // by the browser's normal vsync loop, and doesn't accumulate when
  // the page is busy — which is the behaviour we want here.
  const pendingRelocateRef = useRef<CustomEvent | null>(null);
  // A linked book's move an Auto Scroll wipe held back (see docRelocateHandler).
  const heldParallelRelocateRef = useRef<{ index: number; fraction: number } | null>(null);
  const relocateRafRef = useRef<number | null>(null);
  const relocateTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSampledSpineRef = useRef<number | null>(null);
  const appliedLayoutSignatureRef = useRef('');
  const cancelRelocateScheduled = useCallback(() => {
    if (relocateTimeoutRef.current != null) {
      clearTimeout(relocateTimeoutRef.current);
      relocateTimeoutRef.current = null;
    }
    const id = relocateRafRef.current;
    if (id == null) return;
    relocateRafRef.current = null;
    cancelAnimationFrame(id);
  }, []);
  const sampleChapterScreens = useCallback(
    (sampledSpine: number | undefined) => {
      // Sample the section's measured spread count as it becomes primary: the
      // session map calibrates the book-level page pair (chapterScreens.ts).
      // Chunked sections report chunk-local counts, so they stay byte-estimated.
      // getBookData is re-read here, not captured: this callback is memoized
      // without bookData, and the book document loads after the first render.
      const spineChanged = sampledSpine != null && sampledSpine !== lastSampledSpineRef.current;
      if (spineChanged) {
        lastSampledSpineRef.current = sampledSpine;
        const sectionSize = getBookData(bookKey)?.bookDoc?.sections?.[sampledSpine]?.size;
        if (
          (sectionSize ?? 0) <= CHUNKED_SECTION_THRESHOLD &&
          !getMeasuredChapterScreens(bookKey)?.has(sampledSpine)
        ) {
          const measuredPages = viewRef.current?.renderer?.pages;
          if (measuredPages && measuredPages > 0) {
            recordChapterScreens(bookKey, sampledSpine, measuredPages);
          }
        }
      }
      // Harvest every loaded section's measured count (primary, preloaded
      // neighbors, rendered chunks): with readest/foliate-js#133 the whole
      // preloaded window is exact, not just the current chapter. No-op on
      // foliate builds without the exposed contentPages. contentPages counts
      // columns; the paginator exposes its real column count as a public
      // property, so convert per section to spreads with ceil for the partial
      // final screen. Deriving the ratio from renderer.pages instead would be
      // wrong — that getter rounds, so e.g. 3 columns / 2 per screen reads 1.5.
      const loadedContents = viewRef.current?.renderer?.getContents?.();
      const columnCount = viewRef.current?.renderer?.columnCount ?? 0;
      if (loadedContents?.length && columnCount > 0) {
        // Chunked sections stay out of the harvest: getContents() lists one
        // entry per rendered chunk, so a spine sum is only a partial count that
        // grows as later chunks render - freezing it as the chapter's measured
        // weight would understate it. They keep the byte estimate (the primary
        // item above still contributes its column ratio even when chunked).
        const sectionSizes = getBookData(bookKey)?.bookDoc?.sections;
        harvestLoadedChapterScreens(
          bookKey,
          loadedContents
            .filter(
              (c) =>
                (c.index == null ? 0 : (sectionSizes?.[c.index]?.size ?? 0)) <=
                CHUNKED_SECTION_THRESHOLD,
            )
            .map((c) => ({
              index: c.index,
              contentPages: Math.ceil((c.contentPages ?? 0) / columnCount),
            })),
        );
      }
      if (spineChanged) {
        // Freeze the readout weights at chapter entry: the snapshot adopts this
        // chapter's fresh measurement plus everything harvested since the last
        // entry, so estimate corrections land at chapter boundaries - never
        // mid-chapter, where they would break the one-page-per-turn cadence.
        snapshotChapterScreens(bookKey);
      }
      const page = viewRef.current?.renderer?.page;
      if (sampledSpine != null && page != null) growChapterScreens(bookKey, sampledSpine, page);
    },
    [bookKey],
  );
  const { isWipeAhead } = autoScroll;
  const commitRelocate = useCallback(() => {
    cancelRelocateScheduled();
    // An Auto Scroll wipe turns to the next page while the reader is still on
    // the page above it (#7575). That page is held back, also on close, until
    // the wipe brings it in, or is replaced when the wipe turns back.
    if (isWipeAhead()) return;
    const event = pendingRelocateRef.current;
    pendingRelocateRef.current = null;
    if (!event) return;
    const detail = event.detail;
    const pageInfo = pageInfoAt(detail.location, viewRef.current?.renderer.atEnd || false);
    setProgress(
      bookKey,
      detail.cfi,
      detail.tocItem,
      detail.pageItem,
      detail.section,
      pageInfo,
      detail.time,
      detail.range,
      detail.fraction,
    );
    // Only the primary view keeps its pan, as only it keeps its location.
    const panX = getViewState(bookKey)?.isPrimary
      ? getLockedPanX(viewRef.current, getViewSettings(bookKey))
      : undefined;
    if (panX !== undefined && panX !== getConfig(bookKey)?.panX) setConfig(bookKey, { panX });
    // Stable page numbers (the default) keep the byte-grid pair and need no
    // measurements; only the screen-counted readout samples chapters.
    if (getViewSettings(bookKey)?.stablePageNumbers !== false) return;
    sampleChapterScreens(detail.section?.current);
  }, [bookKey, setProgress, cancelRelocateScheduled, isWipeAhead, sampleChapterScreens]);

  const progressRelocateHandler = (event: Event) => {
    // Foliate can emit a late relocation after close() clears its progress
    // resolver. Keep any valid pending position instead of replacing it.
    if (!(event as CustomEvent).detail.location) return;

    // Always stash the latest detail; if another rAF is already pending
    // it'll pick this up and the intermediate states are skipped.
    pendingRelocateRef.current = event as CustomEvent;
    // requestAnimationFrame is paused while the WebView is backgrounded, so the
    // rAF-coalesced commit below would never run during background TTS - which
    // freezes book.progress (and readerProgressStore, and the home-screen
    // widget that reads them). Commit synchronously when hidden so progress
    // stays current. The page-follow relocate still fires; only the commit was
    // being deferred.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      commitRelocate();
      return;
    }
    if (relocateRafRef.current != null) return;
    relocateRafRef.current = requestAnimationFrame(commitRelocate);
    // A CarPlay-only WebView can report "visible" without a phone scene
    // driving animation frames. TTS still needs its reading position.
    relocateTimeoutRef.current = setTimeout(commitRelocate, 100);
  };

  // A native page turn paints the next or previous page under its cover to
  // capture it, header and footer included (#8068). Foliate names that page,
  // then null once the reading position is back on screen.
  const pagePreviewHandler = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    const progress = getBookProgress(bookKey);
    if (!detail?.location || !progress) {
      setPagePreview(bookKey, null);
      return;
    }
    const pageinfo = pageInfoAt(detail.location, detail.atEnd);
    // What setProgress would store for a relocation to that page.
    setPagePreview(bookKey, {
      progress: {
        ...progress,
        location: detail.cfi,
        sectionHref: detail.tocItem?.href,
        sectionLabel: detail.tocItem?.label,
        pageItem: detail.pageItem,
        section: detail.section,
        pageinfo,
        timeinfo: detail.time,
        fraction: detail.fraction,
        index: detail.section.current,
        range: detail.range,
        page: pageinfo.current + 1,
      },
      page: detail.page,
      pages: detail.pages,
      atEnd: detail.atEnd,
    });
  };

  useEffect(() => {
    // On unmount: flush any pending commit synchronously before tearing
    // down — otherwise the last page-turn before the user closes the
    // book could be lost. Then cancel the scheduled handle to be safe
    // against double-fire.
    return () => {
      if (pendingRelocateRef.current) {
        try {
          commitRelocate();
        } catch {
          // Tearing down — last-effort save shouldn't crash the unmount
        }
      }
      cancelRelocateScheduled();
      pendingRelocateRef.current = null;
      // A wipe ending after close must not move linked books to the page it
      // held back, which was never reached.
      heldParallelRelocateRef.current = null;
      // The sampled screen counts describe one open's layout; a reopen starts
      // a fresh map so settings or viewport changes can never leak stale
      // weights across sessions.
      clearChapterScreens(bookKey);
    };
  }, [bookKey, cancelRelocateScheduled, commitRelocate]);

  // A style change re-renders every loaded view (paginator render()), so the
  // sampled screen counts describe a layout that no longer exists: drop them.
  // The next relocate re-harvests everything loaded in the new layout and the
  // pair re-calibrates to it - page numbers must change when the font does.
  // Dropping the measurements must also drop the entry marker: otherwise the
  // next relocate in the same chapter would skip the re-sample and the
  // re-snapshot, and the readout would compute from the jittering live map -
  // exactly what the entry snapshot exists to prevent.
  const invalidateChapterScreens = useCallback(() => {
    clearChapterScreens(bookKey);
    lastSampledSpineRef.current = null;
  }, [bookKey]);
  // Keyed on the serialized view settings plus the loaded-font list: any
  // setting change re-renders every loaded view (paginator render()) and
  // invalidates every measured count, so drop them wholesale — including
  // settings added later, without enumerating layout-relevant fields.
  // Non-layout settings trigger a harmless re-harvest of the same values.
  // A custom font finishing its async load re-layouts too (fontReady ->
  // expand()) without touching the settings value, so the loaded fonts are
  // part of the key.
  const settingsFingerprint = viewSettings
    ? JSON.stringify(viewSettings) + '|' + JSON.stringify(getLoadedFonts())
    : '';
  const stablePageNumbers = viewSettings?.stablePageNumbers;
  useEffect(() => {
    invalidateChapterScreens();
    // With Stable Page Numbers off the readouts and jumps read these counts.
    // A setting that lays nothing out again (turning this one off, too) has
    // no relocate to measure them, so measure what is loaded now, or the
    // readouts keep the old numbers until the next page turn (#7445). The
    // entry marker stays dropped: a setting that does lay the book out again
    // relocates in this chapter afterwards and re-takes the snapshot.
    if (stablePageNumbers !== false) return;
    sampleChapterScreens(viewRef.current?.renderer?.primaryIndex);
    lastSampledSpineRef.current = null;
  }, [
    bookKey,
    invalidateChapterScreens,
    settingsFingerprint,
    stablePageNumbers,
    sampleChapterScreens,
  ]);

  // Same for container resizes (window, sidebar, orientation): the paginator
  // re-renders on resize, invalidating every measured count. The view element
  // appears asynchronously, so attach through a rAF retry.
  useEffect(() => {
    let observer: ResizeObserver | undefined;
    let raf = 0;
    const attach = () => {
      // jsdom (unit tests) has no ResizeObserver; without it the calibration
      // simply keeps stale counts, which tests that never resize are fine with.
      if (typeof ResizeObserver === 'undefined') return;
      const el = viewRef.current;
      if (el) {
        // The same resize can turn the reading area, which the book's
        // `(orientation: ...)` rules follow (see applyOrientationMedia), and
        // changes what the book's vw/vh lengths resolve to.
        let landscape = isLandscapeBox(el);
        observer = new ResizeObserver(([entry]) => {
          invalidateChapterScreens();
          if (entry && !getBookData(bookKey)?.isFixedLayout) {
            const { width, height } = entry.contentRect;
            for (const { doc } of el.renderer.getContents()) applyViewportUnits(doc, width, height);
          }
          if (isLandscapeBox(el) === landscape) return;
          landscape = !landscape;
          for (const { doc } of el.renderer.getContents()) applyOrientationMedia(doc, landscape);
        });
        observer.observe(el);
        return;
      }
      raf = requestAnimationFrame(attach);
    };
    attach();
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [bookKey, invalidateChapterScreens]);

  const getDocTransformHandler = ({ width, height }: { width: number; height: number }) => {
    return (event: Event) => {
      const { detail } = event as CustomEvent;
      detail.data = Promise.resolve(detail.data)
        .then((data) => {
          const viewSettings = getViewSettings(bookKey);
          const bookData = getBookData(bookKey);
          const section = bookData?.bookDoc?.sections?.find((s) => s.id === detail.name);
          const type = normalizeMediaType(detail.type);
          // the loader reads the type after the data resolves
          detail.type = section ? getSectionDocumentType(type) : type;
          if (viewSettings && detail.type === 'text/css')
            return transformStylesheet(
              data,
              width,
              height,
              viewSettings.vertical,
              bookData?.isFixedLayout,
            );
          if (detail.type === 'image/svg+xml' && !viewSettings?.allowScript) {
            return sanitizeSvg(data);
          }
          const isHtml = detail.type === 'application/xhtml+xml' || detail.type === 'text/html';
          if (viewSettings && bookData && isHtml) {
            const ctx: TransformContext = {
              bookKey,
              viewSettings,
              width,
              height,
              isFixedLayout: bookData.isFixedLayout,
              primaryLanguage: bookData.book?.primaryLanguage,
              userLocale: getLocale(),
              content: data,
              sectionHref: detail.name,
              sectionCfi: section?.cfi,
              transformers: [
                'epubSwitch',
                'style',
                'punctuation',
                'footnote',
                'whitespace',
                'language',
                'sanitizer',
                'simplecc',
                'nbsp',
                'proofread',
                'warichu',
              ],
            };
            return Promise.resolve(transformContent(ctx));
          }
          return data;
        })
        .catch((e) => {
          console.error(new Error(`Failed to load ${detail.name}`, { cause: e }));
          return '';
        });
    };
  };

  const skipToReadingPosition = useCallback(() => {
    const view = getView(bookKey);
    const progress = getProgress(bookKey);
    if (view && progress) {
      view.renderer.scrollToAnchor?.(progress.range);
    }
  }, [getView, getProgress, bookKey]);

  const skipToNextSection = useCallback(() => {
    const view = getView(bookKey);
    const viewSettings = getViewSettings(bookKey);
    viewPagination(view, viewSettings, 'down', 'section');
  }, [bookKey]);

  const docLoadHandler = (event: Event) => {
    docLoaded.current = true;
    if (bookDoc.rendition?.layout === 'pre-paginated') {
      setLoading(false); // Fixed layout doesn't emit 'stabilized' event
    }
    const detail = (event as CustomEvent).detail;
    console.log('doc index loaded:', detail.index);
    if (detail.doc) {
      // Repair the parsed DOM before anything reads it: the renderer and the
      // fix-ups below both resolve styles off this document.
      applyNamespacedAttributes(detail.doc);
      applyLinkHitArea(detail.doc);
      const renderer = viewRef.current?.renderer;
      const writingDir = renderer?.setStyles && getDirection(detail.doc);
      const viewSettings = getViewSettings(bookKey)!;
      const bookData = getBookData(bookKey)!;

      const newVertical =
        writingDir?.vertical || viewSettings.writingMode.includes('vertical') || false;
      // Fixed-layout books carry no writing mode; their direction may come
      // from the document itself (PDF ViewerPreferences /Direction /R2L). The
      // UI language is the last resort, for a book that says nothing at all:
      // a book that names its language (an English book) is not paged RTL.
      const uiRtl = !bookDoc.metadata?.language?.length && getDirFromUILanguage() === 'rtl';
      const documentRtl = writingDir?.rtl || uiRtl;
      const newRtl = getPageProgressionRTL(viewSettings.writingMode, bookDoc.dir, documentRtl);
      // Continuous scrolling keeps the neighbouring sections mounted, and they
      // finish loading *after* the one being read. A horizontal front matter
      // landing last therefore used to rewrite a vertical book's writing mode
      // to horizontal, and persist it: page turns, the scrollbar, the reading
      // ruler and every overlay then disagreed with the text on screen (the
      // footnote popup sized its box along the wrong axis for exactly this
      // reason). Only the section the reader is actually on speaks for the
      // book; a neighbour keeps its own direction locally, which is all the
      // scrollbar position below needs from it.
      const primaryDoc = renderer
        ?.getContents?.()
        .find((content) => content.index === renderer?.primaryIndex)?.doc;
      const speaksForBook = !primaryDoc || primaryDoc === detail.doc;
      if (speaksForBook && (viewSettings.vertical !== newVertical || viewSettings.rtl !== newRtl)) {
        viewSettings.vertical = newVertical;
        viewSettings.rtl = newRtl;
        setViewSettings(bookKey, { ...viewSettings });
      }

      if (!bookData?.isFixedLayout) {
        const view = viewRef.current;
        if (view) applyViewportUnits(detail.doc, view.clientWidth, view.clientHeight);
        mountAdditionalFonts(detail.doc, isCJKLang(bookData.book?.primaryLanguage));
      }

      getLoadedFonts().forEach((font) => {
        mountCustomFont(detail.doc, font);
      });

      if (bookDoc.rendition?.layout === 'pre-paginated') {
        const pageSettings = getPageViewSettings(viewSettings);
        applyFixedlayoutStyles(detail.doc, pageSettings, undefined, bookData.book?.format);
        if (bookData.book?.format === 'PDF' && renderer) {
          // foliate-js fixed-layout reads `this.#pageColors.background` directly
          // when re-rendering; pass `{}` rather than `undefined` to clear (#8137).
          renderer.pageColors = getPDFPageColors(pageSettings, getThemeCode()) ?? {};
        }
      }

      mountWhiteTransparencyFilter(detail.doc);
      mountDarkMonochromeFilter(detail.doc, getThemeCode().fg);
      applyImageStyle(detail.doc, useThemeStore.getState().isDarkMode, bookData?.isFixedLayout);
      applyScrollableStyle(detail.doc);
      applyTableTouchScroll(detail.doc);
      // Read the theme live: `useFoliateEvents` binds this handler once, so the
      // closed-over `isDarkMode` is the theme the reader mounted in.
      applyThemeModeClass(detail.doc, useThemeStore.getState().isDarkMode);
      applyScrollModeClass(detail.doc, viewSettings.scrolled || false);
      if (
        bookDoc.rendition?.layout === 'pre-paginated' &&
        (viewSettings as { ocrScannedPages?: boolean }).ocrScannedPages !== false
      ) {
        const layer = detail.doc.querySelector('.textLayer');
        const hasNativeText = layer
          ? [...layer.querySelectorAll('span, p')].some(
              (el) => typeof el.textContent === 'string' && el.textContent.trim().length > 0,
            )
          : false;
        const hasOcrLayer = layer?.hasAttribute?.('data-ocr-layer') ?? false;
        // Only prompt when no real native text items AND no OCR layer injected.
        if (!hasNativeText && !hasOcrLayer) {
          setCapsuleStatus(
            (current) => current ?? { text: 'Scanned page — tap Retry', error: false, progress: 0 },
          );
        } else if (hasNativeText || hasOcrLayer) {
          // Clear capsule status on usable native pages or OCR'd pages, but never
          // wipe an active scan or an error state.
          setCapsuleStatus((cur) => (cur && (cur.error || cur.progress < 100) ? cur : null));
        }
        // Sync OCR refs for the newly loaded visible PDF page.
        if (speaksForBook && detail.doc !== document) {
          lastOcrSection.current = detail.index;
          activePdfDocRef.current = detail.doc;
          (detail.doc as { __ocrSectionIndex?: number }).__ocrSectionIndex = detail.index;
        }
      }
      applyEinkModeAttribute(detail.doc, viewSettings.isEink || false);
      if (viewRef.current) applyOrientationMedia(detail.doc, isLandscapeBox(viewRef.current));
      applyScrollbarStyle(document, viewSettings.hideScrollbar || false);
      keepTextAlignment(detail.doc);
      handleA11yNavigation(viewRef.current, detail.doc, {
        skipToLastPosCallback: skipToReadingPosition,
        skipToLastPosLabel: _('Skip to last reading position'),
        skipToNextSectionCallback: skipToNextSection,
        skipToNextSectionLabel: _('End of this section. Continue to the next.'),
      });

      if (viewSettings.allowScript) {
        // Book scripts may add media, or a background image, with a path
        // relative to the section long after foliate's load-time URL rewrite.
        const section = bookDoc.sections?.[detail.index];
        if (section?.loadHref) observeDynamicResources(detail.doc, section.loadHref);
      }

      // Inline scripts and event handlers in tauri platforms are not executed by default
      if (viewSettings.allowScript && isTauriAppPlatform()) {
        evalInlineScripts(detail.doc);
      }

      // only call on load if we have highlighting turned on.
      if (viewSettings.codeHighlighting) {
        manageSyntaxHighlighting(detail.doc, viewSettings);
      }

      if (isDialogueHighlightActive(viewSettings)) {
        manageDialogueHighlight(detail.doc, viewSettings);
      }

      setTimeout(() => {
        const sectionIndex = detail.index;
        const booknotes = config.booknotes || [];
        booknotes
          .filter(
            (item) =>
              !item.deletedAt &&
              item.type === 'annotation' &&
              item.style &&
              getIndexFromCfi(item.cfi) === sectionIndex,
          )
          .map((annotation) => {
            try {
              viewRef.current?.addAnnotation(annotation);
            } catch (err) {
              console.warn('Failed to add annotation', { annotation, error: err });
            }
          });
      }, 100);

      if (!detail.doc.isEventListenersAdded) {
        // listened events in iframes are posted to the main window
        // and then used by useMouseEvent and useTouchEvent
        // and more gesture events can be detected in the iframeEventHandlers
        detail.doc.isEventListenersAdded = true;
        detail.doc.addEventListener('keydown', handleKeydown.bind(null, bookKey));
        detail.doc.addEventListener('keyup', handleKeyup.bind(null, bookKey));
        detail.doc.addEventListener('mousedown', handleMousedown.bind(null, bookKey));
        detail.doc.addEventListener('mouseup', handleMouseup.bind(null, bookKey));
        detail.doc.addEventListener('mousemove', handleMousemove.bind(null, bookKey));
        detail.doc.addEventListener('auxclick', handleAuxclick.bind(null, bookKey));
        detail.doc.addEventListener(
          'click',
          (event: MouseEvent) => handleClickCapture(bookKey, event, !!bookData?.isFixedLayout),
          { capture: true },
        );
        detail.doc.addEventListener(
          'click',
          handleClick.bind(
            null,
            bookKey,
            doubleClickDisabled,
            !!bookData?.isFixedLayout,
            bookData?.book?.format === 'CBZ',
          ),
        );
        detail.doc.addEventListener('wheel', handleWheel.bind(null, bookKey));
        detail.doc.addEventListener('touchstart', handleTouchStart.bind(null, bookKey));
        detail.doc.addEventListener('touchmove', handleTouchMove.bind(null, bookKey), {
          passive: false,
        });
        detail.doc.addEventListener('touchend', handleTouchEnd.bind(null, bookKey), {
          passive: false,
        });
        detail.doc.addEventListener('touchcancel', handleTouchCancel.bind(null, bookKey));
        registerBrightnessListeners(detail.doc);
        registerSpeedListeners(detail.doc);
        registerBookmarkPullDoc(bookKey, detail.doc);
      }
    }
  };

  const evalInlineScripts = (doc: Document) => {
    if (doc.defaultView && doc.defaultView.frameElement) {
      const iframe = doc.defaultView.frameElement as HTMLIFrameElement;
      const scripts = doc.querySelectorAll('script:not([src])');
      scripts.forEach((script, index) => {
        const scriptContent = script.textContent || script.innerHTML;
        try {
          console.warn('Evaluating inline scripts in iframe');
          iframe.contentWindow?.eval(scriptContent);
        } catch (error) {
          console.error(`Error executing iframe script ${index + 1}:`, error);
        }
      });
      bindInlineEventHandlers(doc);
    }
  };

  // Build the Word Lens refresh context: gate silent auto-download on the global
  // toggle AND a best-effort metered-connection check, and show a single
  // "Downloading…" toast on the first progress tick (the per-percent progress
  // lives in the Word Lens settings panel). `wordLensToastShownRef` de-dupes the
  // toast across the multiple section docs a refresh pass touches.
  const wordLensToastShownRef = useRef(false);
  // Re-render hints when this language's Learning / Mastered marks change, not
  // on every lookup the vocabulary records.
  const vocabularyMarksSignature = useVocabularyStore((s) => {
    const { learning, mastered } = s.getLearningAndMastered(
      vocabularyLang(getBookData(bookKey)?.book?.primaryLanguage),
    );
    return JSON.stringify([[...learning], [...mastered]]);
  });
  useEffect(() => {
    if (!appService) return;
    void useVocabularyStore
      .getState()
      .load(appService)
      .then(() => initVocabularySync());
  }, [appService]);
  const buildWordLensCtx = (bookLang?: string | null) => {
    // Read the live setting (not the first-render `settings` snapshot closed over
    // by the empty-deps `stabilizedHandler`) so toggling Auto-download mid-session
    // takes effect on the next section refresh.
    const liveSettings = useSettingsStore.getState().settings;
    const allowDownload =
      (liveSettings.globalReadSettings.wordLensAutoDownload ?? true) && !isMetered();
    return {
      appService: appService!,
      bookLang,
      appLang: getLocale(),
      allowDownload,
      vocabulary: useVocabularyStore.getState().getLearningAndMastered(vocabularyLang(bookLang)),
      onGlossesChanged: () => eventDispatcher.dispatch('wordlens-glosses-changed', { bookKey }),
      onProgress: () => {
        if (wordLensToastShownRef.current) return;
        wordLensToastShownRef.current = true;
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('Downloading Word Lens data…'),
        });
      },
    };
  };

  const navigateStartHandler = useCallback(() => {
    if (navSpinnerTimerRef.current) clearTimeout(navSpinnerTimerRef.current);
    // Delay so instant same-section jumps don't flash the spinner.
    navSpinnerTimerRef.current = setTimeout(() => setNavigating(true), 200);
  }, []);

  const navigateEndHandler = useCallback(() => {
    if (navSpinnerTimerRef.current) {
      clearTimeout(navSpinnerTimerRef.current);
      navSpinnerTimerRef.current = null;
    }
    setNavigating(false);
  }, []);

  const stabilizedHandler = useCallback(() => {
    setLoading(false);
    // Layout/relayout warichu after paginator has set column-width via columnize()
    const contents = viewRef.current?.renderer?.getContents?.() || [];
    const vs = getViewSettings(bookKey);
    const bookLang = getBookData(bookKey)?.book?.primaryLanguage;
    // Fixed-layout (pre-paginated) books have no reflow room; injecting ruby
    // would overflow their fixed boxes, so skip Word Lens glosses there.
    const isFixedLayout = bookDoc.rendition?.layout === 'pre-paginated';
    for (const { doc } of contents) {
      if (doc) {
        const hasPending = doc.querySelectorAll('.warichu-pending').length > 0;
        const hasExisting = doc.querySelectorAll('.warichu-head').length > 0;
        if (hasPending) {
          layoutWarichu(doc);
        } else if (hasExisting) {
          relayoutWarichu(doc);
        }
        if (vs && appService && !isFixedLayout) {
          void refreshSectionGlosses(doc, vs, buildWordLensCtx(bookLang));
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const docRelocateHandler = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail.reason !== 'scroll' && detail.reason !== 'page') return;

    // First user-initiated navigation after a deep-link landing — promote
    // the preview into the real reading position. Subsequent progress writes
    // can flow normally.
    setPreviewMode(bookKey, false);

    // Linked books follow an Auto Scroll wipe's turn once the page is wiped
    // in, like the reading position (#7575).
    if (isWipeAhead()) {
      heldParallelRelocateRef.current = detail;
      return;
    }
    heldParallelRelocateRef.current = null;
    syncParallelViews(detail);

    // Keep OCR refs synced to the visible PDF page for pre-paginated/PDF docs.
    if (
      detail?.index != null &&
      Number.isFinite(detail.index) &&
      bookDoc.rendition?.layout === 'pre-paginated'
    ) {
      lastOcrSection.current = detail.index;
      const target = resolveVisiblePdfTarget(detail.index);
      if (target) {
        activePdfDocRef.current = target.doc;
        (target.doc as { __ocrSectionIndex?: number }).__ocrSectionIndex = target.sectionIndex;
      }
    }
  };

  const syncParallelViews = (detail: { index: number; fraction: number }) => {
    const parallelViews = getParallels(bookKey);
    if (parallelViews && parallelViews.size > 0) {
      parallelViews.forEach((key) => {
        if (key !== bookKey) {
          const target = getView(key)?.renderer;
          if (target) {
            const index = detail.index + getSectionOffset(bookKey, key);
            target.goTo?.({ index, anchor: detail.fraction });
          }
        }
      });
    }
  };

  // The page an Auto Scroll wipe brought in is the reading position now.
  wipeCommitRef.current = () => {
    commitRelocate();
    const held = heldParallelRelocateRef.current;
    heldParallelRelocateRef.current = null;
    if (held) syncParallelViews(held);
  };

  const { handlePageFlip } = usePagination(bookKey, viewRef, containerRef);
  const mouseHandlers = useMouseEvent(bookKey, handlePageFlip);
  const touchHandlers = useTouchEvent(bookKey);
  const autoscrollAnchor = useMiddleClickAutoscroll(bookKey, viewRef, containerRef);

  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  // How the page drew that image (its filter and the plate behind its
  // transparent area), so the viewer can match the page instead of showing the
  // bare bitmap on a dark backdrop.
  const [selectedImageRenderStyle, setSelectedImageRenderStyle] = useState<ImageRenderStyle | null>(
    null,
  );
  // The description of the image on screen, kept next to `selectedImage` so the
  // two can never drift apart (the pressed image may be missing from the list).
  const [selectedImageAlt, setSelectedImageAlt] = useState<string>('');
  const [selectedTableHtml, setSelectedTableHtml] = useState<string | null>(null);
  const [imageList, setImageList] = useState<DocumentImage[]>([]);
  const [currentImageIndex, setCurrentImageIndex] = useState<number>(0);
  // Bumped whenever the viewer shows another image or closes, so a jump that
  // lands late does not apply its image's rendering to the one now on screen.
  const imageSelectionRef = useRef(0);

  const handleImagePress = useCallback(async (src: string) => {
    imageSelectionRef.current += 1;
    try {
      // Get all images from the current document
      const allImages = collectDocumentImages(
        viewRef.current?.renderer.getContents() ?? [],
        (index, range) => viewRef.current?.getCFI(index, range) || null,
      );

      // Find the index of the pressed image
      const index = allImages.findIndex((img) => img.src === src);

      setImageList(allImages);
      setCurrentImageIndex(index >= 0 ? index : 0);
      setSelectedImageAlt(index >= 0 ? allImages[index]!.alt : '');
      setSelectedImageRenderStyle(captureImageRenderStyle(viewRef.current, src));

      const dataUrl = await convertBlobUrlToDataUrl(src);
      setSelectedImage(dataUrl);
    } catch (error) {
      console.error('Failed to load image:', error);
    }
  }, []);

  const handleTablePress = useCallback((html: string) => {
    setSelectedTableHtml(html);
  }, []);

  const handlePreviousImage = useCallback(async () => {
    if (currentImageIndex > 0 && imageList.length > 0) {
      const newIndex = currentImageIndex - 1;
      setCurrentImageIndex(newIndex);
      try {
        const { src, cfi, alt } = imageList[newIndex]!;
        const selection = ++imageSelectionRef.current;
        const dataUrl = await convertBlobUrlToDataUrl(src);
        setSelectedImage(dataUrl);
        setSelectedImageAlt(alt);
        // Read the page's rendering before the jump, so the new image never
        // shows the previous one's, and again after it: a section that was not
        // in the renderer yet is not in `getContents()` either.
        setSelectedImageRenderStyle(captureImageRenderStyle(viewRef.current, src));
        if (cfi && viewRef.current) {
          await viewRef.current.goTo(cfi);
          if (selection === imageSelectionRef.current) {
            setSelectedImageRenderStyle(captureImageRenderStyle(viewRef.current, src));
          }
        }
      } catch (error) {
        console.error('Failed to load previous image:', error);
      }
    }
  }, [currentImageIndex, imageList]);

  const handleNextImage = useCallback(async () => {
    if (currentImageIndex < imageList.length - 1 && imageList.length > 0) {
      const newIndex = currentImageIndex + 1;
      setCurrentImageIndex(newIndex);
      try {
        const { src, cfi, alt } = imageList[newIndex]!;
        const selection = ++imageSelectionRef.current;
        const dataUrl = await convertBlobUrlToDataUrl(src);
        setSelectedImage(dataUrl);
        setSelectedImageAlt(alt);
        // Read the page's rendering before the jump, so the new image never
        // shows the previous one's, and again after it: a section that was not
        // in the renderer yet is not in `getContents()` either.
        setSelectedImageRenderStyle(captureImageRenderStyle(viewRef.current, src));
        if (cfi && viewRef.current) {
          await viewRef.current.goTo(cfi);
          if (selection === imageSelectionRef.current) {
            setSelectedImageRenderStyle(captureImageRenderStyle(viewRef.current, src));
          }
        }
      } catch (error) {
        console.error('Failed to load next image:', error);
      }
    }
  }, [currentImageIndex, imageList]);

  const handleCloseImage = useCallback(() => {
    imageSelectionRef.current += 1;
    setSelectedImage(null);
    setSelectedImageAlt('');
    setSelectedImageRenderStyle(null);
    setImageList([]);
    setCurrentImageIndex(0);
  }, []);

  useOpenMediaEvent(bookKey, handleImagePress, handleTablePress);

  useCapturedTurn(bookKey, viewRef);

  useFoliateEvents(viewRef.current, {
    onLoad: docLoadHandler,
    onStabilized: stabilizedHandler,
    onRelocate: progressRelocateHandler,
    onPreview: pagePreviewHandler,
    onRendererRelocate: docRelocateHandler,
    onNavigateStart: navigateStartHandler,
    onNavigateEnd: navigateEndHandler,
  });

  useEffect(() => {
    if (isViewCreated.current) return;
    isViewCreated.current = true;

    setTimeout(() => setLoading(true), 200);

    const openBook = async () => {
      console.log('Opening book', bookKey);
      await import('foliate-js/view.js');
      const view = wrappedFoliateView(document.createElement('foliate-view') as FoliateView);
      view.id = `foliate-view-${bookKey}`;
      containerRef.current?.appendChild(view);

      const viewSettings = getViewSettings(bookKey)!;
      const writingMode = viewSettings.writingMode;
      if (writingMode) {
        const settingsDir = getBookDirFromWritingMode(writingMode);
        const languageDir = getBookDirFromLanguage(bookDoc.metadata.language);
        if (settingsDir !== 'auto') {
          bookDoc.dir = settingsDir;
        } else if (languageDir !== 'auto') {
          bookDoc.dir = languageDir;
        }
      }

      if (bookDoc.rendition?.layout === 'pre-paginated' && bookDoc.sections) {
        // iPhone Duo's book pose picks the spread (see utils/duo).
        bookDoc.rendition.spread = getCurrentRendererLayout(viewSettings).spreadMode;
        setCoverSpread(bookDoc, viewSettings.keepCoverSpread);
      }

      await view.open(bookDoc);
      // make sure we can listen renderer events after opening book
      viewRef.current = view;
      setFoliateView(bookKey, view);

      const { book } = view;

      const handleTransformLoad = async (event: Event) => {
        const { detail } = event as CustomEvent<{
          isScript: boolean;
          type: string;
          href: string;
          url?: Promise<string | undefined>;
          allow?: boolean;
        }>;
        if (detail.isScript) {
          detail.allow = viewSettings.allowScript ?? false;
        }
        if (isFontType(detail.type) && detail.href?.startsWith('fonts/')) {
          const fontFileName = detail.href.split('/').pop()?.toLowerCase();
          // A cloud-only font has no file on disk yet; prefer one already loaded.
          const fonts = getAvailableFonts().filter(
            (font) =>
              !font.unavailable && font.path.split('/').pop()?.toLowerCase() === fontFileName,
          );
          const font = fonts.find((font) => font.loaded) ?? fonts[0];
          // foliate reads `detail.url` as soon as this handler returns, then
          // returns it from its async loadItem, so it waits for the promise.
          if (font) {
            detail.url = loadFont(envConfig, font.id).then(
              (font) => font.blobUrl,
              () => undefined,
            );
          }
        }
      };
      const viewWidth = appService?.isMobile ? screen.width : window.innerWidth;
      const viewHeight = appService?.isMobile ? screen.height : window.innerHeight;
      const width = viewWidth - insets.left - insets.right;
      const height = viewHeight - insets.top - insets.bottom;
      const handleTransformData = getDocTransformHandler({ width, height });
      book.transformTarget?.addEventListener('load', handleTransformLoad);
      book.transformTarget?.addEventListener('data', handleTransformData);
      removeTransformListenersRef.current = () => {
        book.transformTarget?.removeEventListener('load', handleTransformLoad);
        book.transformTarget?.removeEventListener('data', handleTransformData);
      };
      // The reader can close while view.open() is pending; its cleanup has run.
      if (unmountedRef.current) removeTransformListenersRef.current();
      view.renderer.setStyles?.(getStyles(viewSettings, undefined, getLoadedFonts()));
      applyTranslationStyle(viewSettings);

      doubleClickDisabled.current = viewSettings.disableDoubleClick!;
      const animated = viewSettings.animated!;
      const eink = viewSettings.isEink!;
      const maxBlockSize = viewSettings.maxBlockSize!;
      const screenOrientation = viewSettings.screenOrientation!;
      if (appService?.isMobileApp) {
        await lockScreenOrientation({ orientation: screenOrientation });
      }
      view.renderer.toggleAttribute('animated', animated && !eink);
      // Arms the foliate CursorAutohider — goes on the view element itself,
      // not the renderer, and is re-checked on every mousemove so the
      // ControlPanel toggle takes effect without recreating the view.
      view.toggleAttribute(
        'autohide-cursor',
        !appService?.isMobile && !!useSettingsStore.getState().settings.autohideCursor,
      );
      applyPageTurnAttributes(view, viewSettings, bookDoc.rendition?.layout === 'pre-paginated');
      // iOS WebKit composites large/persistent page layers without the Android
      // high-DPR Blink freeze, so opt this renderer into the GPU-accelerated
      // page-turn path (persistent compositor layers + no main-thread
      // rafAnimateScroll fallback) to keep 120Hz ProMotion turns smooth
      // (readest#4768).
      if (appService?.isIOSApp) {
        view.renderer.setAttribute('gpu-composite', '');
      }
      if (eink) {
        view.renderer.setAttribute('eink', '');
      } else {
        view.renderer.removeAttribute('eink');
      }
      applyEinkMode(eink);
      // Resolved after the awaits above: the Duo's pose can arrive while the
      // book opens, before the re-layout effect has a renderer to apply it to.
      const rendererLayout = getCurrentRendererLayout(viewSettings);
      const { maxColumnCount, maxInlineSize } = rendererLayout;
      if (bookDoc?.rendition?.layout === 'pre-paginated') {
        bookDoc.rendition.spread = rendererLayout.spreadMode;
        view.renderer.setAttribute('zoom', viewSettings.zoomMode);
        view.renderer.setAttribute('spread', rendererLayout.spreadMode);
        view.renderer.setAttribute('scale-factor', viewSettings.zoomLevel);
        view.renderer.setAttribute('scroll-gap', getScrollGapAttr(viewSettings.webtoonMode));
        view.renderer.toggleAttribute('lock-pan-x', !!viewSettings.lockHorizontalPan);
        if (viewSettings.lockHorizontalPan && config.panX !== undefined) {
          view.renderer.panX = config.panX;
        }
      } else {
        view.renderer.setAttribute('max-column-count', `${maxColumnCount}`);
        view.renderer.setAttribute('max-inline-size', `${maxInlineSize}px`);
        view.renderer.setAttribute('max-block-size', `${maxBlockSize}px`);
      }
      applyMarginAndGapRef.current();

      // If the URL carries ?cfi=... (e.g. opened from a deep link / annotation
      // export link), use it as the initial location instead of the saved one.
      // Only applies to the primary book — first id in the route's `ids` —
      // so parallel views don't all jump to the same CFI.
      const cfiParam = searchParams?.get('cfi');
      const idsParam =
        searchParams?.get('ids') ?? window.location.pathname.split('/reader/')[1] ?? '';
      const primaryId = idsParam.split(BOOK_IDS_SEPARATOR).filter(Boolean)[0];
      const thisId = bookKey.split('-')[0];
      const overrideLocation = cfiParam && primaryId === thisId ? cfiParam : null;

      const lastLocation = overrideLocation ?? config.location;
      if (lastLocation) {
        await view.init({ lastLocation });
      } else {
        await view.goToFraction(0);
      }
      // The reader is showing a deep-link target, not the user's actual reading
      // position. Mark the view as a preview so progress writers (auto-save,
      // cloud sync, kosync) skip until the user takes a reading action. The
      // flag clears on the first user-initiated relocate (page / scroll) in
      // docRelocateHandler below. Set before `inited` so everything that starts
      // reading on init (e.g. Auto Scroll resume) already sees the preview.
      if (overrideLocation) {
        setPreviewMode(bookKey, true);
      }
      setViewInited(bookKey, true);
      if (overrideLocation && searchParams?.get('highlight') === 'search') {
        librarySearchHighlightTimerRef.current = await showTransientHighlight(
          view,
          overrideLocation,
        );
      }
    };

    openBook();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyMarginAndGap = () => {
    // Invoked from effects/observers that can fire after the book is torn down,
    // when getViewSettings(bookKey) returns null. The `!` assertion hid that, so
    // the reads below (getViewInsets, viewSettings.showHeader) crashed on null
    // (READEST-2V). Bail: there is no view left to lay out.
    const viewSettings = getViewSettings(bookKey);
    if (!viewSettings) return;
    const viewState = getViewState(bookKey);
    const bookData = getBookData(bookKey);
    const viewInsets = getViewInsets(viewSettings);
    const showDoubleBorder = viewSettings.vertical && viewSettings.doubleBorder;
    const showDoubleBorderHeader = showDoubleBorder && viewSettings.showHeader;
    const showDoubleBorderFooter = showDoubleBorder && viewSettings.showFooter;
    const showTopHeader = viewSettings.showHeader && !viewSettings.vertical;
    const showRightHeader = viewSettings.showHeader && viewSettings.vertical;
    // The bottom band is reserved only while the footer displays something
    // there (and in scrolled mode only with Solid Footer on; otherwise the
    // info floats in pills) — see footerReservesBand. Otherwise the empty
    // reservation shows as a full-width blank bar that steals space from the
    // book text.
    const showBottomFooter = footerReservesBand(viewSettings) && !viewSettings.vertical;
    const showLeftFooter = footerReservesBand(viewSettings) && viewSettings.vertical;
    const moreTopInset = showTopHeader ? Math.max(0, 16 - insets.top) : 0;
    // Only the persistent 'minimal' card reserves a band; the 'full' one
    // auto-hides with the toolbar and overlaps instead (#5310).
    const miniPlayerClearance = viewState?.ttsEnabled
      ? getTTSMiniPlayerClearance(viewSettings, gridInsets.bottom * 0.33)
      : 0;
    const moreBottomInset = showBottomFooter
      ? Math.max(0, Math.max(miniPlayerClearance, 16) - insets.bottom)
      : Math.max(0, miniPlayerClearance);
    const baseRightInset = isIPhoneDuo ? viewInsets.right : insets.right;
    const baseLeftInset = isIPhoneDuo ? viewInsets.left : insets.left;
    const moreRightInset = showDoubleBorderHeader
      ? 32
      : showRightHeader
        ? Math.max(0, 16 - baseRightInset)
        : 0;
    const moreLeftInset = showDoubleBorderFooter
      ? 32
      : showLeftFooter
        ? Math.max(0, 16 - baseLeftInset)
        : 0;
    // The drawing dock stays up for the whole drawing session, so the text
    // makes room for it instead of running underneath.
    const drawingDock = viewState?.drawingEnabled ? getDrawingDockClearance(gridInsets) : null;
    // Vertical mode cannot scroll lines vertically out from under top/bottom
    // safe-area insets (Dynamic Island/notch, home indicator/rounded corners).
    // Preserve gridInsets.top and gridInsets.bottom while dividing out
    // foliate-js's 1.5x vertical margin multiplier so effective padding is
    // gridInsets + viewInsets * 1.5, leaving horizontal mode unchanged.
    const topMargin = viewSettings.vertical
      ? gridInsets.top / 1.5 + viewInsets.top
      : (showTopHeader ? insets.top : viewInsets.top) + moreTopInset;
    // On iPhone Duo the horizontal safe-area insets are applied to the viewer
    // container itself (see the render below), not folded into these margins:
    // the paginator treats a horizontal margin as a gutter and puts only half
    // of it (a quarter in two-column mode) on the outer edge, which left text
    // under the side status strip (#6307). Elsewhere they stay in the margins.
    const rightMargin = baseRightInset + moreRightInset;
    const bottomMargin = Math.max(
      (viewSettings.vertical
        ? gridInsets.bottom / 1.5 + viewInsets.bottom
        : showBottomFooter
          ? insets.bottom
          : viewInsets.bottom) + moreBottomInset,
      drawingDock?.bottom ?? 0,
    );
    const leftMargin = baseLeftInset + moreLeftInset;
    viewRef.current?.renderer.setAttribute('margin-top', `${topMargin}px`);
    viewRef.current?.renderer.setAttribute('margin-right', `${rightMargin}px`);
    viewRef.current?.renderer.setAttribute('margin-bottom', `${bottomMargin}px`);
    viewRef.current?.renderer.setAttribute('margin-left', `${leftMargin}px`);
    // These attributes re-render every loaded view, so a change invalidates
    // the measured screen counts. Margin changes can come from state outside
    // viewSettings (the TTS mini player's and drawing dock's bottom clearance
    // live in viewState), so neither the settings fingerprint nor the
    // ResizeObserver sees them - margins don't resize the observed element.
    // Keyed on the applied signature so re-applying the same values (this
    // runs on many triggers) keeps the current snapshot intact.
    const { columnGapPx } = getCurrentRendererLayout(viewSettings);
    const layoutSignature = `${topMargin}|${rightMargin}|${bottomMargin}|${leftMargin}|${viewSettings.gapPercent}|${columnGapPx}`;
    if (layoutSignature !== appliedLayoutSignatureRef.current) {
      appliedLayoutSignatureRef.current = layoutSignature;
      invalidateChapterScreens();
    }

    if (viewSettings.scrolled) {
      const headerVisible = showTopHeader;
      const footerVisible = showBottomFooter;
      const safeBottomPadding = appService?.hasSafeAreaInset ? gridInsets.bottom * 0.33 : 0;
      const footerBarHeight = safeBottomPadding + viewSettings.marginBottomPx;
      // topMargin, not the raw margin sum: it carries the 16px moreTopInset
      // floor, so a negative top margin keeps the scroll viewport glued to the
      // lifted header band instead of running under it (#5303).
      const scrollTop = headerVisible ? topMargin : 0;
      const scrollBottom = Math.max(
        footerVisible ? Math.max(footerBarHeight, miniPlayerClearance) : miniPlayerClearance,
        drawingDock?.bottom ?? 0,
      );
      setScrollMargins({ top: bookData?.isFixedLayout ? 0 : scrollTop, bottom: scrollBottom });
    } else {
      setScrollMargins({ top: 0, bottom: 0 });
    }
    viewRef.current?.renderer.setAttribute('gap', `${viewSettings.gapPercent}%`);
    if (columnGapPx > 0) {
      viewRef.current?.renderer.setAttribute('column-gap', `${columnGapPx}px`);
    } else {
      viewRef.current?.renderer.removeAttribute('column-gap');
    }
    viewRef.current?.renderer.setAttribute(
      'scroll-direction',
      viewSettings.scrolledDirection === 'horizontal' ? 'horizontal' : 'vertical',
    );
    if (viewSettings.scrolled) {
      viewRef.current?.renderer.setAttribute('flow', 'scrolled');
      if (viewSettings.noContinuousScroll) {
        viewRef.current?.renderer.setAttribute('no-continuous-scroll', '');
      } else {
        viewRef.current?.renderer.removeAttribute('no-continuous-scroll');
      }
    }
  };
  // openBook runs once from the mount effect and applies the margins after
  // its awaits; through this ref it uses the insets current by then, not the
  // ones from the first render (the status bar can hide while a book opens).
  const applyMarginAndGapRef = useRef(applyMarginAndGap);
  applyMarginAndGapRef.current = applyMarginAndGap;

  // The suppression below covers the whole web view, footnote popup included,
  // where instant highlighting has no hold gesture: a popup selection is made
  // with the system long-press and highlighted by the quick action (#6804).
  // The popup's overlay keeps touches off the book while it is open.
  const [footnotePopupShown, setFootnotePopupShown] = useState(false);
  useEffect(() => {
    const onFootnotePopupShown = (event: CustomEvent) => {
      const detail = event.detail as { key: string; shown: boolean };
      if (detail.key === bookKey) setFootnotePopupShown(detail.shown);
    };
    eventDispatcher.on('footnote-popup-shown', onFootnotePopupShown);
    return () => eventDispatcher.off('footnote-popup-shown', onFootnotePopupShown);
  }, [bookKey]);

  // iOS: the system long-press selection would race the instant-highlight
  // hold — WebKit consults selectability before any touch handler runs, so
  // JS-level suppression cannot win. Suppress it natively while the highlight
  // quick action owns the gesture; restore when the mode turns off, a footnote
  // popup opens, or the reader closes.
  useEffect(() => {
    if (!appService?.isIOSApp) return;
    const suppressed =
      !!viewSettings?.enableAnnotationQuickActions &&
      viewSettings?.annotationQuickAction === 'highlight' &&
      !footnotePopupShown;
    setSelectionSuppressed({ target: 'gesture', suppressed }).catch(() => {});
    return () => {
      if (suppressed) {
        setSelectionSuppressed({ target: 'gesture', suppressed: false }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    appService?.isIOSApp,
    viewSettings?.enableAnnotationQuickActions,
    viewSettings?.annotationQuickAction,
    footnotePopupShown,
  ]);

  // Android (#5427): useTextSelector keeps the system selection toolbar
  // natively suppressed while reader text is selected. If the reader closes
  // with a live selection, no selectionchange fires to lift the flag — reset
  // it here so selection menus elsewhere in the app are not muted.
  useEffect(() => {
    if (!appService?.isAndroidApp) return;
    return () => {
      setSelectionSuppressed({ target: 'menu', suppressed: false }).catch(() => {});
    };
  }, [appService?.isAndroidApp]);

  useEffect(() => {
    if (viewRef.current && viewRef.current.renderer) {
      const renderer = viewRef.current.renderer;
      const viewSettings = getViewSettings(bookKey)!;
      const pageSettings = getPageViewSettings(viewSettings);
      viewRef.current.renderer.setStyles?.(getStyles(viewSettings, undefined, getLoadedFonts()));
      const docs = viewRef.current.renderer.getContents();
      docs.forEach(({ doc }) => {
        if (bookDoc.rendition?.layout === 'pre-paginated') {
          applyFixedlayoutStyles(doc, pageSettings, undefined, bookData?.book?.format);
        }
        applyThemeModeClass(doc, isDarkMode);
        mountDarkMonochromeFilter(doc, getThemeCode().fg);
        classifyAndTagStandaloneDiagrams(doc, isDarkMode, bookData?.isFixedLayout);
        applyScrollModeClass(doc, viewSettings.scrolled || false);
        applyEinkModeAttribute(doc, viewSettings.isEink || false);
        applyScrollbarStyle(document, viewSettings.hideScrollbar || false);
      });

      if (bookData?.book?.format === 'PDF' && themeCode && renderer) {
        renderer.pageColors = getPDFPageColors(pageSettings, themeCode) ?? {};
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    themeCode,
    isDarkMode,
    viewSettings?.scrolled,
    viewSettings?.overrideColor,
    viewSettings?.transparentImageBackground,
    viewSettings?.invertImgColorInDark,
    viewSettings?.applyThemeToPDF,
    viewSettings?.contrast,
    viewSettings?.hideScrollbar,
    viewSettings?.isEink,
  ]);

  // The annotation overlay lives outside the content iframe, so its blend mode
  // has to follow the page the highlight sits on rather than the app theme: a
  // PDF keeps its own white bitmap in a dark theme unless the reader asked us
  // to darken it (#5790, #5930, #5943). Scoped to this view so the library and
  // reflowable books keep the global default from useTheme.
  useEffect(() => {
    if (!containerRef.current || !viewSettings) return;
    containerRef.current.style.setProperty(
      '--overlayer-highlight-blend-mode',
      getOverlayerBlendMode({
        isDarkMode,
        isBwEink: !!viewSettings.isEink && !viewSettings.isColorEink,
        isFixedLayout: bookDoc.rendition?.layout === 'pre-paginated',
        invertImgColorInDark: !!viewSettings.invertImgColorInDark,
        applyThemeToPDF: !!getPageViewSettings(viewSettings).applyThemeToPDF,
        format: bookData?.book?.format,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isDarkMode,
    viewSettings?.isEink,
    viewSettings?.isColorEink,
    viewSettings?.invertImgColorInDark,
    viewSettings?.applyThemeToPDF,
  ]);

  useEffect(() => {
    const contents = viewRef.current?.renderer?.getContents?.() || [];
    const vs = getViewSettings(bookKey);
    if (!vs || !appService) return;
    const bookLang = getBookData(bookKey)?.book?.primaryLanguage;
    const isFixedLayout = bookDoc.rendition?.layout === 'pre-paginated';
    if (isFixedLayout) return;
    // A settings change is the moment a fresh download may start; let the
    // one-time "Downloading…" toast fire again for it.
    wordLensToastShownRef.current = false;
    for (const { doc } of contents) {
      if (!doc) continue;
      whenSelectionClears(doc, () => {
        const latest = getViewSettings(bookKey);
        if (latest) void refreshSectionGlosses(doc, latest, buildWordLensCtx(bookLang));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    viewSettings?.wordLensEnabled,
    viewSettings?.wordLensLevel,
    viewSettings?.wordLensHintLang,
    vocabularyMarksSignature,
  ]);

  useEffect(() => {
    const mountCustomFonts = async () => {
      await loadCustomFonts(envConfig);
      getLoadedFonts().forEach((font) => {
        mountCustomFont(document, font);
        const docs = viewRef.current?.renderer.getContents();
        docs?.forEach(({ doc }) => mountCustomFont(doc, font));
      });
    };
    if (settings.customFonts) {
      mountCustomFonts();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.customFonts, envConfig]);

  useEffect(() => {
    if (!viewSettings) return;
    applyBackgroundTexture(envConfig, viewSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    viewSettings?.backgroundTextureId,
    viewSettings?.backgroundOpacity,
    viewSettings?.backgroundSize,
    applyBackgroundTexture,
  ]);

  useEffect(() => {
    if (viewRef.current && viewRef.current.renderer) {
      doubleClickDisabled.current = !!viewSettings?.disableDoubleClick;
    }
  }, [viewSettings?.disableDoubleClick]);

  useEffect(() => {
    if (!viewSettings) return;
    setImageViewerGesture(
      bookKey,
      resolveImageViewerGesture(viewSettings, !!bookData?.isFixedLayout),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, viewSettings?.imageViewerGesture, bookData?.isFixedLayout]);

  // A section can flip the writing axis mid-book — a vertical chapter inside an
  // otherwise horizontal one. `getMaxInlineSize` measures the other screen axis
  // for vertical writing, so the ceiling the renderer was opened with is the
  // wrong one from that section on.
  useEffect(() => {
    const renderer = viewRef.current?.renderer;
    if (!renderer || !viewSettings || bookDoc.rendition?.layout === 'pre-paginated') return;
    renderer.setAttribute(
      'max-inline-size',
      `${getCurrentRendererLayout(viewSettings).maxInlineSize}px`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewSettings?.vertical]);

  // The max inline size depends on the window (a near-square window trims it
  // on touch devices, and vertical writing measures the longer screen axis),
  // so a resize re-resolves it; otherwise a maximized window keeps the ceiling
  // the book opened with and leaves a band on each side (#7510). Only a changed
  // value is written, since each write re-lays out the page, and a drag is
  // resolved once it settles. Settings are read when it fires, not captured.
  useEffect(() => {
    if (bookDoc.rendition?.layout === 'pre-paginated') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const renderer = viewRef.current?.renderer;
        const viewSettings = getViewSettings(bookKey);
        if (!renderer || !viewSettings) return;
        applyRendererLayout(renderer, getCurrentRendererLayout(viewSettings), bookDoc.rendition);
      }, 150);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, bookDoc]);

  // iPhone Duo: folding, unfolding, turning the device or flipping book mode
  // changes how many pages the display shows. The paginator keeps the
  // reading position across the re-layout. The layout is resolved here from
  // the current window and insets, and only attributes that change are
  // written: each write re-lays out the page, and showing the toolbar must
  // not. Turning the device passes through a square viewport for a moment,
  // so the layout is resolved once the window has settled. Other devices
  // never get here, so their layout stays exactly the settings' (#6307).
  useEffect(() => {
    if (!isIPhoneDuo) return;
    const timer = setTimeout(() => {
      const renderer = viewRef.current?.renderer;
      if (!renderer || !viewSettings) return;
      const layout = getCurrentRendererLayout(viewSettings);
      applyRendererLayout(renderer, layout, bookDoc.rendition);
      const columnGap = layout.columnGapPx > 0 ? `${layout.columnGapPx}px` : null;
      if (renderer.getAttribute('column-gap') !== columnGap) applyMarginAndGapRef.current();
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isIPhoneDuo,
    duoPose,
    duoFold,
    // The page width the layout is sized to; insets land after the resize.
    safeAreaInsets,
    statusBarHiddenInsets,
    // Switching these writes the reader's own max inline size (ViewMenu,
    // ControlPanel), so the book pose's values are re-applied after them.
    viewSettings?.scrolled,
    viewSettings?.vertical,
    viewSettings?.duoBookMode,
    viewSettings?.maxColumnCount,
    viewSettings?.maxInlineSize,
    viewSettings?.spreadMode,
    viewSettings?.columnGapPx,
  ]);

  useEffect(() => {
    if (viewRef.current && viewRef.current.renderer && viewSettings) {
      applyMarginAndGap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    insets.top,
    insets.right,
    insets.bottom,
    insets.left,
    isIPhoneDuo,
    // getViewInsets swaps the full top/bottom bands for the compact ones once
    // the page turns sideways, so the margins follow the axis too.
    viewSettings?.vertical,
    viewSettings?.doubleBorder,
    viewSettings?.showHeader,
    viewSettings?.showFooter,
    viewSettings?.scrolled,
    viewSettings?.noContinuousScroll,
    viewState?.ttsEnabled,
    viewState?.drawingEnabled,
    // Switching Player Style changes whether a band is reserved at all.
    viewSettings?.ttsPlayerStyle,
    // footerReservesBand inputs: the band must collapse/return live when the
    // user flips these settings.
    viewSettings?.showStickyProgressBar,
    viewSettings?.solidScrolledFooter,
    viewSettings?.showRemainingTime,
    viewSettings?.showRemainingPages,
    viewSettings?.showProgressInfo,
    viewSettings?.showCurrentTime,
    viewSettings?.showCurrentBatteryStatus,
  ]);

  useEffect(() => {
    // Android WebView long-press/double-tap already selects text natively; the
    // double-tap-to-jump handler below fights it and breaks word selection.
    if (appService?.isAndroidApp) return;
    const el = viewRef.current;
    if (!el) return;
    const jump = (x: number, y: number) => {
      const doc = el.ownerDocument;
      const range =
        doc.caretRangeFromPoint?.(x, y) ??
        (() => {
          const index = doc.caretPositionFromPoint?.(x, y);
          if (!index) return null;
          const r = doc.createRange();
          r.setStart(index.offsetNode, index.offset);
          r.collapse(true);
          return r;
        })();
      if (!range) return;
      const controller = asTTSController(ttsSessionManager.getActiveSession()?.controller);
      void controller?.jumpToRange(range);
    };
    // Touch and mouse double-clicks inside a section iframe never reach this
    // document, so use Readest's own `iframe-double-click` message (the same
    // one that selects the word) and resolve the section under the point.
    const onDoubleClickMessage = (msg: MessageEvent) => {
      const data = msg.data;
      if (!data || data.bookKey !== bookKey || data.type !== 'iframe-double-click') return;
      const contents = el.renderer?.getContents?.() ?? [];
      const content = findContentAtPoint(contents, { x: data.windowX, y: data.windowY });
      if (!content) return;
      const { doc } = content;
      const range =
        doc.caretRangeFromPoint?.(data.clientX, data.clientY) ??
        (() => {
          const index = doc.caretPositionFromPoint?.(data.clientX, data.clientY);
          if (!index) return null;
          const r = doc.createRange();
          r.setStart(index.offsetNode, index.offset);
          r.collapse(true);
          return r;
        })();
      if (!range) return;
      const controller = asTTSController(ttsSessionManager.getActiveSession()?.controller);
      void controller?.jumpToRange(range);
    };
    const dbl = (event: MouseEvent) => jump(event.clientX, event.clientY);
    let last = 0;
    let lastX = 0;
    let lastY = 0;
    const touch = (event: TouchEvent) => {
      const t = event.changedTouches[0];
      if (!t) return;
      const now = Date.now();
      if (now - last < 300 && Math.hypot(t.clientX - lastX, t.clientY - lastY) < 25) {
        jump(t.clientX, t.clientY);
        last = 0;
      } else {
        last = now;
        lastX = t.clientX;
        lastY = t.clientY;
      }
    };
    el.addEventListener('dblclick', dbl);
    el.addEventListener('touchend', touch);
    window.addEventListener('message', onDoubleClickMessage);
    return () => {
      el.removeEventListener('dblclick', dbl);
      el.removeEventListener('touchend', touch);
      window.removeEventListener('message', onDoubleClickMessage);
    };
  }, [bookKey, viewRef]);

  return (
    <>
      <ImageContextMenu bookKey={bookKey} />
      {selectedImage && (
        <ImageViewer
          gridInsets={gridInsets}
          src={selectedImage}
          caption={selectedImageAlt}
          renderStyle={selectedImageRenderStyle}
          onClose={handleCloseImage}
          onPrevious={currentImageIndex > 0 ? handlePreviousImage : undefined}
          onNext={currentImageIndex < imageList.length - 1 ? handleNextImage : undefined}
        />
      )}
      {selectedTableHtml && (
        <TableViewer
          gridInsets={gridInsets}
          html={selectedTableHtml}
          isDarkMode={isDarkMode}
          onClose={() => setSelectedTableHtml(null)}
        />
      )}
      <ExternalLinkConfirm view={viewRef.current} />
      <div
        ref={containerRef}
        role='main'
        aria-label={_('Book Content')}
        className={clsx(
          'foliate-viewer absolute h-[100%] w-[100%] focus:outline-hidden',
          viewState?.loading && 'bg-base-100',
        )}
        style={{
          paddingTop: scrollMargins.top,
          paddingBottom: scrollMargins.bottom,
          // Keep the whole page area inside the horizontal safe area (#6307).
          ...(isIPhoneDuo
            ? {
                left: `${gridInsets.left}px`,
                width: `calc(100% - ${gridInsets.left + gridInsets.right}px)`,
              }
            : {}),
        }}
        {...mouseHandlers}
        {...touchHandlers}
      />
      {autoscrollAnchor && <AutoscrollIndicator anchor={autoscrollAnchor} />}
      {/* The copy of the page being read during a page wipe (revealPageWipe):
          over the page, under its header, footer and the controls. Kept
          after a session ends, until the turn back under the copy lands. */}
      <div ref={autoScroll.wipeCopyRef} className='pointer-events-none absolute inset-0' />
      {autoScroll.active && autoScroll.wipe && (
        <>
          {/* The edge of a page wipe, moved by useAutoScroll every frame: the
              next page is pulled over the page being read like a blind, down
              horizontal lines and across vertical ones in reading order, and
              its edge casts a short shadow onto that page, with a lit rim on
              dark themes. E-ink gets a plain 1px line (the global rule drops
              `shadow-`). */}
          <div aria-hidden className='pointer-events-none absolute inset-0 z-10 overflow-hidden'>
            <div
              ref={autoScroll.wipeLineRef}
              className={clsx(
                'absolute left-0 top-0',
                'theme-dark:from-black/55 eink:border-base-content from-black/30 to-transparent',
                'data-[axis=h]:not-eink:bg-linear-to-b data-[axis=h]:theme-dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.4)] data-[axis=h]:eink:border-t data-[axis=h]:h-2',
                'data-[axis=rtl]:not-eink:bg-linear-to-l data-[axis=rtl]:theme-dark:shadow-[inset_-1px_0_0_rgb(255_255_255/0.4)] data-[axis=rtl]:eink:border-r data-[axis=rtl]:w-2 data-[axis=rtl]:-translate-x-full',
                'data-[axis=ltr]:not-eink:bg-linear-to-r data-[axis=ltr]:theme-dark:shadow-[inset_1px_0_0_rgb(255_255_255/0.4)] data-[axis=ltr]:eink:border-l data-[axis=ltr]:w-2',
              )}
            />
          </div>
        </>
      )}
      {autoScroll.active && (
        <AutoScrollControl
          bookKey={bookKey}
          paused={autoScroll.paused}
          speed={autoScroll.speed}
          onTogglePause={autoScroll.togglePause}
          onAdjustSpeed={autoScroll.adjustSpeed}
          onStop={autoScroll.stop}
          gridInsets={gridInsets}
        />
      )}
      <BrightnessOverlay visible={overlayVisible} level={overlayLevel} />
      {autoScroll.active && (
        <AutoScrollSpeedOverlay visible={speedOverlayVisible} speed={autoScroll.speed} />
      )}
      <ParagraphControl bookKey={bookKey} viewRef={viewRef} gridInsets={gridInsets} />
      {((!docLoaded.current && loading) || navigating || viewState?.loading) && (
        <div className='absolute left-0 top-0 z-10 flex h-full w-full items-center justify-center'>
          <Spinner loading={true} />
        </div>
      )}
      <PositionFollowers bookKey={bookKey} viewRef={viewRef} />
      {toastMessage && (
        <div className='fixed bottom-4 left-1/2 -translate-x-1/2 z-50 animate-in fade-in slide-up-2'>
          <div className='rounded-lg bg-base-100/95 px-4 py-2 text-sm text-base-content shadow-lg backdrop-blur-md eink:border'>
            {toastMessage}
          </div>
        </div>
      )}
      {(capsuleStatus || preparingWindow) && (
        <div
          onPointerDown={handleCapsulePointerDown}
          className={clsx(
            'fixed z-[200] pointer-events-auto flex flex-col items-start gap-1',
            capsuleDragging && 'select-none',
          )}
          style={{
            left: capsulePos?.x ?? 16,
            top: capsulePos?.y ?? 72,
          }}
        >
          {/* Collapsed capsule — always visible on scanned books */}
          <div
            onClick={() => {
              if (!wasDrag.current) setCapsuleOpen((o) => !o);
              wasDrag.current = false;
            }}
            className={clsx(
              'rounded-full border bg-base-100/90 px-3 py-1 text-sm text-base-content shadow-sm backdrop-blur-md flex items-center gap-1.5 cursor-pointer',
              capsuleStatus?.error && 'border-error/40',
            )}
          >
            {preparingWindow ? (
              <>
                <span className='inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-base-content/30 border-t-base-content' />
                <span className='text-base-content/60 tabular-nums whitespace-nowrap'>
                  {preparingWindow.readyCount} / {preparingWindow.windowSize}
                </span>
                {preparingWindow.engine && (
                  <span className='text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap'>
                    {preparingWindow.engine}
                  </span>
                )}
              </>
            ) : capsuleStatus?.error ? (
              <>
                <span className='text-error'>!</span>
                <span className='font-medium text-base-content'>OCR</span>
                <span className='text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap'>
                  {capsuleStatus.engine ?? 'Waiting…'}
                </span>
              </>
            ) : capsuleStatus && capsuleStatus.progress >= 100 && capsuleStatus.text === 'Ready' ? (
              <>
                <span className='text-success'>✓</span>
                <span className='font-medium text-base-content'>OCR</span>
                <span className='text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap'>
                  {capsuleStatus.engine ?? 'Waiting…'}
                </span>
              </>
            ) : (
              <>
                <span
                  className={clsx(
                    capsuleStatus?.text?.startsWith('Scanning') ? 'animate-spin' : '',
                    'inline-block h-3 w-3 shrink-0 rounded-full border-2 border-base-content/30 border-t-base-content',
                  )}
                />
                <span className='font-medium text-base-content'>OCR</span>
                <span className='text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap'>
                  {Math.min(99, capsuleStatus?.progress ?? 0)}%
                </span>
                {capsuleStatus?.engine && (
                  <span className='text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap'>
                    {capsuleStatus.engine}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Expanded popover — all controls in one place */}
          {capsuleOpen && (
            <div
              className='mt-2 rounded-lg border bg-base-100/95 p-3 text-sm text-base-content shadow-lg backdrop-blur-md eink:border'
              style={{
                minWidth: 'min(240px, calc(100vw - 24px))',
                maxWidth: 'min(320px, calc(100vw - 24px))',
                maxHeight: '65vh',
                overflowY: 'auto',
              }}
            >
              {/* 10-page sliding-window progress */}
              {preparingWindow && (
                <div className='mb-3'>
                  <div className='flex justify-between mb-1 text-sm text-base-content/60 tabular-nums'>
                    <span>
                      Pages {preparingWindow.start}–{preparingWindow.end}
                    </span>
                    <span>
                      {preparingWindow.readyCount} / {preparingWindow.windowSize}
                    </span>
                  </div>
                  <progress
                    className='progress progress-primary w-full h-2 rounded-full'
                    value={preparingWindow.readyCount}
                    max={preparingWindow.windowSize}
                  />
                  <div className='flex justify-between mt-1.5 text-sm text-base-content/50'>
                    <button
                      type='button'
                      disabled={!startNowEnabled}
                      onClick={() => startNowRef.current?.()}
                      className={clsx(
                        'btn btn-xs btn-ghost',
                        !startNowEnabled && 'opacity-50 pointer-events-none',
                      )}
                    >
                      {_('Start Now')}
                    </button>
                    <button
                      type='button'
                      onClick={() => {
                        (
                          bookData?.bookDoc as { ocrCancel?: () => void } | undefined
                        )?.ocrCancel?.();
                        queueRef.current?.cancelAll();
                        setPreparingWindow(null);
                        setStartNowEnabled(false);
                        pagePReadyResolver.current?.();
                        if (!capsuleStatus?.error && capsuleStatus?.progress !== 100) {
                          setCapsuleStatus(null);
                        }
                      }}
                      className='btn btn-xs btn-ghost'
                    >
                      {_('Cancel')}
                    </button>
                  </div>
                </div>
              )}

              {/* Engine status & diagnostics */}
              {capsuleStatus && (
                <div className='mb-3'>
                  <div className='flex items-center gap-2 mb-1'>
                    <span className='text-sm text-base-content/70'>{_('Engine')}</span>
                    <span
                      className={clsx(
                        'text-base-content/60 text-sm tabular-nums shrink-0 whitespace-nowrap',
                        capsuleStatus.error
                          ? 'text-error'
                          : capsuleStatus.progress >= 100 && capsuleStatus.text === 'Ready'
                            ? 'text-success'
                            : 'text-warning',
                      )}
                    >
                      {capsuleStatus.engine ?? 'Waiting…'}
                    </span>
                  </div>
                  <div className='max-h-16 overflow-y-auto whitespace-normal break-words text-sm text-base-content/60 leading-snug'>
                    {summarizeOcrError(capsuleStatus.fallbackReason ?? capsuleStatus.text ?? '—')}
                  </div>
                  <div className='mt-1.5 select-text break-all rounded bg-base-200/70 p-1.5 font-mono text-[11px] leading-snug text-base-content/70 max-h-20 overflow-y-auto'>
                    {ocrDebugInfo || 'No OCR diagnostics yet'}
                  </div>
                </div>
              )}

              {/* Quick controls */}
              <div className='flex flex-wrap gap-1'>
                <button
                  type='button'
                  aria-pressed={ocrLang === 'ar'}
                  className={clsx(
                    'btn btn-xs',
                    ocrLang === 'ar'
                      ? 'bg-base-content text-base-100'
                      : 'bg-base-200 text-base-content',
                  )}
                  onClick={() => {
                    setOcrLang('ar');
                    const book = bookData?.bookDoc as
                      | {
                          ocrSetLang?: (lang: 'ar' | 'en') => void;
                          ocrPage?: (
                            i: number,
                            d: Document,
                            opts?: { force?: boolean },
                          ) => Promise<boolean>;
                        }
                      | undefined;
                    book?.ocrSetLang?.('ar');
                    void retryCurrentVisiblePage('ar');
                  }}
                >
                  AR
                </button>
                <button
                  type='button'
                  aria-pressed={ocrLang === 'en'}
                  className={clsx(
                    'btn btn-xs',
                    ocrLang === 'en'
                      ? 'bg-base-content text-base-100'
                      : 'bg-base-200 text-base-content',
                  )}
                  onClick={() => {
                    setOcrLang('en');
                    const book = bookData?.bookDoc as
                      | {
                          ocrSetLang?: (lang: 'ar' | 'en') => void;
                          ocrPage?: (
                            i: number,
                            d: Document,
                            opts?: { force?: boolean },
                          ) => Promise<boolean>;
                        }
                      | undefined;
                    book?.ocrSetLang?.('en');
                    void retryCurrentVisiblePage('en');
                  }}
                >
                  EN
                </button>
                <button
                  type='button'
                  className='btn btn-xs btn-ghost'
                  onClick={() => {
                    void (
                      bookData?.bookDoc as { ocrClearCache?: () => Promise<void> }
                    )?.ocrClearCache?.();
                  }}
                >
                  {_('Clear cache')}
                </button>
                <button
                  type='button'
                  className='btn btn-xs btn-ghost'
                  onClick={() => {
                    void retryCurrentVisiblePage();
                  }}
                >
                  {_('Retry')}
                </button>
                <button
                  type='button'
                  className='btn btn-xs btn-ghost'
                  onClick={() => {
                    if (navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(ocrDebugInfo);
                    } else {
                      const ta = document.createElement('textarea');
                      ta.value = ocrDebugInfo;
                      document.body.appendChild(ta);
                      ta.select();
                      try {
                        document.execCommand('copy');
                      } catch {}
                      document.body.removeChild(ta);
                    }
                    setToastMessage('Debug copied');
                  }}
                >
                  {_('Copy debug')}
                </button>
                <button
                  type='button'
                  className='btn btn-xs btn-ghost px-2'
                  onClick={() => setCapsuleOpen(false)}
                >
                  {_('Collapse')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};

export default FoliateViewer;
