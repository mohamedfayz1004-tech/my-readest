import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PdfDocLike } from '@/services/ocr/pdfRender';
import type { ViewportLike } from '@/services/ocr/ocrGeometry';

const invokeMock = vi.hoisted(() => vi.fn());
const bytes = (value: string): number[] => Array.from(new TextEncoder().encode(value));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => true }));

import { tryNativeParsePdf } from '@/utils/tauriPdfBridge';
import { getBookDocPageCount } from '@/utils/book';

const XMP = `<?xpacket begin=""?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">XMP Title</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>Alice</rdf:li><rdf:li>Bob</rdf:li></rdf:Seq></dc:creator>
      <dc:language><rdf:Bag><rdf:li>en</rdf:li><rdf:li>fr</rdf:li></rdf:Bag></dc:language>
      <dc:publisher><rdf:Bag><rdf:li>Readest</rdf:li></rdf:Bag></dc:publisher>
    </rdf:Description>
    <rdf:Description
      xmlns:calibre="http://calibre-ebook.com/xmp-namespace"
      xmlns:calibreSI="http://calibre-ebook.com/xmp-namespace-series-index">
      <calibre:series rdf:parseType="Resource">
        <rdf:value>Native Series</rdf:value>
        <calibreSI:series_index>2.00</calibreSI:series_index>
      </calibre:series>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>`;

