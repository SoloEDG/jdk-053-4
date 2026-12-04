import {
  distance,
  maskArea,
  maskUnionArea,
  maskBBox,
  overlapDuplicateArea2,
  polygonCentroid,
  rasterizePolygon,
  shiftMask,
  shiftedIntersectionArea,
  type BBox,
  type Pt,
} from './geometry';
import type {
  Assignment,
  Conflict,
  Contour,
  ContourAllocation,
  CountParams,
  PairConstraint,
  SolveResult,
  TrackWitness,
  LinkCheck,
} from './types';

export type OffsetMap = Record<string, Pt>;

type Edge = { from: string; to: string; gap: number; distance: number; budget: number };

type SearchContext = {
  contours: Contour[];
  byId: Map<string, Contour>;
  groups: Contour[][];
  params: CountParams;
  constraints: PairConstraint[];
  offsets: OffsetMap;
  masks: Map<string, Uint8Array>;
  bboxes: Map<string, BBox | null>;
  projectedCenters: Map<string, Pt>;
  edgesByFrom: Map<string, Edge[]>;
  boundaryEdges: Edge[][]; // one list per boundary between consecutive groups
  separatePairs: Set<string>;
  samePairs: Array<{ a: string; b: string; id: string }>;
};

const pairKey = (a: string, b: string) => [a, b].sort().join('|');

function contourMask(c: Contour, offsets: OffsetMap): Uint8Array {
  const off = offsets[c.frameId] ?? { x: 0, y: 0 };
  return rasterizePolygon(c.points, c.width ?? 9999, c.height ?? 9999, off);
}

function projectedCenter(c: Contour, offsets: OffsetMap): Pt {
  const off = offsets[c.frameId] ?? { x: 0, y: 0 };
  const centroid = c.centroid ?? polygonCentroid(c.points);
  return { x: centroid.x + off.x, y: centroid.y + off.y };
}

export function buildContext(contours: Contour[], params: CountParams, constraints: PairConstraint[], offsets: OffsetMap): SearchContext {
  const byId = new Map(contours.map(c => [c.id, c]));
  const masks = new Map<string, Uint8Array>();
  const bboxes = new Map<string, BBox | null>();
  const projectedCenters = new Map<string, Pt>();
  for (const c of contours) {
    const mask = contourMask(c, offsets);
    masks.set(c.id, mask);
    bboxes.set(c.id, maskBBox(mask, c.width ?? 9999, c.height ?? 9999));
    projectedCenters.set(c.id, projectedCenter(c, offsets));
  }

  const frameIndexes = [...new Set(contours.map(c => c.frameIndex))].sort((a, b) => a - b);
  const groups = frameIndexes.map(fi => contours.filter(c => c.frameIndex === fi).sort((a, b) => a.id.localeCompare(b.id)));

  const edgesByFrom = new Map<string, Edge[]>();
  const boundaryEdges: Edge[][] = [];
  for (let i = 0; i < groups.length - 1; i++) {
    const list: Edge[] = [];
    for (const a of groups[i]) {
      const fromList: Edge[] = [];
      for (const b of groups[i + 1]) {
        const gap = Math.max(1, b.layer - a.layer);
        const d = distance(projectedCenters.get(a.id)!, projectedCenters.get(b.id)!);
        const budget = params.driftPerLayer * gap;
        if (d <= budget + 1e-6) {
          const edge: Edge = { from: a.id, to: b.id, gap, distance: d, budget };
          list.push(edge);
          fromList.push(edge);
        }
      }
      edgesByFrom.set(a.id, fromList);
    }
    boundaryEdges.push(list);
  }

  const separatePairs = new Set<string>();
  const samePairs: SearchContext['samePairs'] = [];
  for (const k of constraints) {
    if (k.kind === 'separate') separatePairs.add(pairKey(k.a, k.b));
    else samePairs.push({ a: k.a, b: k.b, id: k.id });
  }

  return { contours, byId, groups, params, constraints, offsets, masks, bboxes, projectedCenters, edgesByFrom, boundaryEdges, separatePairs, samePairs };
}

export function minMultiplicityOf(c: Contour, areaMax: number): number {
  return Math.max(1, Math.ceil(c.area / Math.max(1, areaMax)));
}

function multiplicityCap(c: Contour, areaMin: number): number {
  return Math.max(1, Math.min(6, Math.ceil(c.area / Math.max(1, areaMin)) + 1));
}

