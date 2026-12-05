// Android PDF import bridge.
//
// Importing needs only catalog metadata and a first-page thumbnail. Running
// foliate-js's full PDF reader for that work initializes pdf.js, its worker,
// the page tree, and potentially every source range. This bridge keeps the
// source file native: Rust reads the catalog through a memory map, while
// Android renders page one from a seekable file descriptor.
import { invoke } from '@tauri-apps/api/core';
import { isTauriAppPlatform } from '@/services/environment';
import type { BookDoc, BookMetadata } from '@/libs/document';
import type { OsPlatform } from '@/types/system';
import type { PdfDocLike, PdfPageLike } from '@/services/ocr/pdfRender';
import type { ViewportLike } from '@/services/ocr/ocrGeometry';

const COVER_MAX_LONG_EDGE = 512;
const OCR_MAX_EDGE = 2500;

interface RustPdfInfo {
  title?: number[] | Uint8Array | null;
  author?: number[] | Uint8Array | null;
  subject?: number[] | Uint8Array | null;
}

interface RustParsedPdfMetadata {
  partialMd5: string;
  info: RustPdfInfo;
  xmp?: number[] | Uint8Array | null;
  pageCount?: number;
}

interface NativePdfCover {
  coverBase64?: string | null;
  coverMime?: string | null;
}

interface RenderedPdfPage {
  pageBase64?: string | null;
  pageMime?: string | null;
  width: number;
  height: number;
}

interface NativePdfTextItem {
  str: string;
  x: number; // PDF user-space x (bottom-left origin)
  y: number; // PDF user-space y (bottom-left origin)
  width: number;
  height: number;
  fontSize: number;
  fontName: string;
  dir: 'ltr' | 'rtl';
  hasEOL: boolean;
}

export interface NativeParsedPdf {
  partialMd5?: string;
  bookDoc: BookDoc;
}

interface NativeLocationFile extends File {
  getNativeLocation?(): { path: string };
}

const coverFromBase64 = (cover?: NativePdfCover): Blob | null => {
  if (!cover?.coverBase64 || !cover.coverMime) return null;
  const binary = atob(cover.coverBase64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: cover.coverMime });
};

const pageFromBase64 = (page?: RenderedPdfPage): { width: number; height: number } | null => {
  if (!page?.pageBase64 || !page.pageMime) return null;
  return { width: page.width, height: page.height };
};

/**
 * Native Android PDF page renderer implementing the pdf.js `PdfPageLike`
 * subset used by OCR. Pages are rendered through the Tauri native bridge
 * (`PdfRenderer`) into PNG bitmaps, then drawn onto an offscreen canvas.
 * `getTextContent` returns `[]` so scanned pages are classified cleanly by
 * `scannedPage.ts` without DOM race conditions.
 */
class NativePdfPage implements PdfPageLike {
  private readonly filePath: string;
  private readonly pageNumber: number;
  private readonly pageWidth: number; // PDF points
  private readonly pageHeight: number; // PDF points
  private viewportWidth = 0; // canvas px at current scale
  private viewportHeight = 0; // canvas px at current scale

  constructor(filePath: string, pageNumber: number, pageWidth: number, pageHeight: number) {
    this.filePath = filePath;
    this.pageNumber = pageNumber;
    this.pageWidth = pageWidth;
    this.pageHeight = pageHeight;
  }

  getViewport(params: { scale: number; rotation: number }): ViewportLike {
    const { scale } = params;
    this.viewportWidth = this.pageWidth * scale;
    this.viewportHeight = this.pageHeight * scale;
    const pageHeightAtScale = this.pageHeight * scale;
    return {
      width: this.viewportWidth,
      height: this.viewportHeight,
      convertToPdfPoint: (x: number, y: number): number[] => [
        x / scale,
        this.pageHeight - y / scale,
      ],
      convertToViewportPoint: (x: number, y: number): number[] => [
        x * scale,
        pageHeightAtScale - y * scale,
      ],
    };
  }

  /** Returns pdf.js-shaped TextContent built from pdfium text items/chars.
   * Skips empty/whitespace-only strings. Transform maps pdfium bottom-up PDF
   * user-space into pdf.js transform convention (negative yScale) consistently
   * with the page viewport; convertToViewportPoint then flips Y to viewport
   * top-down CSS px. */
  async getTextContent(): Promise<{
    items: Array<{
      str: string;
      dir: string;
      width: number;
      height: number;
      transform: number[];
      fontName: string;
      hasEOL: boolean;
    }>;
    styles: {};
  }> {
    if (this.viewportWidth === 0 || this.viewportHeight === 0) {
      return { items: [], styles: {} };
    }
    const scale = this.viewportWidth / this.pageWidth;
    const raw = await invoke<NativePdfTextItem[]>('get_pdf_page_text', {
      filePath: this.filePath,
      pageNumber: this.pageNumber,
      scale,
    });
    const items = raw
      .filter((item) => item.str.trim().length > 0)
      .map((item) => ({
        str: item.str,
        dir: item.dir,
        width: item.width * scale,
        height: item.height * scale,
        transform: [
          item.fontSize * scale,
          0,
          0,
          -item.fontSize * scale,
          item.x * scale,
          item.y * scale,
        ],
        fontName: item.fontName,
        hasEOL: item.hasEOL,
      }));
    return { items, styles: {} };
  }

