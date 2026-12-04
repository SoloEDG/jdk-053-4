import { ellipsePolygon, maskArea, polygonCentroid, rasterizePolygon } from './geometry';
import { extractContours } from './contourExtract';
import type { Contour, CountParams } from './types';

// The built-in examples are small synthetic powder patches rendered by the
// browser (see scenarioFrames.ts). Their traced contours are constructed from
// the same geometry the renderer draws, so the counting engine has honest
// polygon / area data without any manual annotation step.

export type BlobSpec = {
  cx: number; cy: number; rx: number; ry: number; seed: number;
  /** Brightness tone used by the canvas renderer. */
  tone: 'cyan' | 'amber' | 'green' | 'blue';
  /** Soft glow radius multiplier for rendering only. */
  glow?: number;
};

export type FrameSpec = {
  id: string;
  name: string;
  layer: number;
  blobs: BlobSpec[];
  /** When true the frame is the narrative "merged blob" frame: its contours
   *  are extracted from the union of the blobs. */
  merged?: boolean;
  note?: string;
};

export type ScenarioSeed = {
  id: string;
  title: string;
  tagline: string;
  description: string;
  width: number;
  height: number;
  params: CountParams;
  frames: FrameSpec[];
  /** Contour id prefix owner map is derived from frame ids. */
  contourSource: 'geometry';
};

export const MERGE_SPLIT_SCENARIO: ScenarioSeed = {
  id: 'merge-split',
  title: '两颗粒 · 合成一团再分开（5 焦层全帧）',
  tagline: '两个亮轮廓在中间焦位合并为一个轮廓，隔两层重新分开',
  description:
    '小片粉末中的两颗颗粒 P、Q：第 1–2 层各自为独立亮轮廓；第 3 层焦位上两者的亮缘合成同一个合并轮廓；第 4–5 层再次分开。合并轮廓可由两颗共同解释，共享像素只计一次。',
  width: 720,
  height: 540,
  params: { driftPerLayer: 64, areaMin: 1200, areaMax: 6000 },
  frames: [
    { id: 'ms-f1', name: 'merge-split-1 · 焦层 1', layer: 0, blobs: [
      { cx: 292, cy: 268, rx: 24, ry: 20, seed: 11, tone: 'cyan' },
      { cx: 428, cy: 272, rx: 24, ry: 20, seed: 22, tone: 'amber' } ] },
    { id: 'ms-f2', name: 'merge-split-2 · 焦层 2', layer: 1, blobs: [
      { cx: 300, cy: 270, rx: 30, ry: 25, seed: 11, tone: 'cyan' },
      { cx: 420, cy: 270, rx: 30, ry: 25, seed: 22, tone: 'amber' } ] },
    { id: 'ms-f3', name: 'merge-split-3 · 焦层 3（合并）', layer: 2, merged: true, blobs: [
      { cx: 318, cy: 270, rx: 46, ry: 38, seed: 11, tone: 'cyan', glow: 1.5 },
      { cx: 402, cy: 270, rx: 46, ry: 38, seed: 22, tone: 'amber', glow: 1.5 } ] },
    { id: 'ms-f4', name: 'merge-split-4 · 焦层 4（再分开）', layer: 3, blobs: [
      { cx: 306, cy: 270, rx: 30, ry: 25, seed: 11, tone: 'cyan' },
      { cx: 414, cy: 270, rx: 30, ry: 25, seed: 22, tone: 'amber' } ] },
    { id: 'ms-f5', name: 'merge-split-5 · 焦层 5', layer: 4, blobs: [
      { cx: 298, cy: 268, rx: 24, ry: 20, seed: 11, tone: 'cyan' },
      { cx: 422, cy: 272, rx: 24, ry: 20, seed: 22, tone: 'amber' } ] },
  ],
  contourSource: 'geometry',
};