/** Overlap budget from the covering tracks' anchor footprints. */
function overlapBudget(ctx: SearchContext, c: Contour, tracks: TrackWitness[], cover: Record<string, number>): { room: number; anchorSum: number } {
  const coverTracks = tracks.filter(t => t.contourIds.includes(c.id));
  const W = c.width ?? 9999;
  const H = c.height ?? 9999;
  type Geom = { mask: Uint8Array; box: BBox | null; shift: Pt; area: number };
  const geoms: Geom[] = [];
  let anchorSum = 0;
  for (const t of coverTracks) {
    const others = t.contourIds.map(id => ctx.byId.get(id)!).filter(o => o.id !== c.id);
    if (others.length === 0) {
      anchorSum += ctx.params.areaMin;
      continue;
    }
    const singletonOthers = others.filter(o => (cover[o.id] ?? 0) === 1);
    const pool = singletonOthers.length ? singletonOthers : others;
    const template = [...pool].sort((a, b) => Math.abs(a.layer - c.layer) - Math.abs(b.layer - c.layer))[0];
    anchorSum += template.area;

    const before = t.contourIds.map(id => ctx.byId.get(id)!).filter(o => o.layer < c.layer).sort((a, b) => b.layer - a.layer);
    const after = t.contourIds.map(id => ctx.byId.get(id)!).filter(o => o.layer > c.layer).sort((a, b) => a.layer - b.layer);
    let target: Pt;
    if (before.length && after.length) {
      const lo = before[0];
      const hi = after[0];
      const pLo = ctx.projectedCenters.get(lo.id)!;
      const pHi = ctx.projectedCenters.get(hi.id)!;
      const span = hi.layer - lo.layer || 1;
      const f = (c.layer - lo.layer) / span;
      target = { x: pLo.x + (pHi.x - pLo.x) * f, y: pLo.y + (pHi.y - pLo.y) * f };
    } else if (before.length) {
      target = ctx.projectedCenters.get(before[0].id)!;
    } else {
      target = ctx.projectedCenters.get(after[0].id)!;
    }
    const templateCenter = ctx.projectedCenters.get(template.id)!;
    geoms.push({
      mask: ctx.masks.get(template.id)!,
      box: ctx.bboxes.get(template.id) ?? null,
      shift: { x: target.x - templateCenter.x, y: target.y - templateCenter.y },
      area: template.area,
    });
  }
  if (geoms.length === 0) return { room: 0, anchorSum };
  if (geoms.length === 2) {
    const [g0, g1] = geoms;
    const room = shiftedIntersectionArea(g0.mask, g0.box, g0.shift, g1.mask, g1.box, g1.shift, W, H);
    return { room: Math.max(0, room), anchorSum };
  }
  // Rare r>=3 case: materialize shifted masks and compute duplicate area.
  const shifted = geoms.map(g => shiftMask(g.mask, W, H, g.shift.x, g.shift.y));
  const sumArea = shifted.reduce((s, m) => s + maskArea(m), 0);
  return { room: Math.max(0, sumArea - maskUnionArea(shifted)), anchorSum };
}

