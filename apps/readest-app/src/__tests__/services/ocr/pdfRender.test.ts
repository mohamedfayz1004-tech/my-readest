import { describe, expect, it, vi } from 'vitest';
import { computeInkRatio, renderPageToCanvas } from '@/services/ocr/pdfRender';

const rgba = (pixels: number, fill: (index: number) => number): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const value = fill(i);
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return data;
};

describe('computeInkRatio', () => {
  it('returns 0 for an all-white image', () => {
    expect(
      computeInkRatio(
        rgba(100, () => 255),
        10,
        10,
      ),
    ).toBe(0);
  });

  it('returns 1 for an all-black image', () => {
    expect(
      computeInkRatio(
        rgba(100, () => 0),
        10,
        10,
      ),
    ).toBe(1);
  });

  it('returns the fraction of non-white pixels', () => {
    const data = rgba(100, (i) => (i < 25 ? 0 : 255));
    expect(computeInkRatio(data, 10, 10)).toBeCloseTo(0.25, 6);
  });

  it('treats near-white as white', () => {
    expect(
      computeInkRatio(
        rgba(10, () => 250),
        5,
        2,
      ),
    ).toBe(0);
  });

  it('returns 0 for an empty image', () => {
    expect(computeInkRatio(new Uint8ClampedArray(0), 0, 0)).toBe(0);
  });

  describe('renderPageToCanvas', () => {
    const pdfPage = {
      getViewport: () => ({
        width: 100,
        height: 100,
      }),
      render: () => ({ promise: Promise.resolve() }),
    };
    const pdfDoc = { getPage: async () => pdfPage };

    it('requires a real PDFDocumentProxy with .getPage', async () => {
      // An iframe HTML Document is NOT a PDFDocumentProxy: it has no .getPage.
      const iframeDoc = new DOMParser().parseFromString('<p>hello</p>', 'text/html');
      await expect(
        renderPageToCanvas(iframeDoc as never, 1, { scale: 1, dpr: 1, rotation: 0 }),
      ).rejects.toThrow(/getPage is not a function/);
    });

    it('renders when given a real getPage-capable doc', async () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: () => {},
        getImageData: () => ({ data: new Uint8ClampedArray(0) }),
      } as unknown as CanvasRenderingContext2D);
      const rendered = await renderPageToCanvas(pdfDoc as never, 1, {
        scale: 1,
        dpr: 1,
        rotation: 0,
      });
      expect(rendered.canvas).toBeInstanceOf(HTMLCanvasElement);
      expect(rendered.viewport).toEqual({ width: 100, height: 100 });
    });
  });
});
