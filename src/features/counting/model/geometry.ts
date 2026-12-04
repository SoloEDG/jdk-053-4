// Pure geometry for contour counting. No DOM dependencies so the solver can be
// exercised from Node as well as the browser.

export type Pt = { x: number; y: number };

export type ContourShape = {
  id: string;
  /** Closed polygon vertices in the frame's own pixel coordinates. */
  points: Pt[];
  /** Frame pixel dimensions (used for full-frame masks). */
  width: number;
  height: number;
  /** Projection offset applied when mapping the frame into reference coordinates. */
  offset?: Pt;
};

export function polygonArea(points: Pt[]): number {
  if (points.length < 3) return 0;
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

/** Area-weighted centroid of a polygon (falls back to vertex average). */
export function polygonCentroid(points: Pt[]): Pt {
  if (points.length === 0) return { x: 0, y: 0 };
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    twice += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(twice) < 1e-9) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + p.y, 0) / points.length,
    };
  }
  return { x: cx / (3 * twice), y: cy / (3 * twice) };
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Translate a point from frame-local coordinates into the shared reference frame. */
export function projectPoint(p: Pt, offset?: Pt): Pt {
  return { x: p.x + (offset?.x ?? 0), y: p.y + (offset?.y ?? 0) };
}

/** Scanline rasterization of a closed polygon into a full-frame Uint8Array mask. */
export function rasterizePolygon(points: Pt[], width: number, height: number, shift: Pt = { x: 0, y: 0 }): Uint8Array {
  const mask = new Uint8Array(width * height);
  if (points.length < 3) return mask;
  const poly = points.map(p => ({ x: p.x + shift.x, y: p.y + shift.y }));
  let minY = Math.floor(Math.min(...poly.map(p => p.y)));
  let maxY = Math.ceil(Math.max(...poly.map(p => p.y)));
  minY = Math.max(0, minY);
  maxY = Math.min(height - 1, maxY);
  for (let y = minY; y <= maxY; y++) {
    const yc = y + 0.5;
    const crossings: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
        const t = (yc - a.y) / (b.y - a.y);
        crossings.push(a.x + t * (b.x - a.x));
      }
    }
    crossings.sort((u, v) => u - v);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(crossings[i] - 0.5));
      const x1 = Math.min(width - 1, Math.floor(crossings[i + 1] - 0.5));
      for (let x = x0; x <= x1; x++) mask[y * width + x] = 1;
    }
  }
  return mask;
}

export function maskArea(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

/** Number of pixels set in both masks (same full-frame coordinate grid). */
export function maskIntersection(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  let count = 0;
  for (let i = 0; i < n; i++) if (a[i] && b[i]) count++;
  return count;
}

/** Shift a full-frame mask by integer pixels (positive x/y moves content right/down). */
export function shiftMask(mask: Uint8Array, width: number, height: number, dx: number, dy: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  for (let y = 0; y < height; y++) {
    const ty = y + sy;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < width; x++) {
      const tx = x + sx;
      if (tx < 0 || tx >= width) continue;
      out[ty * width + tx] = mask[y * width + x];
    }
  }
  return out;
}

export type BBox = { x0: number; y0: number; x1: number; y1: number };

/** Bounding box of set pixels in a mask (null if empty). */
export function maskBBox(mask: Uint8Array, width: number, height: number): BBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Intersection area of two masks, looping only over the overlap of bboxes. */
export function maskIntersectionFast(a: Uint8Array, b: Uint8Array, width: number, height: number, ba?: BBox | null, bb?: BBox | null): number {
  const boxA = ba ?? maskBBox(a, width, height);
  const boxB = bb ?? maskBBox(b, width, height);
  if (!boxA || !boxB) return 0;
  const x0 = Math.max(boxA.x0, boxB.x0);
  const y0 = Math.max(boxA.y0, boxB.y0);
  const x1 = Math.min(boxA.x1, boxB.x1);
  const y1 = Math.min(boxA.y1, boxB.y1);
  if (x0 > x1 || y0 > y1) return 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) if (a[row + x] && b[row + x]) count++;
  }
  return count;
}

/** Duplicate (overlap multiplicity) area of 2 masks = |A|+|B|-|A∪B| = |A∩B|. */
export function overlapDuplicateArea2(a: Uint8Array, b: Uint8Array, width: number, height: number, ba?: BBox | null, bb?: BBox | null): number {
  return maskIntersectionFast(a, b, width, height, ba, bb);
}

/**
 * Intersection area of two masks after integer translations (sx,sy), computed
 * only over the overlap of their translated bounding boxes.
 */
export function shiftedIntersectionArea(
  a: Uint8Array, ba: BBox | null, sa: Pt,
  b: Uint8Array, bb: BBox | null, sb: Pt,
  width: number, height: number,
): number {
  if (!ba || !bb) return 0;
  const sax = Math.round(sa.x), say = Math.round(sa.y);
  const sbx = Math.round(sb.x), sby = Math.round(sb.y);
  const ax0 = ba.x0 + sax, ay0 = ba.y0 + say, ax1 = ba.x1 + sax, ay1 = ba.y1 + say;
  const bx0 = bb.x0 + sbx, by0 = bb.y0 + sby, bx1 = bb.x1 + sbx, by1 = bb.y1 + sby;
  const x0 = Math.max(ax0, bx0), y0 = Math.max(ay0, by0);
  const x1 = Math.min(ax1, bx1), y1 = Math.min(ay1, by1);
  if (x0 > x1 || y0 > y1) return 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const ay = y - say;
    const by = y - sby;
    if (ay < 0 || ay >= height || by < 0 || by >= height) continue;
    const ar = ay * width;
    const br = by * width;
    for (let x = x0; x <= x1; x++) {
      const ax = x - sax;
      const bx = x - sbx;
      if (ax < 0 || ax >= width || bx < 0 || bx >= width) continue;
      if (a[ar + ax] && b[br + bx]) count++;
    }
  }
  return count;
}

/** Union area of masks. */
export function maskUnionArea(masks: Uint8Array[]): number {
  if (masks.length === 0) return 0;
  const out = new Uint8Array(masks[0].length);
  for (const m of masks) for (let i = 0; i < out.length; i++) if (m[i]) out[i] = 1;
  return maskArea(out);
}

/**
 * Ellipse polygon used by the built-in synthetic scenario. `rx/ry` are radii in
 * image pixels; vertices are sampled around the ellipse (slight deterministic
 * wobble keeps outlines from looking like perfect vector shapes).
 */
export function ellipsePolygon(cx: number, cy: number, rx: number, ry: number, segments = 40, wobble = 0.04, seed = 1): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const w = 1 + wobble * Math.sin(seed * 12.9898 + i * 78.233) * 0.5 + wobble * Math.sin(i * 3.1 + seed);
    pts.push({ x: cx + Math.cos(a) * rx * w, y: cy + Math.sin(a) * ry * w });
  }
  return pts;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Distance from point to polygon boundary (for click hit tolerance). */
export function distanceToPolygon(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const qx = a.x + t * dx;
    const qy = a.y + t * dy;
    best = Math.min(best, Math.hypot(p.x - qx, p.y - qy));
  }
  return best;
}

/** Ramer–Douglas–Peucker simplification for hand-drawn / extracted contours. */
export function simplifyPolygon(points: Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let maxDist = 0;
    let index = -1;
    const a = points[first];
    const b = points[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    for (let i = first + 1; i < last; i++) {
      const p = points[i];
      const d = len2 === 0 ? distance(p, a) : Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / Math.sqrt(len2);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1 && maxDist > epsilon) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