/** Cross-gap overlap reconciliation for missing-shot examples. */
function addGapConflicts(ctx: SearchContext, cover: Record<string, number>, tracks: TrackWitness[], conflicts: Conflict[]): void {
  const groupOf = new Map<string, number>();
  ctx.groups.forEach((g, gi) => g.forEach(c => groupOf.set(c.id, gi)));

  type BEdge = { from: string; to: string; gi: number; gj: number; gap: number };
  const bedges: BEdge[] = [];
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.contourIds.length; i++) {
      const a = t.contourIds[i];
      const b = t.contourIds[i + 1];
      const gi = groupOf.get(a);
      const gj = groupOf.get(b);
      if (gi === undefined || gj === undefined || gj !== gi + 1) continue;
      const ca = ctx.byId.get(a)!;
      const cb = ctx.byId.get(b)!;
      bedges.push({ from: a, to: b, gi, gj, gap: Math.max(1, cb.layer - ca.layer) });
    }
  }

  for (const key of new Set(bedges.filter(e => e.gap >= 2).map(e => `${e.gi}->${e.gj}`))) {
    const [gi, gj] = key.split('->').map(Number);
    const edgesHere = bedges.filter(e => e.gi === gi && e.gj === gj && e.gap >= 2);
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let root = x;
      while ((parent.get(root) ?? root) !== root) root = parent.get(root)!;
      let cur = x;
      while ((parent.get(cur) ?? cur) !== cur) {
        const next = parent.get(cur)!;
        parent.set(cur, root);
        cur = next;
      }
      return root;
    };
    const union = (a: string, b: string) => {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    edgesHere.forEach(e => union(e.from, e.to));
    const components = new Map<string, { left: string[]; right: string[] }>();
    for (const e of edgesHere) {
      const root = find(e.from);
      if (!components.has(root)) components.set(root, { left: [], right: [] });
      const comp = components.get(root)!;
      if (!comp.left.includes(e.from)) comp.left.push(e.from);
      if (!comp.right.includes(e.to)) comp.right.push(e.to);
    }

    for (const comp of components.values()) {
      const nodes = [...comp.left, ...comp.right];
      for (const mId of nodes.filter(id => (cover[id] ?? 0) >= 2)) {
        const m = ctx.byId.get(mId)!;
        const mSideIsLeft = comp.left.includes(mId);
        const oppIds = (mSideIsLeft ? comp.right : comp.left).filter(id => (cover[id] ?? 0) === 1);
        if (oppIds.length === 0) continue;
        const U = m.area;
        const anchorSum = oppIds.reduce((s, id) => s + ctx.byId.get(id)!.area, 0);
        const need = Math.max(0, anchorSum - U);
        let room = 0;
        if (oppIds.length === 2) {
          const [a, b] = oppIds;
          const ca = ctx.byId.get(a)!;
          const cb = ctx.byId.get(b)!;
          room = overlapDuplicateArea2(ctx.masks.get(a)!, ctx.masks.get(b)!, ca.width ?? 9999, ca.height ?? 9999, ctx.bboxes.get(a) ?? null, ctx.bboxes.get(b) ?? null);
        } else if (oppIds.length > 2) {
          const oppMasks = oppIds.map(id => ctx.masks.get(id)!);
          room = Math.max(0, oppMasks.reduce((s, mm) => s + maskArea(mm), 0) - maskUnionArea(oppMasks));
        }
        const tol = Math.max(24, U * 0.01);
        if (need > room + tol) {
          const gapLayers = (ctx.groups[gj]?.[0]?.layer ?? 0) - (ctx.groups[gi]?.[0]?.layer ?? 0);
          conflicts.push({
            code: 'OVERLAP_BUDGET',
            message: `跨缺拍核对（${ctx.groups[gi].map(c => c.name).join('、')} → ${ctx.groups[gj].map(c => c.name).join('、')}，跨 ${gapLayers} 个层距、中间有缺拍）：最近配对逐条满足漂移，但把该组配对合并为同一身份组合后，对面 ${oppIds.length} 个独立轮廓面积合计 ${Math.round(anchorSum)} px²，合并轮廓「${m.name}」面积 ${Math.round(U)} px²，要求重叠区承担 ≥${Math.round(need)} px² 共享像素；而两侧轮廓投影的几何重叠区仅可分配 ${Math.round(room)} px²。该组合不相容——合并面积不能当作各颗面积之和。`,
            contourIds: [mId, ...oppIds],
          });
        }
      }
    }
  }
}

