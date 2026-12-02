// PDF page rendering for OCR (integration plan §2/§10).
//
// Rendering uses the pdf.js page already loaded by the reader; this module only
// depends on the small slice of the pdf.js API it needs, so it is testable with
// fakes and never mutates the source document.

import type { ViewportLike } from './ocrGeometry';

export interface RenderParams {
  /** Render scale S (canvas px per CSS px). */
  scale: number;
  /** Device pixel ratio; multiplies the backing store only. */
  dpr: number;
  /** Rotation in {0,90,180,270}. */
  rotation: number;
}

export interface PdfPageLike {
  getViewport(params: { scale: number; rotation: number }): ViewportLike;
  render(params: { canvasContext: CanvasRenderingContext2D; viewport: ViewportLike }): {
    promise: Promise<void>;
  };
}

export interface PdfDocLike {
  getPage(pageNumber: number): Promise<PdfPageLike>;
}

export interface RenderedPage {
  canvas: HTMLCanvasElement;
  viewport: ViewportLike;
}

export const renderPageToCanvas = async (
  doc: PdfDocLike,
  pageNumber: number,
  params: RenderParams,
): Promise<RenderedPage> => {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({
    scale: params.scale * params.dpr,
    rotation: params.rotation,
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('OCR: unable to acquire a 2D canvas context');
  await page.render({ canvasContext: context, viewport }).promise;
  return { canvas, viewport };
};

/** Fraction of non-white pixels in RGBA data (pure; used by tests and the thumbnail path). */
export const computeInkRatio = (
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): number => {
  const pixels = width * height;
  if (pixels === 0) return 0;
  let ink = 0;
  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    const r = data[offset] ?? 255;
    const g = data[offset + 1] ?? 255;
    const b = data[offset + 2] ?? 255;
    if (r < 245 || g < 245 || b < 245) ink++;
  }
  return ink / pixels;
};

/** Ink ratio of a rendered canvas via a 64px thumbnail. Requires a DOM canvas. */
export const inkRatioFromCanvas = (canvas: HTMLCanvasElement, sample = 64): number => {
  const thumb = document.createElement('canvas');
  thumb.width = sample;
  thumb.height = Math.max(1, Math.round((canvas.height / canvas.width) * sample));
  const context = thumb.getContext('2d');
  if (!context) return 0;
  context.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  const { data } = context.getImageData(0, 0, thumb.width, thumb.height);
  return computeInkRatio(data, thumb.width, thumb.height);
};
