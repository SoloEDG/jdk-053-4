import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Check, MousePointerClick, Pencil, Undo2, X } from 'lucide-react';
import type { Composite, Frame, Point } from '../../../shared/document';
import { rasterCanvas } from '../../../shared/rasterCanvas';
import {
  distanceToPolygon,
  polygonCentroid,
  pointInPolygon,
  rasterizePolygon,
  maskArea,
  simplifyPolygon,
  type Pt,
} from '../model/geometry';
import type { CountingBench } from '../model/useCountingBench';
import type { Assignment } from '../model/types';

export const TRACK_COLORS = ['#a7e8c3', '#7cc4ff', '#f0b878', '#e094bf', '#c2d775', '#b79cff', '#6fd6c8', '#ff9d8a'];

function trackColor(index: number) {
  return TRACK_COLORS[index % TRACK_COLORS.length];
}

function shortLabel(contourId: string, contours: { id: string }[]) {
  return String(contours.findIndex(c => c.id === contourId) + 1);
}

type Draft = { points: Pt[]; hover: Pt | null };

export function CountingStage({ bench, composite, activeFrame, frameIndex, offsets }: {
  bench: CountingBench;
  composite?: Composite;
  activeFrame?: Frame;
  frameIndex: number;
  offsets: Record<string, Point>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [draft, setDraft] = useState<Draft>({ points: [], hover: null });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const drawingRef = useRef(false);

  const { contours, selectedId, endpoint, pairPick, traceMode, stageView } = bench;

  const baseSize = stageView === 'composite'
    ? { width: composite?.width ?? activeFrame?.width ?? 960, height: composite?.height ?? activeFrame?.height ?? 720 }
    : { width: activeFrame?.width ?? 960, height: activeFrame?.height ?? 720 };

  const frameImage = useMemo(() => (activeFrame ? rasterCanvas(activeFrame) : undefined), [activeFrame]);

  const assignment: Assignment | undefined = bench.displayed
    ? (endpoint === 'lower' ? bench.displayed.minAssignment : bench.displayed.maxAssignment)
    : undefined;

  // Map contour id -> track color / multiplicity for the active endpoint.
  const styleByContour = useMemo(() => {
    const map = new Map<string, { color: string; trackIndex: number; multiplicity: number }>();
    if (assignment) {
      assignment.tracks.forEach((track, ti) => {
        for (const cid of track.contourIds) {
          if (!map.has(cid)) map.set(cid, { color: trackColor(ti), trackIndex: ti, multiplicity: assignment.cover[cid] ?? 1 });
        }
      });
      for (const [cid, r] of Object.entries(assignment.cover)) {
        const existing = map.get(cid);
        if (existing) existing.multiplicity = r;
      }
    }
    return map;
  }, [assignment]);

  const project = useCallback((p: Pt, frameId: string): Pt => {
    const off = offsets[frameId] ?? { x: 0, y: 0 };
    return { x: p.x + off.x, y: p.y + off.y };
  }, [offsets]);

  // ---- Rendering -----------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = baseSize.width;
    canvas.height = baseSize.height;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (stageView === 'composite' && composite) {
      ctx.putImageData(new ImageData(composite.pixels, composite.width, composite.height), 0, 0);
    } else if (stageView === 'frame' && frameImage) {
      ctx.drawImage(frameImage, 0, 0);
    } else {
      ctx.fillStyle = '#0f1512';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const toView = (cid: string, p: Pt): Pt => {
      const c = contours.find(x => x.id === cid);
      if (!c) return p;
      if (stageView === 'composite') return project(p, c.frameId);
      return p; // frame view is in the active frame's own coordinates
    };

    // Track connector chains (identity graph) under the contours.
    if (assignment && stageView === 'composite') {
      assignment.tracks.forEach((track, ti) => {
        const color = trackColor(ti);
        const centers = track.contourIds.map(cid => {
          const c = contours.find(x => x.id === cid);
          return c ? toView(cid, c.centroid) : null;
        }).filter((p): p is Pt => !!p);
        if (centers.length >= 2) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.75;
          ctx.lineWidth = 2;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          centers.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
          ctx.stroke();
          ctx.restore();
          centers.forEach(p => {
            ctx.beginPath();
            ctx.fillStyle = color;
            ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      });
    }

    // Contour polygons.
    contours.forEach(c => {
      const pts = c.points.map(p => toView(c.id, p));
      if (pts.length < 3) return;
      const style = styleByContour.get(c.id);
      const isSelected = c.id === selectedId;
      const isPairAnchor = pairPick?.aId === c.id;
      const stroke = isPairAnchor ? '#ffd166' : isSelected ? '#ffffff' : style?.color ?? '#a7e8c3';
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = stroke;
      ctx.globalAlpha = isSelected || isPairAnchor ? 0.22 : 0.1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isSelected || isPairAnchor ? 3.2 : 2;
      ctx.shadowColor = stroke;
      ctx.shadowBlur = isSelected || isPairAnchor ? 10 : 4;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Label badge with the contour's list number.
      const center = toView(c.id, c.centroid);
      const label = shortLabel(c.id, contours);
      const multi = style?.multiplicity ?? assignment?.cover[c.id] ?? 1;
      const text = multi > 1 ? `${label}×${multi}` : label;
      ctx.font = 'bold 12px "IBM Plex Mono", monospace';
      const w = ctx.measureText(text).width + 10;
      const h = 17;
      ctx.fillStyle = 'rgba(10, 18, 14, 0.82)';
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      roundRect(ctx, center.x - w / 2, center.y - h / 2, w, h, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = stroke;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, center.x, center.y + 0.5);
      ctx.restore();
    });

    // Draft polygon while tracing.
    if (traceMode && stageView === 'frame' && draft.points.length > 0) {
      const pts = draft.points;
      ctx.save();
      ctx.strokeStyle = '#b0f5ca';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      if (draft.hover && !drawingRef.current) ctx.lineTo(draft.hover.x, draft.hover.y);
      ctx.stroke();
      ctx.setLineDash([]);
      pts.forEach((p, i) => {
        ctx.beginPath();
        ctx.fillStyle = i === 0 ? '#ffd166' : '#b0f5ca';
        ctx.arc(p.x, p.y, i === 0 ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
      if (pts.length >= 3) {
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(176,245,202,0.5)';
        ctx.lineWidth = 1.5;
        ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        ctx.lineTo(pts[0].x, pts[0].y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [baseSize, composite, frameImage, stageView, contours, styleByContour, selectedId, pairPick, assignment, traceMode, draft, project]);

  // ---- Coordinate mapping ---------------------------------------------------
  const toImagePoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>): Pt => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }, []);

  const closeTolerance = useCallback(() => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return Math.max(8, 14 * (canvas.width / rect.width));
  }, []);

  const commitDraft = useCallback((points: Pt[]) => {
    if (points.length < 3) {
      setDraft({ points: [], hover: null });
      return;
    }
    const simplified = simplifyPolygon(points, 1.4);
    const area = maskArea(rasterizePolygon(simplified, baseSize.width, baseSize.height));
    if (area < 24) {
      setDraft({ points: [], hover: null });
      return;
    }
    const frame = activeFrame;
    if (!frame) return;
    bench.addContour({
      id: crypto.randomUUID(),
      frameId: frame.id,
      frameIndex,
      layer: frame.layer ?? frameIndex,
      name: `${frame.name} · 手绘轮廓 ${contours.length + 1}`,
      points: simplified,
      area,
      centroid: polygonCentroid(simplified),
      source: 'trace',
      width: frame.width,
      height: frame.height,
    });
    setDraft({ points: [], hover: null });
  }, [activeFrame, frameIndex, baseSize, bench, contours.length]);

  const finishDraft = useCallback(() => {
    const pts = draftRef.current.points;
    // Drop a duplicated closing point if the last vertex equals the first.
    const cleaned = pts.length > 1 && distanceToPolygon(pts[0], [pts[pts.length - 1], pts[0]]) < 1 ? pts.slice(0, -1) : pts;
    commitDraft(cleaned);
  }, [commitDraft]);

  const undoVertex = useCallback(() => {
    setDraft(d => ({ ...d, points: d.points.slice(0, -1) }));
  }, []);

  // Keyboard shortcuts while tracing.
  useEffect(() => {
    if (!traceMode || stageView !== 'frame') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter') { event.preventDefault(); finishDraft(); }
      else if (event.key === 'Escape') { setDraft({ points: [], hover: null }); }
      else if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); undoVertex(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [traceMode, stageView, finishDraft, undoVertex]);

  const hitContour = useCallback((p: Pt): string | undefined => {
    const scale = canvasRef.current ? canvasRef.current.width / canvasRef.current.getBoundingClientRect().width : 1;
    const tol = 7 * scale;
    for (let i = contours.length - 1; i >= 0; i--) {
      const c = contours[i];
      const pts = c.points.map(q => (stageView === 'composite' ? project(q, c.frameId) : q));
      if (pointInPolygon(p, pts) || distanceToPolygon(p, pts) <= tol) return c.id;
    }
    return undefined;
  }, [contours, stageView, project]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const p = toImagePoint(event);
    if (traceMode && stageView === 'frame') {
      event.currentTarget.setPointerCapture(event.pointerId);
      drawingRef.current = true;
      const pts = draft.points;
      if (pts.length >= 3 && Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= closeTolerance()) {
        commitDraft(pts);
        return;
      }
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
      setDraft({ points: [...pts, p], hover: p });
      return;
    }
    const id = hitContour(p);
    if (id) bench.handleContourClick(id);
    else bench.clearSelection();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = toImagePoint(event);
    if (traceMode && stageView === 'frame') {
      setDraft(previous => {
        if (drawingRef.current && event.buttons === 1 && previous.points.length > 0) {
          const last = previous.points[previous.points.length - 1];
          if (Math.hypot(p.x - last.x, p.y - last.y) >= 5) {
            return { points: [...previous.points, p], hover: p };
          }
        }
        return { ...previous, hover: p };
      });
    }
  };

  const endPointer = () => { drawingRef.current = false; };

  const canFinish = draft.points.length >= 3;

  return <>
    <canvas
      ref={canvasRef}
      className={`count-stage-canvas${traceMode && stageView === 'frame' ? ' drawing' : ''}`}
      aria-label="计数台画布：合成归属图或原片轮廓"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onDoubleClick={() => { if (traceMode && stageView === 'frame') finishDraft(); }}
    />
    <div className="count-stage-tools" role="toolbar" aria-label="计数台视图与描边工具">
      <div className="segmented count-view-switch">
        <button type="button" aria-pressed={stageView === 'composite'} onClick={() => bench.setStageView('composite')}>合成归属</button>
        <button type="button" aria-pressed={stageView === 'frame'} onClick={() => bench.setStageView('frame')}>原片描轮廓</button>
      </div>
      {stageView === 'frame' && (
        <div className="segmented count-draw-tools">
          <button type="button" className={traceMode ? 'tool-active' : ''} aria-pressed={traceMode} title="在原片上点击/拖动画轮廓"
            onClick={() => bench.setTraceMode(!traceMode)}><Pencil size={14} /> 描轮廓</button>
          {traceMode && <>
            <button type="button" disabled={!canFinish} title="闭合并保存（Enter）" onClick={finishDraft}><Check size={14} /> 完成</button>
            <button type="button" disabled={draft.points.length === 0} title="撤销上一个顶点（Backspace）" onClick={undoVertex}><Undo2 size={14} /></button>
            <button type="button" title="取消当前轮廓（Esc）" onClick={() => setDraft({ points: [], hover: null })}><X size={14} /></button>
          </>}
        </div>
      )}
      {pairPick && (
        <div className="pair-pick-banner">
          <MousePointerClick size={14} />
          请在图上点击另一个轮廓，确认为{pairPick.kind === 'same' ? '同颗' : '两颗必分'}
          <button type="button" onClick={bench.cancelPairPick}><X size={13} /></button>
        </div>
      )}
      {traceMode && stageView === 'frame' && !pairPick && (
        <span className="trace-hint">单击添加顶点 · 靠近首点或双击/回车闭合 · Esc 取消</span>
      )}
    </div>
  </>;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