/** Full gate (arithmetic + mask geometry + pair constraints + drift links). */
export function evaluateAssignment(ctx: SearchContext, tracks: TrackWitness[]): { assignment?: Assignment; conflicts: Conflict[] } {
  const conflicts: Conflict[] = [];
  const cover: Record<string, number> = {};
  for (const c of ctx.contours) cover[c.id] = 0;
  for (const t of tracks) for (const id of t.contourIds) cover[id] = (cover[id] ?? 0) + 1;

  for (const c of ctx.contours) {
    if ((cover[c.id] ?? 0) < 1) conflicts.push({ code: 'NO_CONTOURS', message: `轮廓「${c.name}」没有被任何身份轨道解释。`, contourIds: [c.id] });
  }

  const allocations: Record<string, ContourAllocation> = {};
  const { areaMin, areaMax } = ctx.params;

  for (const c of ctx.contours) {
    const U = c.area;
    const r = cover[c.id] ?? 0;
    const minMultiplicity = minMultiplicityOf(c, areaMax);
    const alloc: ContourAllocation = { contourId: c.id, area: U, multiplicity: r, minMultiplicity, anchorSum: 0, overlapRequired: 0, overlapRoom: 0, feasible: true };

    if (U < areaMin - 1e-6) {
      alloc.feasible = false;
      alloc.reason = `轮廓面积 ${U} px² 小于单颗可见面积下限 ${areaMin} px²`;
      conflicts.push({ code: 'AREA_TOO_SMALL', message: `轮廓「${c.name}」面积 ${U} px² < 单颗下限 ${areaMin} px²。`, contourIds: [c.id] });
    }
    if (r === 1 && U > areaMax + 1e-6) {
      alloc.feasible = false;
      alloc.reason = `单颗轮廓面积 ${U} px² 大于单颗上限 ${areaMax} px²`;
      conflicts.push({ code: 'AREA_TOO_SMALL', message: `轮廓「${c.name}」由单条轨道解释，但面积 ${U} px² > 单颗上限 ${areaMax} px²；它更可能是合并轮廓。`, contourIds: [c.id] });
    }
    if (r > 0 && r < minMultiplicity) {
      alloc.feasible = false;
      alloc.reason = `合并面积 U=${U}，按每颗最大 ${areaMax} 计至少需 ${minMultiplicity} 颗，当前仅 ${r} 条`;
      conflicts.push({ code: 'MULTIPLICITY', message: `轮廓「${c.name}」合并面积 ${U} px²；共享像素只计一次，每颗可见面积不超过 ${areaMax} px²，至少需要 ${minMultiplicity} 颗共同解释，当前分组只有 ${r} 颗。`, contourIds: [c.id] });
    }
    if (r >= 2) {
      const budget = overlapBudget(ctx, c, tracks, cover);
      const needRange = Math.max(0, r * areaMin - U);
      const needAnchor = Math.max(0, budget.anchorSum - U);
      const overlapRequired = Math.max(needRange, needAnchor);
      alloc.anchorSum = Math.round(budget.anchorSum);
      alloc.overlapRequired = Math.round(overlapRequired);
      alloc.overlapRoom = Math.round(budget.room);
      const tol = Math.max(24, U * 0.01);
      if (r * areaMin > U + budget.room + tol || overlapRequired > budget.room + tol) {
        alloc.feasible = false;
        alloc.reason = `需 ${Math.round(overlapRequired)} px² 重叠共享，重叠区仅可分配 ${Math.round(budget.room)} px²`;
        conflicts.push({
          code: 'OVERLAP_BUDGET',
          message: `轮廓「${c.name}」的 ${r} 颗组合需要重叠区承担至少 ${Math.round(overlapRequired)} px² 共享像素（面积锚合计 ${Math.round(budget.anchorSum)} − 合并面积 ${U}；范围口径 ${Math.round(needRange)}），投影重叠区可分配面积仅 ${Math.round(budget.room)} px²；合并面积不能当作各颗面积之和。`,
          contourIds: [c.id],
        });
      }
    }
    allocations[c.id] = alloc;
  }

  addGapConflicts(ctx, cover, tracks, conflicts);

  for (const k of ctx.constraints) {
    const hit = tracks.some(t => t.contourIds.includes(k.a) && t.contourIds.includes(k.b));
    if (k.kind === 'same' && !hit) {
      const ca = ctx.byId.get(k.a);
      const cb = ctx.byId.get(k.b);
      conflicts.push({ code: 'PAIR_SAME_UNREACHABLE', message: `已确认「${ca?.name ?? k.a}」与「${cb?.name ?? k.b}」是同一颗粒，但不存在同时经过两者的相容轨道。`, contourIds: [k.a, k.b], pairIds: [k.id] });
    }
    if (k.kind === 'separate' && hit) {
      const ca = ctx.byId.get(k.a);
      const cb = ctx.byId.get(k.b);
      conflicts.push({ code: 'PAIR_CONTRADICTION', message: `已确认「${ca?.name ?? k.a}」与「${cb?.name ?? k.b}」必为两颗，但当前归属把它们放进了同一条轨道。`, contourIds: [k.a, k.b], pairIds: [k.id] });
    }
  }

  const linkChecks: LinkCheck[] = [];
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.contourIds.length; i++) {
      const from = t.contourIds[i];
      const to = t.contourIds[i + 1];
      const edge = ctx.edgesByFrom.get(from)?.find(e => e.to === to);
      const a = ctx.byId.get(from)!;
      const b = ctx.byId.get(to)!;
      if (edge) linkChecks.push({ from, to, gap: edge.gap, distance: Math.round(edge.distance), budget: Math.round(edge.budget), ok: true });
      else {
        const gap = Math.max(1, b.layer - a.layer);
        const d = distance(ctx.projectedCenters.get(from)!, ctx.projectedCenters.get(to)!);
        const budget = ctx.params.driftPerLayer * gap;
        linkChecks.push({ from, to, gap, distance: Math.round(d), budget: Math.round(budget), ok: false });
        conflicts.push({ code: 'DRIFT', message: `轨道连接「${a.name}」→「${b.name}」：漂移 ${Math.round(d)} px 超过 ${gap} 层允许的 ${Math.round(budget)} px。`, contourIds: [from, to] });
      }
    }
  }

  if (conflicts.length) return { conflicts };
  return { assignment: { tracks, cover, allocations, linkChecks }, conflicts: [] };
}

