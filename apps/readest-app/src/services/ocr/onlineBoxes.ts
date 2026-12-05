import type { OCRBBox } from './types';

export type RawBox = [number, number, number, number];

/** Detect the model's coordinate space and convert boxes to canvas px. */
export const normalizeOnlineBoxes = (
  boxes: RawBox[],
  width: number,
  height: number,
  forcePermille = false,
): OCRBBox[] => {
  const vals = boxes.flat().filter((v) => Number.isFinite(v));
  const maxV = vals.length ? Math.max(...vals) : 0;
  const space: 'fraction' | 'permille' | 'pixels' = forcePermille
    ? 'permille'
    : maxV <= 1.5
      ? 'fraction'
      : maxV <= 1000
        ? 'permille'
        : 'pixels';
  // Text lines are wider than tall. If most boxes look taller-than-wide under
  // the prompt's [ymin,xmin,ymax,xmax] reading, the model used [xmin,ymin,xmax,ymax].
  let yFirst = 0;
  let xFirst = 0;
  for (const b of boxes) {
    if (b[3] - b[1] >= b[2] - b[0]) yFirst++;
    else xFirst++;
  }
  const swap = xFirst > yFirst;
  const kx = space === 'pixels' ? 1 : space === 'fraction' ? width : width / 1000;
  const ky = space === 'pixels' ? 1 : space === 'fraction' ? height : height / 1000;
  return boxes.map((b) => {
    const ymin = (swap ? b[1] : b[0]) * ky;
    const xmin = (swap ? b[0] : b[1]) * kx;
    const ymax = (swap ? b[3] : b[2]) * ky;
    const xmax = (swap ? b[2] : b[3]) * kx;
    const cl = (v: number, max: number) => Math.round(Math.max(0, Math.min(max, v)));
    return {
      x0: cl(Math.min(xmin, xmax), width),
      y0: cl(Math.min(ymin, ymax), height),
      x1: cl(Math.max(xmin, xmax), width),
      y1: cl(Math.max(ymin, ymax), height),
    };
  });
};