  render(params: { canvasContext: CanvasRenderingContext2D; viewport: ViewportLike }): {
    promise: Promise<void>;
  } {
    const { canvasContext, viewport } = params;
    const maxLongEdge = Math.min(Math.max(viewport.width, viewport.height), OCR_MAX_EDGE);

    const promise = (async () => {
      const rendered = await invoke<RenderedPdfPage>('render_pdf_page', {
        payload: {
          filePath: this.filePath,
          pageNumber: this.pageNumber,
          maxLongEdge: Math.ceil(maxLongEdge),
        },
      });
      const dims = pageFromBase64(rendered);
      if (!dims) {
        throw new Error('OCR: native PDF page render returned no image');
      }
      const bitmap = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('OCR: failed to load rendered page image'));
        img.src = `data:${rendered.pageMime};base64,${rendered.pageBase64}`;
      });
      canvasContext.drawImage(
        bitmap,
        0,
        0,
        bitmap.width,
        bitmap.height,
        0,
        0,
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );
    })();

    return { promise };
  }
}

/**
 * Native Android PDF document implementing `PdfDocLike` used by OCR.
 * Delegates page rendering to `NativePdfPage`.
 */
class NativePdfDoc implements PdfDocLike {
  private readonly filePath: string;
  private readonly pageCount: number;
  private readonly pages = new Map<number, NativePdfPage>();

  constructor(filePath: string, pageCount: number) {
    this.filePath = filePath;
    this.pageCount = pageCount;
  }

  getPage(pageNumber: number): Promise<PdfPageLike> {
    if (pageNumber < 0 || pageNumber >= this.pageCount) {
      throw new Error(`OCR: page ${pageNumber} out of range (pageCount=${this.pageCount})`);
    }
    let page = this.pages.get(pageNumber);
    if (!page) {
      // Page dimensions in PDF points (1/72 inch). We don't have them yet
      // without rendering, so use a 1:1 placeholder; getViewport scales them.
      page = new NativePdfPage(this.filePath, pageNumber, 612, 792);
      this.pages.set(pageNumber, page);
    }
    return Promise.resolve(page);
  }
}

// One placeholder section per page: the import-time page count of a PDF is
// its section count, as in the reader.
const buildBookDocStub = (
  metadata: BookMetadata,
  pageCount: number,
  cover: Blob | null,
  nativePath?: string,
): BookDoc =>
  ({
    metadata,
    rendition: {},
    dir: 'ltr',
    toc: [],
    sections: Array.from({ length: pageCount }, () => ({ size: 0, linear: '' })),
    splitTOCHref: () => [null, null],
    getCover: async () => cover,
    pdf: nativePath ? new NativePdfDoc(nativePath, pageCount) : undefined,
    getPDFDoc: () => {
      if (!nativePath) {
        throw new Error('OCR: native Android PDF path does not expose a pdf.js document');
      }
      return new NativePdfDoc(nativePath, pageCount);
    },
    getPDFPage: async (pageIndex: number) => {
      if (!nativePath) {
        throw new Error('OCR: native Android PDF path does not expose pdf.js pages');
      }
      return new NativePdfPage(nativePath, pageIndex, 612, 792);
    },
    getPDFLayout: () => {
      if (!nativePath) {
        throw new Error('OCR: native Android PDF path does not support OCR page layout');
      }
      return { pageCount };
    },
  }) as unknown as BookDoc;

/**
 * Open the Android import-only path. `null` means the path is ineligible, not
 * that Android should fall back to pdf.js. Once eligible, partial native
 * failures keep whatever metadata/cover succeeded; if both native readers
 * reject the file, import fails instead of reading the whole PDF in JS.
 */
export const tryNativeParsePdf = async (
  filePath: string | undefined,
  file: File | undefined,
  osPlatform: OsPlatform | undefined,
): Promise<NativeParsedPdf | null> => {
  if (!filePath || !isTauriAppPlatform() || osPlatform !== 'android') {
    return null;
  }

  // Xiaomi's picker uses a file-explorer content URI. NativeAppService has
  // already copied that URI to a cache file by the time this bridge runs, so
  // use NativeFile's resolved path instead of handing the content URI to Rust
  // or PdfRenderer. Folder imports already arrive as absolute paths.
  const openedPath = (file as NativeLocationFile | undefined)?.getNativeLocation?.().path;
  const nativePath =
    openedPath?.startsWith('/') || openedPath?.startsWith('content://')
      ? openedPath
      : filePath.startsWith('/')
        ? filePath
        : undefined;
  if (!nativePath || !/\.pdf$/i.test(file?.name || nativePath)) return null;

  const [metadataResult, coverResult] = await Promise.allSettled([
    invoke<RustParsedPdfMetadata>('parse_pdf_metadata', { filePath: nativePath }),
    invoke<NativePdfCover>('render_pdf_cover', {
      payload: { filePath: nativePath, maxLongEdge: COVER_MAX_LONG_EDGE },
    }),
  ]);
  if (metadataResult.status === 'rejected' && coverResult.status === 'rejected') {
    throw new Error('Native PDF metadata and cover extraction failed');
  }

  const rust = metadataResult.status === 'fulfilled' ? metadataResult.value : undefined;
  const cover = coverResult.status === 'fulfilled' ? coverFromBase64(coverResult.value) : null;
  const pdfMetadataModule = (await import('foliate-js/pdf.js')) as unknown as {
    parsePDFMetadata: (input: {
      info?: RustPdfInfo;
      xmp?: number[] | Uint8Array | null;
    }) => BookMetadata;
  };
  return {
    partialMd5: rust?.partialMd5,
    bookDoc: buildBookDocStub(
      pdfMetadataModule.parsePDFMetadata({ info: rust?.info, xmp: rust?.xmp }),
      rust?.pageCount ?? 0,
      cover,
      nativePath,
    ),
  };
};