/** Cheap pre-gate for search pruning (mask geometry is the full evaluator). */
function quickConflicts(ctx: SearchContext, tracks: TrackWitness[]): Conflict[] {
  const conflicts: Conflict[] = [];
  const cover: Record<string, number> = {};
  for (const c of ctx.contours) cover[c.id] = 0;
  for (const t of tracks) for (const id of t.contourIds) cover[id] = (cover[id] ?? 0) + 1;
  for (const c of ctx.contours) {
    const r = cover[c.id] ?? 0;
    if (r < 1) conflicts.push({ code: 'NO_CONTOURS', message: `未解释 ${c.id}` });
    if (c.area < ctx.params.areaMin - 1e-6) conflicts.push({ code: 'AREA_TOO_SMALL', message: `面积过小 ${c.id}` });
    if (r === 1 && c.area > ctx.params.areaMax + 1e-6) conflicts.push({ code: 'AREA_TOO_SMALL', message: `单颗超上限 ${c.id}` });
    if (r > 0 && r < minMultiplicityOf(c, ctx.params.areaMax)) conflicts.push({ code: 'MULTIPLICITY', message: `多重度不足 ${c.id}` });
  }
  for (const k of ctx.constraints) {
    const hit = tracks.some(t => t.contourIds.includes(k.a) && t.contourIds.includes(k.b));
    if (k.kind === 'same' && !hit) conflicts.push({ code: 'PAIR_SAME_UNREACHABLE', message: '同颗未满足', pairIds: [k.id] });
    if (k.kind === 'separate' && hit) conflicts.push({ code: 'PAIR_CONTRADICTION', message: '必分被违反', pairIds: [k.id] });
  }
  return conflicts;
}

type TrackObj = { chain: string[] };

/**
 * Decompose a boundary-relation + per-contour multiplicity choice into concrete
 * tracks. At each contour incoming units are paired to outgoing units using a
 * side-ordered zip (left-history track → left destination), which preserves
 * the natural identity through a merge/split; surplus multiplicity becomes
 * singleton tracks at that contour.
 */
function decompose(ctx: SearchContext, rel: number[][], rById: Map<string, number>): TrackWitness[] {
  const tracks: TrackObj[] = [];
  const liveAt = new Map<string, TrackObj[]>();

  // First group: r_c tracks start at each contour.
  for (const c of ctx.groups[0]) {
    const objs: TrackObj[] = [];
    for (let k = 0; k < (rById.get(c.id) ?? 1); k++) {
      const t: TrackObj = { chain: [c.id] };
      tracks.push(t);
      objs.push(t);
    }
    liveAt.set(c.id, objs);
  }

  for (let b = 0; b < ctx.boundaryEdges.length; b++) {
    const edges = ctx.boundaryEdges[b];
    const rightGroup = ctx.groups[b + 1];
    const arrivingByDest = new Map<string, TrackObj[]>();

    // Group edge units by source contour.
    const unitsBySource = new Map<string, Edge[]>();
    edges.forEach((e, ei) => {
      const m = rel[b][ei] ?? 0;
      if (m <= 0) return;
      if (!unitsBySource.has(e.from)) unitsBySource.set(e.from, []);
      for (let k = 0; k < m; k++) unitsBySource.get(e.from)!.push(e);
    });

    for (const [fromId, units] of unitsBySource) {
      const objs = liveAt.get(fromId) ?? [];
      // Sort tracks by their pre-shared side position (penultimate centroid x).
      const sideX = (t: TrackObj): number => {
        if (t.chain.length >= 2) {
          const prev = ctx.byId.get(t.chain[t.chain.length - 2]);
          if (prev) return ctx.projectedCenters.get(prev.id)!.x;
        }
        return ctx.projectedCenters.get(fromId)!.x;
      };
      const sortedObjs = objs.slice().sort((a, z) => sideX(a) - sideX(z));
      const sortedUnits = units.slice().sort((a, z) => ctx.projectedCenters.get(a.to)!.x - ctx.projectedCenters.get(z.to)!.x);
      sortedUnits.forEach((edge, i) => {
        const obj = sortedObjs[i];
        if (!obj) return; // relation multiplicities are bounded by r_c
        obj.chain.push(edge.to);
        if (!arrivingByDest.has(edge.to)) arrivingByDest.set(edge.to, []);
        arrivingByDest.get(edge.to)!.push(obj);
      });
    }

    // Right group: arriving tracks plus starters to reach r_d.
    for (const d of rightGroup) {
      const arriving = arrivingByDest.get(d.id) ?? [];
      const r = rById.get(d.id) ?? Math.max(1, minMultiplicityOf(d, ctx.params.areaMax));
      const objs = [...arriving];
      for (let k = arriving.length; k < r; k++) {
        const t: TrackObj = { chain: [d.id] };
        tracks.push(t);
        objs.push(t);
      }
      liveAt.set(d.id, objs);
    }
  }

  return tracks.map((t, i) => ({ id: `T${i + 1}`, contourIds: t.chain }));
}

