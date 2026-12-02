// Pure coordinate mapping between the OCR canvas, PDF user space and the
// display viewport. Every function is side-effect free so it can be unit tested
// with a fake pdf.js viewport.
//
// Symbols (per the integration plan §2):
//   PDF user space : points, origin bottom-left
//   canvas px      : backing pixels of the render canvas, origin top-left
//   CSS px         : display viewport pixels
//   S              : render scale (canvas px per CSS px)
//   DPR            : device pixel ratio (canvas backing only, never CSS)
//   R              : rotation in {0,90,180,270}
//   C              : cropBox (applied by pdf.js inside getViewport)

/** The subset of a pdf.js PageViewport this module relies on. */
export interface ViewportLike {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
  convertToViewportPoint(x: number, y: number): number[];
}

export interface Point {
  x: number;
  y: number;
}

export const canvasToPdf = (viewport: ViewportLike, x: number, y: number): Point => {
  const [px, py] = viewport.convertToPdfPoint(x, y);
  return { x: px ?? 0, y: py ?? 0 };
};

export const pdfToCanvas = (viewport: ViewportLike, x: number, y: number): Point => {
  const [cx, cy] = viewport.convertToViewportPoint(x, y);
  return { x: cx ?? 0, y: cy ?? 0 };
};

/** Canvas backing px → display CSS px (via PDF points). */
export const canvasToDisplay = (
  viewport: ViewportLike,
  displayViewport: ViewportLike,
  x: number,
  y: number,
): Point => {
  const pdf = canvasToPdf(viewport, x, y);
  return pdfToCanvas(displayViewport, pdf.x, pdf.y);
};

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const normalizeBox = (a: Point, b: Point): Box => ({
  x0: Math.min(a.x, b.x),
  y0: Math.min(a.y, b.y),
  x1: Math.max(a.x, b.x),
  y1: Math.max(a.y, b.y),
});

/** Map an axis-aligned canvas box to PDF points (rotation-safe via corners). */
export const canvasBoxToPdf = (viewport: ViewportLike, box: Box): Box => {
  const a = canvasToPdf(viewport, box.x0, box.y0);
  const b = canvasToPdf(viewport, box.x1, box.y1);
  return normalizeBox(a, b);
};

/** Map a PDF-points box into the display viewport CSS px. */
export const pdfBoxToDisplay = (displayViewport: ViewportLike, box: Box): Box => {
  const a = pdfToCanvas(displayViewport, box.x0, box.y0);
  const b = pdfToCanvas(displayViewport, box.x1, box.y1);
  return normalizeBox(a, b);
};

/** Canvas box → display CSS box in one step. */
export const canvasBoxToDisplay = (
  viewport: ViewportLike,
  displayViewport: ViewportLike,
  box: Box,
): Box => pdfBoxToDisplay(displayViewport, canvasBoxToPdf(viewport, box));

/** Backing size of a render canvas for a given CSS size, scale and DPR. */
export const canvasBackingSize = (
  cssWidth: number,
  cssHeight: number,
  scale: number,
  dpr: number,
): { width: number; height: number } => ({
  width: Math.round(cssWidth * scale * dpr),
  height: Math.round(cssHeight * scale * dpr),
});