export const MISSING_GAP_SCENARIO: ScenarioSeed = {
  id: 'missing-gap',
  title: '中间缺拍 · 两侧最近配对的面积冲突',
  tagline: '第 3 层缺拍：跨缺口的最近配对逐条成立，组合却超出重叠区可分配面积',
  description:
    '同一对颗粒的焦序列在中间缺了一层（层坐标 0、1、3、4）。缺拍前第 2 层两个亮轮廓已合成同一个合并团；缺口后第 4 层两侧重新出现两个大而分开的亮轮廓，第 5 层回到常规大小。跨缺口把最近配对整体固化为两条轨道时，两侧独立轮廓的面积合计超过合并轮廓可分配的重叠区——该组合不相容，可证计数只能落在区间内。',
  width: 720,
  height: 540,
  params: { driftPerLayer: 64, areaMin: 1400, areaMax: 5200 },
  frames: [
    { id: 'mg-f1', name: 'missing-gap-1 · 焦层 1', layer: 0, blobs: [
      { cx: 300, cy: 270, rx: 28, ry: 23, seed: 31, tone: 'cyan' },
      { cx: 420, cy: 270, rx: 28, ry: 23, seed: 42, tone: 'amber' } ] },
    { id: 'mg-f2', name: 'missing-gap-2 · 焦层 2（合并团）', layer: 1, merged: true, note: '缺拍前最后一层：两个亮轮廓合成一个合并轮廓', blobs: [
      { cx: 330, cy: 270, rx: 38, ry: 32, seed: 31, tone: 'cyan', glow: 1.4 },
      { cx: 390, cy: 270, rx: 38, ry: 32, seed: 42, tone: 'amber', glow: 1.4 } ] },
    { id: 'mg-f4', name: 'missing-gap-4 · 焦层 4（缺口后分开）', layer: 3, blobs: [
      { cx: 300, cy: 270, rx: 42, ry: 36, seed: 31, tone: 'cyan', glow: 1.2 },
      { cx: 420, cy: 270, rx: 42, ry: 36, seed: 42, tone: 'amber', glow: 1.2 } ] },
    { id: 'mg-f5', name: 'missing-gap-5 · 焦层 5', layer: 4, blobs: [
      { cx: 306, cy: 270, rx: 30, ry: 26, seed: 31, tone: 'cyan' },
      { cx: 414, cy: 270, rx: 30, ry: 26, seed: 42, tone: 'amber' } ] },
  ],
  contourSource: 'geometry',
};

export const SCENARIOS: ScenarioSeed[] = [MISSING_GAP_SCENARIO, MERGE_SPLIT_SCENARIO];

function contourName(frameName: string, index: number, total: number, merged: boolean): string {
  const base = frameName.split(' · ')[0]?.replace(/\s/g, '') ?? 'frame';
  if (merged) return `${base} · 合并轮廓 M`;
  return `${base} · C${index + 1}${total > 1 ? '' : ''}`;
}

/**
 * Build the pre-traced Contour records for a scenario. Separate frames get one
 * ellipse polygon per blob; merged frames get contours extracted from the
 * rasterized union of the blobs (a single honest merged outline).
 */
export function buildScenarioContours(seed: ScenarioSeed): Contour[] {
  const contours: Contour[] = [];
  seed.frames.forEach((frame, frameIndex) => {
    if (frame.merged) {
      const mask = new Uint8Array(seed.width * seed.height);
      for (const blob of frame.blobs) {
        const poly = ellipsePolygon(blob.cx, blob.cy, blob.rx, blob.ry, 44, 0.035, blob.seed);
        const m = rasterizePolygon(poly, seed.width, seed.height);
        for (let i = 0; i < mask.length; i++) if (m[i]) mask[i] = 1;
      }
      const loops = extractContours(mask, seed.width, seed.height, 120, 1.4);
      loops.forEach((points, i) => {
        const area = maskArea(rasterizePolygon(points, seed.width, seed.height));
        contours.push({
          id: `${frame.id}-M${i + 1}`,
          frameId: frame.id,
          frameIndex,
          layer: frame.layer,
          name: contourName(frame.name, i, loops.length, true),
          points,
          area,
          centroid: polygonCentroid(points),
          source: 'scenario',
          width: seed.width,
          height: seed.height,
        });
      });
    } else {
      frame.blobs.forEach((blob, i) => {
        const points = ellipsePolygon(blob.cx, blob.cy, blob.rx, blob.ry, 40, 0.035, blob.seed);
        const area = maskArea(rasterizePolygon(points, seed.width, seed.height));
        contours.push({
          id: `${frame.id}-C${i + 1}`,
          frameId: frame.id,
          frameIndex,
          layer: frame.layer,
          name: contourName(frame.name, i, frame.blobs.length, false),
          points,
          area,
          centroid: polygonCentroid(points),
          source: 'scenario',
          width: seed.width,
          height: seed.height,
        });
      });
    }
  });
  return contours;
}