// Each compatible link carries at most one identity unit; a merged outline is
// explained by several distinct converging links plus contour multiplicity.
const EDGE_MULT_CAP = 1;
const ASSIGNMENT_BUDGET = 20_000;

/** Enumerate all boundary relations × multiplicity vectors, gated exactly. */
export function solveCounting(contours: Contour[], params: CountParams, constraints: PairConstraint[], offsets: OffsetMap = {}): SolveResult {
  if (contours.length === 0) {
    return { ok: false, conflicts: [{ code: 'NO_CONTOURS', message: '还没有任何轮廓：请先在原片上描出亮轮廓，或载入内置叙事示例。' }] };
  }
  if (!(params.driftPerLayer > 0) || !(params.areaMin > 0) || !(params.areaMax >= params.areaMin)) {
    return { ok: false, conflicts: [{ code: 'MULTIPLICITY', message: '参数无效：中心漂移上限需为正数，面积范围需满足 0 < 下限 ≤ 上限。' }] };
  }

  const ctx = buildContext(contours, params, constraints, offsets);

  // Same-pair reachability over the drift graph.
  for (const k of ctx.samePairs) {
    const reachable = graphReachable(ctx, k.a, k.b);
    if (!reachable) {
      const ca = ctx.byId.get(k.a);
      const cb = ctx.byId.get(k.b);
      return { ok: false, conflicts: [{ code: 'PAIR_SAME_UNREACHABLE', message: `已确认「${ca?.name ?? k.a}」与「${cb?.name ?? k.b}」是同一颗粒，但在当前漂移上限下没有焦层链能同时经过两者。`, contourIds: [k.a, k.b], pairIds: [k.id] }] };
    }
  }

  // Per-contour multiplicity interval.
  const qById = new Map<string, number>();
  const capById = new Map<string, number>();
  for (const c of contours) {
    const q = minMultiplicityOf(c, params.areaMax);
    qById.set(c.id, q);
    capById.set(c.id, Math.max(q, multiplicityCap(c, params.areaMin)));
  }

  const feasible: Array<{ count: number; assignment: Assignment }> = [];
  let assignments = 0;
  let truncated = false;

  // Enumerate edge-multiplicity vectors per boundary (the identity matching
  // decisions across the focus sequence).
  const relsPerBoundary = ctx.boundaryEdges.map(edges => enumerateMultiplicityVectors(edges.length, EDGE_MULT_CAP));
  const relationCombos = cartesian(relsPerBoundary);
  if (relationCombos.length > ASSIGNMENT_BUDGET) truncated = true;

  for (const rel of relationCombos.slice(0, ASSIGNMENT_BUDGET)) {
    // in/out counts per contour.
    const inCount = new Map<string, number>(contours.map(c => [c.id, 0]));
    const outCount = new Map<string, number>(contours.map(c => [c.id, 0]));
    rel.forEach((vec, b) => {
      ctx.boundaryEdges[b].forEach((e, ei) => {
        const m = vec[ei] ?? 0;
        outCount.set(e.from, (outCount.get(e.from) ?? 0) + m);
        inCount.set(e.to, (inCount.get(e.to) ?? 0) + m);
      });
    });
    // Minimum multiplicity per contour satisfying area demand and flow.
    const rMin = new Map<string, number>();
    for (const c of contours) {
      rMin.set(c.id, Math.max(qById.get(c.id) ?? 1, inCount.get(c.id) ?? 0, outCount.get(c.id) ?? 0));
    }
    assignments++;
    const tracks = decompose(ctx, rel, rMin);
    if (quickConflicts(ctx, tracks).length === 0) {
      const full = evaluateAssignment(ctx, tracks);
      if (full.assignment) feasible.push({ count: tracks.length, assignment: full.assignment });
    }
    // Max-multiplicity reading for the same relation (extra coincident
    // particles inside merged outlines), when it differs.
    const rCap = new Map<string, number>(contours.map(c => [c.id, capById.get(c.id) ?? rMin.get(c.id)!]));
    const differs = contours.some(c => (rCap.get(c.id) ?? 0) > (rMin.get(c.id) ?? 0));
    if (differs && assignments < ASSIGNMENT_BUDGET) {
      const capTracks = decompose(ctx, rel, rCap);
      if (quickConflicts(ctx, capTracks).length === 0) {
        const fullCap = evaluateAssignment(ctx, capTracks);
        if (fullCap.assignment) feasible.push({ count: capTracks.length, assignment: fullCap.assignment });
      }
    }
  }

  if (truncated && feasible.length === 0) {
    return { ok: false, conflicts: [{ code: 'MULTIPLICITY', message: '身份组合数量超过安全枚举上限，未能给出可证上下界；请减少轮廓数量、收窄漂移或调整面积范围后重试。' }] };
  }
  if (feasible.length === 0) {
    return { ok: false, conflicts: diagnoseNoSolution(ctx) };
  }

  const counts = [...new Set(feasible.map(f => f.count))].sort((a, b) => a - b);
  // Among assignments at the extremal count, prefer the one with the smallest
  // total centre drift (the most natural identity wiring) as the witness.
  const linkCost = (a: Assignment) => a.linkChecks.reduce((s, l) => s + (l.ok ? l.distance : 1e6), 0);
  const minTarget = Math.min(...counts);
  const maxTarget = Math.max(...counts);
  const minLeaf = feasible.filter(f => f.count === minTarget).sort((a, b) => linkCost(a.assignment) - linkCost(b.assignment))[0];
  const maxLeaf = feasible.filter(f => f.count === maxTarget).sort((a, b) => linkCost(a.assignment) - linkCost(b.assignment))[0];
  return {
    ok: true,
    lower: minLeaf.count,
    upper: maxLeaf.count,
    minAssignment: minLeaf.assignment,
    maxAssignment: maxLeaf.assignment,
    counts,
    explored: assignments,
    truncated,
  };
}

