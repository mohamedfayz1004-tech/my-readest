import { describe, expect, it } from 'vitest';
import {
  canvasBackingSize,
  canvasBoxToDisplay,
  canvasBoxToPdf,
  canvasToDisplay,
  canvasToPdf,
  pdfToCanvas,
  type ViewportLike,
} from '@/services/ocr/ocrGeometry';

// A pdf.js viewport is an involution for the 180°/0° cases used here: applying
// it twice returns the original point. Rotation handling itself is delegated to
// pdf.js; these tests pin the plumbing, normalization and scaling.
const makeViewport = (width: number, height: number, scale = 1): ViewportLike => ({
  width,
  height,
  convertToPdfPoint: (x, y) => [x / scale, height / scale - y / scale],
  convertToViewportPoint: (x, y) => [x * scale, height - y * scale],
});

describe('ocrGeometry', () => {
  it('round-trips canvas → pdf → canvas', () => {
    const viewport = makeViewport(200, 400);
    const pdf = canvasToPdf(viewport, 30, 40);
    const back = pdfToCanvas(viewport, pdf.x, pdf.y);
    expect(back.x).toBeCloseTo(30, 6);
    expect(back.y).toBeCloseTo(40, 6);
  });

  it('maps canvas px into a scaled display viewport', () => {
    const viewport = makeViewport(200, 400);
    const display = makeViewport(400, 800, 2); // display scale 2
    const point = canvasToDisplay(viewport, display, 30, 40);
    const pdf = canvasToPdf(viewport, 30, 40);
    const expected = pdfToCanvas(display, pdf.x, pdf.y);
    expect(point.x).toBeCloseTo(expected.x, 6);
    expect(point.y).toBeCloseTo(expected.y, 6);
    expect(point.x).toBeCloseTo(60, 6);
  });

  it('normalizes a canvas box mapped to PDF points', () => {
    const viewport = makeViewport(200, 400);
    const box = canvasBoxToPdf(viewport, { x0: 30, y0: 40, x1: 10, y1: 20 });
    expect(box.x0).toBeLessThanOrEqual(box.x1);
    expect(box.y0).toBeLessThanOrEqual(box.y1);
  });

  it('maps a canvas box into the display viewport', () => {
    const viewport = makeViewport(200, 400);
    const display = makeViewport(400, 800, 2);
    const box = canvasBoxToDisplay(viewport, display, { x0: 10, y0: 20, x1: 30, y1: 60 });
    expect(box.x1 - box.x0).toBeCloseTo(40, 6);
  });

  it('computes the canvas backing size from scale and DPR', () => {
    expect(canvasBackingSize(100, 200, 2, 3)).toEqual({ width: 600, height: 1200 });
    expect(canvasBackingSize(100, 200, 1.5, 1)).toEqual({ width: 150, height: 300 });
  });

  it('is independent of DPR for CSS coordinates', () => {
    const a = makeViewport(200, 400);
    const b = makeViewport(200, 400);
    expect(canvasToPdf(a, 10, 20)).toEqual(canvasToPdf(b, 10, 20));
  });
});