describe('tryNativeParsePdf', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'parse_pdf_metadata') {
        return {
          partialMd5: 'native-hash',
          info: {
            title: bytes('Info Title'),
            author: bytes('Info Author'),
            subject: bytes('Info Subject'),
          },
          xmp: bytes(XMP),
          pageCount: 7,
        };
      }
      if (command === 'render_pdf_cover') {
        return {
          coverBase64: btoa('jpeg-cover'),
          coverMime: 'image/jpeg',
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
  });

  it('carries the native page count as one section per page (#6662)', async () => {
    const parsed = await tryNativeParsePdf(
      '/storage/emulated/0/Books/example.pdf',
      undefined,
      'android',
    );

    expect(getBookDocPageCount(parsed!.bookDoc, 'PDF')).toBe(7);
  });

  it('gets metadata from Rust and the first-page cover from Android without a JS File read', async () => {
    const openedFile = {
      name: 'example.pdf',
      getNativeLocation: () => ({ path: '/data/user/0/com.bilingify.readest/cache/example.pdf' }),
    } as unknown as File;
    const parsed = await tryNativeParsePdf(
      'content://com.android.fileexplorer.documents/document/42',
      openedFile,
      'android',
    );

    expect(invokeMock).toHaveBeenNthCalledWith(1, 'parse_pdf_metadata', {
      filePath: '/data/user/0/com.bilingify.readest/cache/example.pdf',
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'render_pdf_cover', {
      payload: {
        filePath: '/data/user/0/com.bilingify.readest/cache/example.pdf',
        maxLongEdge: 512,
      },
    });
    expect(parsed?.partialMd5).toBe('native-hash');
    expect(parsed?.bookDoc.metadata).toMatchObject({
      title: 'XMP Title',
      author: ['Alice', 'Bob'],
      language: 'enfr',
      publisher: 'Readest',
      description: 'Info Subject',
      belongsTo: { series: { name: 'Native Series', position: '2.00' } },
    });
    const cover = await parsed?.bookDoc.getCover();
    expect(cover?.type).toBe('image/jpeg');
    expect(await cover?.text()).toBe('jpeg-cover');
  });

  it('does not enable the native PDF path outside Android', async () => {
    expect(await tryNativeParsePdf('/Users/me/example.pdf', undefined, 'macos')).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('does not send remote URLs to native filesystem commands', async () => {
    const remoteFile = new File(['pdf content'], 'remote.pdf', { type: 'application/pdf' });

    expect(
      await tryNativeParsePdf('https://example.com/remote.pdf', remoteFile, 'android'),
    ).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('uses a directly opened Android content URI without falling back to pdf.js', async () => {
    const contentUri =
      'content://com.android.externalstorage.documents/document/primary%3ABooks%2Fdocument.pdf';
    const contentFile = Object.assign(
      new File(['pdf content'], 'document.pdf', { type: 'application/pdf' }),
      { getNativeLocation: () => ({ path: contentUri }) },
    );

    await expect(tryNativeParsePdf(contentUri, contentFile, 'android')).resolves.not.toBeNull();
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'parse_pdf_metadata', {
      filePath: contentUri,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'render_pdf_cover', {
      payload: { filePath: contentUri, maxLongEdge: 512 },
    });
  });

  it('keeps the native path when metadata parsing fails but the cover succeeds', async () => {
    invokeMock.mockRejectedValueOnce(new Error('unsupported PDF'));
    const parsed = await tryNativeParsePdf('/sdcard/Books/broken.pdf', undefined, 'android');
    expect(parsed?.partialMd5).toBeUndefined();
    expect(await parsed?.bookDoc.getCover()).toBeInstanceOf(Blob);
  });

  it('rejects instead of falling back to pdf.js when both native readers fail', async () => {
    invokeMock.mockRejectedValue(new Error('unsupported PDF'));
    await expect(
      tryNativeParsePdf('/sdcard/Books/broken.pdf', undefined, 'android'),
    ).rejects.toThrow('Native PDF metadata and cover extraction failed');
  });
});

describe('native PDF OCR adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(255),
      }),
    } as unknown as CanvasRenderingContext2D);
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'parse_pdf_metadata') {
        return { partialMd5: 'native-hash', info: {}, pageCount: 3 };
      }
      if (command === 'render_pdf_cover') {
        return { coverBase64: btoa('jpeg-cover'), coverMime: 'image/jpeg' };
      }
      if (command === 'render_pdf_page') {
        return {
          pageBase64: btoa('fake-png-page-data'),
          pageMime: 'image/png',
          width: 612,
          height: 792,
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('getPDFDoc returns a PdfDocLike that getPage resolves', async () => {
    const parsed = await tryNativeParsePdf('/sdcard/Books/example.pdf', undefined, 'android');
    const doc = parsed!.bookDoc as unknown as { getPDFDoc: () => PdfDocLike };
    const pdfDoc = doc.getPDFDoc();
    expect(typeof pdfDoc.getPage).toBe('function');
    const page = await pdfDoc.getPage(0);
    expect(typeof page.getViewport).toBe('function');
    expect(typeof page.render).toBe('function');
  });

  it('getPDFPage returns a PdfPageLike with working viewport', async () => {
    const parsed = await tryNativeParsePdf('/sdcard/Books/example.pdf', undefined, 'android');
    const doc = parsed!.bookDoc as unknown as {
      getPDFPage: (
        index: number,
      ) => Promise<{ getViewport: (p: { scale: number; rotation: number }) => ViewportLike }>;
    };
    const page = await doc.getPDFPage(0);
    const viewport = page.getViewport({ scale: 1.5, rotation: 0 });
    expect(viewport.width).toBeGreaterThan(0);
    expect(viewport.height).toBeGreaterThan(0);
  });

  it('render_pdf_page is invoked with correct payload', async () => {
    const parsed = await tryNativeParsePdf('/sdcard/Books/example.pdf', undefined, 'android');
    const doc = parsed!.bookDoc as unknown as { getPDFDoc: () => PdfDocLike };
    const pdfDoc = doc.getPDFDoc();
    const page = await pdfDoc.getPage(0);
    const viewport = page.getViewport({ scale: 1.5, rotation: 0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d')!;

    // Fire render without awaiting the Image load; just verify invoke payload.
    void page.render({ canvasContext: ctx, viewport }).promise;
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledWith('render_pdf_page', {
      payload: {
        filePath: '/sdcard/Books/example.pdf',
        pageNumber: 0,
        maxLongEdge: Math.ceil(Math.max(viewport.width, viewport.height)),
      },
    });
  });

  it('getPDFDoc throws when nativePath is unavailable', async () => {
    invokeMock.mockRejectedValueOnce(new Error('no native path'));
    const parsed = await tryNativeParsePdf(
      'https://example.com/remote.pdf',
      new File(['pdf content'], 'remote.pdf', { type: 'application/pdf' }),
      'android',
    );
    expect(parsed).toBeNull();
  });
});

describe('native PDF viewport + text layer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(255),
      }),
    } as unknown as CanvasRenderingContext2D);
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'parse_pdf_metadata') {
        return { partialMd5: 'native-hash', info: {}, pageCount: 3 };
      }
      if (command === 'render_pdf_cover') {
        return { coverBase64: btoa('jpeg-cover'), coverMime: 'image/jpeg' };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('convertToViewportPoint / convertToPdfPoint are exact inverses with Y-flip at all scales', async () => {
    const parsed = await tryNativeParsePdf('/sdcard/Books/example.pdf', undefined, 'android');
    const doc = parsed!.bookDoc as unknown as { getPDFPage: (index: number) => Promise<any> };
    const page = await doc.getPDFPage(0);

    for (const scale of [0.5, 1.5, 2.0]) {
      const viewport = page.getViewport({ scale, rotation: 0 });
      expect(viewport.width).toBe(612 * scale);
      expect(viewport.height).toBe(792 * scale);
      const pageHeightAtScale = 792 * scale;

      // Round-trip: pdf point -> viewport -> pdf
      const pdfPoint = [100, 700];
      const vp = viewport.convertToViewportPoint(pdfPoint[0], pdfPoint[1]);
      expect(vp[0]).toBe(100 * scale);
      expect(vp[1]).toBe(pageHeightAtScale - 700 * scale);
      const back = viewport.convertToPdfPoint(vp[0]!, vp[1]!);
      expect(back[0]!).toBeCloseTo(pdfPoint[0]!, 6);
      expect(back[1]!).toBeCloseTo(pdfPoint[1]!, 6);

      // Exact top/bottom edge mapping: pdf (x, 0) -> viewport (x*scale, height*scale);
      // pdf (x, pageHeight) -> viewport (x*scale, 0)
      const topEdge = viewport.convertToViewportPoint(100, 0);
      expect(topEdge[0]).toBe(100 * scale);
      expect(topEdge[1]).toBe(pageHeightAtScale);
      const bottomEdge = viewport.convertToViewportPoint(100, 792);
      expect(bottomEdge[0]).toBe(100 * scale);
      expect(bottomEdge[1]).toBe(0);
    }
  });

  it('getTextContent never calls get_pdf_page_text and returns empty items', async () => {
    const parsed = await tryNativeParsePdf('/sdcard/Books/example.pdf', undefined, 'android');
    const doc = parsed!.bookDoc as unknown as { getPDFPage: (index: number) => Promise<any> };
    const page = await doc.getPDFPage(0);

    // Before getViewport: empty text layer
    const before = await page.getTextContent();
    expect(before).toEqual({ items: [], styles: {} });

    // After getViewport: still empty text layer (no native text extraction)
    page.getViewport({ scale: 1, rotation: 0 });
    const after = await page.getTextContent();
    expect(after).toEqual({ items: [], styles: {} });

    // invokeMock must never have been called with 'get_pdf_page_text'
    const calls = (invokeMock as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls).not.toContain('get_pdf_page_text');
  });
});