function graphReachable(ctx: SearchContext, a: string, b: string): boolean {
  // Contours are layered; b must be in a later group and reachable via edges.
  const groupOf = new Map<string, number>();
  ctx.groups.forEach((g, gi) => g.forEach(c => groupOf.set(c.id, gi)));
  const ga = groupOf.get(a);
  const gb = groupOf.get(b);
  if (ga === undefined || gb === undefined || gb <= ga) return false;
  const seen = new Set<string>([a]);
  const queue = [a];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === b) return true;
    for (const e of ctx.edgesByFrom.get(cur) ?? []) {
      if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
    }
  }
  return false;
}

function enumerateMultiplicityVectors(width: number, cap: number): number[][] {
  const out: number[][] = [];
  const vec: number[] = [];
  const rec = (i: number) => {
    if (i === width) { out.push([...vec]); return; }
    for (let m = 0; m <= cap; m++) { vec.push(m); rec(i + 1); vec.pop(); }
  };
  rec(0);
  return out;
}

function cartesian<T>(arrays: T[][]): T[][] {
  if (arrays.length === 0) return [[]];
  return arrays.reduce<T[][]>(
    (acc, vals) => acc.flatMap(prefix => vals.map(v => [...prefix, v])),
    [[]],
  );
}

/**
 * Nearest-neighbour grouping with side-ordered split pairing; used by the
 * "最近配对核对" card. Shared merged destinations are allowed.
 */
