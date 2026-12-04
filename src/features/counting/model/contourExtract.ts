import { simplifyPolygon, type Pt } from './geometry';

/**
 * Extract closed contour polygons from a binary mask using marching squares
 * followed by segment stitching. Coordinates are in pixel-grid units matching
 * the rasterizer / canvas coordinate convention.
 */
export function extractContours(mask: Uint8Array, width: number, height: number, minPixels = 24, simplifyEpsilon = 1.6): Pt[][] {
  type Seg = { a: Pt; b: Pt };
  const segs: Seg[] = [];
  const value = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : mask[y * width + x]);

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const tl = value(x, y);
      const tr = value(x + 1, y);
      const bl = value(x, y + 1);
      const br = value(x + 1, y + 1);
      const caseIndex = (tl ? 1 : 0) | (tr ? 2 : 0) | (br ? 4 : 0) | (bl ? 8 : 0);
      if (caseIndex === 0 || caseIndex === 15) continue;
      // Edge midpoints (binary mask => contour runs between pixel centers).
      const top: Pt = { x: x + 0.5, y };
      const right: Pt = { x: x + 1, y: y + 0.5 };
      const bottom: Pt = { x: x + 0.5, y: y + 1 };
      const left: Pt = { x, y: y + 0.5 };
      const edgePoint = (edge: number): Pt => [top, right, bottom, left][edge];
      // Edge ids: 0 top, 1 right, 2 bottom, 3 left.
      const pairs: number[] = {
        1: [3, 0],   // TL
        2: [0, 1],   // TR
        3: [3, 1],   // TL+TR
        4: [1, 2],   // BR
        5: [3, 0, 1, 2], // TL+BR saddle
        6: [0, 2],   // TR+BR
        7: [3, 2],   // TL+TR+BR
        8: [2, 3],   // BL
        9: [0, 2],   // TL+BL
        10: [0, 1, 2, 3], // TR+BL saddle
        11: [1, 2],  // TL+TR+BL
        12: [1, 3],  // BL+BR
        13: [0, 1],  // TL+BL+BR
        14: [0, 3],  // TR+BL+BR
      }[caseIndex] ?? [];
      for (let i = 0; i < pairs.length; i += 2) {
        segs.push({ a: edgePoint(pairs[i]), b: edgePoint(pairs[i + 1]) });
      }
    }
  }

  const key = (p: Pt) => `${Math.round(p.x * 100) / 100},${Math.round(p.y * 100) / 100}`;
  const adjacency = new Map<string, number[]>();
  segs.forEach((seg, i) => {
    for (const p of [seg.a, seg.b]) {
      const k = key(p);
      if (!adjacency.has(k)) adjacency.set(k, []);
      adjacency.get(k)!.push(i);
    }
  });

  const used = new Uint8Array(segs.length);
  const loops: Pt[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    const loop: Pt[] = [];
    let current = i;
    let startKey = key(segs[i].a);
    let guard = 0;
    while (current !== -1 && guard++ < segs.length + 4) {
      used[current] = 1;
      const seg = segs[current];
      // Walk so that we leave through the endpoint not matching the previous point.
      const fromKey = loop.length === 0 ? key(seg.a) : key(loop[loop.length - 1]);
      const nextPoint = key(seg.a) === fromKey ? seg.b : seg.a;
      loop.push({ ...nextPoint });
      const nextKey = key(nextPoint);
      if (nextKey === startKey) break;
      const candidates = adjacency.get(nextKey) ?? [];
      current = candidates.find(idx => !used[idx]) ?? -1;
    }
    if (loop.length >= 6) {
      const area = Math.abs(loop.reduce((s, p, i2) => {
        const q = loop[(i2 + 1) % loop.length];
        return s + p.x * q.y - q.x * p.y;
      }, 0)) / 2;
      if (area >= minPixels) {
        const simplified = simplifyPolygon(loop, simplifyEpsilon);
        if (simplified.length >= 3) loops.push(simplified);
      }
    }
  }
  return loops;
}

/** Threshold an RGBA ImageData-like buffer into a luminance mask. */
export function brightnessMask(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number, threshold: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum >= threshold) mask[i] = 1;
  }
  return mask;
}