export function checkNearestGrouping(contours: Contour[], params: CountParams, offsets: OffsetMap = {}): { assignment?: Assignment; conflicts: Conflict[] } {
  if (contours.length === 0) return { conflicts: [] };
  const ctx = buildContext(contours, params, [], offsets);
  if (ctx.groups.length === 0) return { conflicts: [] };
  return evaluateAssignment(ctx, greedyNearestTracks(ctx));
}

function greedyNearestTracks(ctx: SearchContext): TrackWitness[] {
  const tracks: TrackObj[] = [];
  const liveAt = new Map<string, TrackObj[]>();
  for (const c of ctx.groups[0]) {
    const objs: TrackObj[] = [];
    for (let k = 0; k < minMultiplicityOf(c, ctx.params.areaMax); k++) {
      const t: TrackObj = { chain: [c.id] };
      tracks.push(t);
      objs.push(t);
    }
    liveAt.set(c.id, objs);
  }
  for (let b = 0; b < ctx.boundaryEdges.length; b++) {
    const rightGroup = ctx.groups[b + 1];
    const arrivingByDest = new Map<string, TrackObj[]>();
    for (const left of ctx.groups[b]) {
      const objs = liveAt.get(left.id) ?? [];
      const edges = (ctx.edgesByFrom.get(left.id) ?? []).slice().sort((a, z) => a.distance - z.distance);
      if (edges.length === 0) continue;
      const sideX = (t: TrackObj): number => {
        if (t.chain.length >= 2) {
          const prev = ctx.byId.get(t.chain[t.chain.length - 2]);
          if (prev) return ctx.projectedCenters.get(prev.id)!.x;
        }
        return ctx.projectedCenters.get(left.id)!.x;
      };
      const sortedObjs = objs.slice().sort((a, z) => sideX(a) - sideX(z));
      // Pair tracks to compatible destinations by side order; if there are more
      // tracks than destinations, the extra tracks share the nearest dest
      // (merged explanation).
      const destOrder = edges.slice().sort((a, z) => ctx.projectedCenters.get(a.to)!.x - ctx.projectedCenters.get(z.to)!.x);
      sortedObjs.forEach((obj, i) => {
        const edge = destOrder[Math.min(i, destOrder.length - 1)];
        obj.chain.push(edge.to);
        if (!arrivingByDest.has(edge.to)) arrivingByDest.set(edge.to, []);
        arrivingByDest.get(edge.to)!.push(obj);
      });
    }
    for (const d of rightGroup) {
      const arriving = arrivingByDest.get(d.id) ?? [];
      const q = minMultiplicityOf(d, ctx.params.areaMax);
      const objs = [...arriving];
      for (let k = arriving.length; k < q; k++) {
        const t: TrackObj = { chain: [d.id] };
        tracks.push(t);
        objs.push(t);
      }
      liveAt.set(d.id, objs);
    }
  }
  return tracks.map((t, i) => ({ id: `N${i + 1}`, contourIds: t.chain }));
}

function diagnoseNoSolution(ctx: SearchContext): Conflict[] {
  const result = evaluateAssignment(ctx, greedyNearestTracks(ctx));
  if (result.conflicts.length) return result.conflicts;
  return [{ code: 'PAIR_CONTRADICTION', message: '当前参数与人工确认组合下不存在相容的身份归属。' }];
}

export function contourProjectedCenter(c: Contour, offsets: OffsetMap): Pt {
  return projectedCenter(c, offsets);
}

/** Candidate drift pairs for the pairing table (all compatible edges). */
export function pairCandidates(contours: Contour[], params: CountParams, offsets: OffsetMap = {}): Array<{
  fromId: string; toId: string; fromName: string; toName: string;
  gap: number; distance: number; budget: number; ok: boolean; crossGap: boolean;
}> {
  const ctx = buildContext(contours, params, [], offsets);
  const out: ReturnType<typeof pairCandidates> = [];
  for (const edges of ctx.boundaryEdges) {
    for (const e of edges) {
      const a = ctx.byId.get(e.from)!;
      const b = ctx.byId.get(e.to)!;
      out.push({
        fromId: e.from, toId: e.to, fromName: a.name, toName: b.name,
        gap: e.gap, distance: Math.round(e.distance), budget: Math.round(e.budget), ok: e.distance <= e.budget + 1e-6,
        crossGap: e.gap >= 2,
      });
    }
  }
  return out;
}
