import type { Composite, Point } from '../../../shared/document';
import { TRACK_COLORS } from './CountingStage';
import type { CountingBench } from '../model/useCountingBench';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Render the exported count map: the focus composite as base, the chosen
 * endpoint identity assignment (coloured tracks + merged multiplicity), and
 * a legend band carrying the certified [lower, upper] range (the undetermined
 * interval) plus the active parameters and conflict-retention note.
 */
export async function exportCountMap(bench: CountingBench, composite: Composite | undefined, title: string): Promise<Blob> {
  const firstContour = bench.contours[0];
  const baseW = composite?.width ?? firstContour?.width ?? 960;
  const baseH = composite?.height ?? firstContour?.height ?? 720;
  const headerH = 64;
  const footerH = 92;
  const canvas = document.createElement('canvas');
  canvas.width = baseW;
  canvas.height = baseH + headerH + footerH;
  const ctx = canvas.getContext('2d')!;

  const project = (frameId: string, x: number, y: number): Point => {
    const off = bench.offsets[frameId] ?? { x: 0, y: 0 };
    return { x: x + off.x, y: y + off.y };
  };

  // Header.
  ctx.fillStyle = '#101713';
  ctx.fillRect(0, 0, canvas.width, headerH);
  ctx.fillStyle = '#a7e8c3';
  ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('焦栈 · 颗粒身份计数图', 22, 24);
  ctx.fillStyle = '#a2afa6';
  ctx.font = '12px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(title, 22, 46);

  const displayed = bench.displayed;
  const endpointLabel = bench.endpoint === 'lower' ? '下界可实现归属' : '上界可实现归属';
  if (displayed) {
    const rangeText = `${displayed.lower} – ${displayed.upper}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e4eae6';
    ctx.font = 'bold 30px "IBM Plex Mono", Consolas, monospace';
    ctx.fillText(rangeText, canvas.width - 150, 30);
    ctx.fillStyle = '#a7e8c3';
    ctx.font = '12px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`可证颗粒数区间（${endpointLabel}）`, canvas.width - 22, 50);
    ctx.fillStyle = '#f0c674';
    roundRect(ctx, canvas.width - 132, 16, 110, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#1a241d';
    ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('未定范围', canvas.width - 77, 30);
  } else {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f2ac98';
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('尚无相容计数结果', canvas.width - 22, 32);
  }

  // Base image.
  const imgY = headerH;
  if (composite) {
    ctx.putImageData(new ImageData(composite.pixels, composite.width, composite.height), 0, imgY);
  } else {
    ctx.fillStyle = '#0f1512';
    ctx.fillRect(0, imgY, baseW, baseH);
  }

  const assignment = displayed ? (bench.endpoint === 'lower' ? displayed.minAssignment : displayed.maxAssignment) : undefined;
  const colorOf = new Map<string, string>();
  if (assignment) {
    assignment.tracks.forEach((track, ti) => {
      const color = TRACK_COLORS[ti % TRACK_COLORS.length];
      for (const cid of track.contourIds) if (!colorOf.has(cid)) colorOf.set(cid, color);
    });
    // Connector chains.
    assignment.tracks.forEach((track, ti) => {
      const color = TRACK_COLORS[ti % TRACK_COLORS.length];
      const centers = track.contourIds.map(cid => {
        const c = bench.contours.find(x => x.id === cid);
        return c ? project(c.frameId, c.centroid.x, c.centroid.y) : null;
      }).filter((p): p is Point => !!p);
      if (centers.length >= 2) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.8;
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        centers.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y + imgY) : ctx.lineTo(p.x, p.y + imgY)));
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  // Contours.
  bench.contours.forEach((c, i) => {
    const color = colorOf.get(c.id) ?? '#a7e8c3';
    const pts = c.points.map(p => project(c.frameId, p.x, p.y));
    if (pts.length < 3) return;
    const center = project(c.frameId, c.centroid.x, c.centroid.y);
    ctx.save();
    ctx.translate(0, imgY);
    ctx.beginPath();
    pts.forEach((p, j) => (j === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    const r = assignment?.cover[c.id] ?? 1;
    const label = r > 1 ? `${i + 1}×${r}` : String(i + 1);
    ctx.font = 'bold 12px "IBM Plex Mono", Consolas, monospace';
    const w = ctx.measureText(label).width + 10;
    roundRect(ctx, center.x - w / 2, center.y - 8.5, w, 17, 4);
    ctx.fillStyle = 'rgba(10,18,14,0.85)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, center.x, center.y + 0.5);
    ctx.restore();
  });

  // Footer legend / parameters.
  const footY = headerH + baseH;
  ctx.fillStyle = '#101713';
  ctx.fillRect(0, footY, canvas.width, footerH);
  ctx.strokeStyle = '#363e39';
  ctx.beginPath();
  ctx.moveTo(0, footY + 0.5);
  ctx.lineTo(canvas.width, footY + 0.5);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#a2afa6';
  ctx.font = '12px "PingFang SC", "Microsoft YaHei", sans-serif';
  const p = bench.params;
  ctx.fillText(`相邻焦位中心漂移上限 ${p.driftPerLayer} px/层（缺拍跨层按层距倍计）`, 22, footY + 24);
  ctx.fillText(`单颗可见面积范围 ${p.areaMin} – ${p.areaMax} px²`, 22, footY + 46);
  ctx.fillText(`轮廓 ${bench.contours.length} 个 · 人工确认约束 ${bench.constraints.length} 条 · 导出时间 ${new Date().toLocaleString('zh-CN', { hour12: false })}`, 22, footY + 68);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#e4eae6';
  ctx.fillText('彩色轨迹 = 同一颗粒身份；编号 ×n = 合并轮廓由 n 颗共同解释', canvas.width - 22, footY + 24);
  ctx.fillStyle = '#a2afa6';
  ctx.fillText('共享可见像素只计一次；合并面积不直接等于各颗面积之和', canvas.width - 22, footY + 46);
  if (bench.conflict && displayed) {
    ctx.fillStyle = '#f2ac98';
    ctx.fillText(`⚠ 最新确认组合无解，本图保留上次相容结论 [${displayed.lower}–${displayed.upper}]`, canvas.width - 22, footY + 68);
  } else {
    ctx.fillStyle = '#a7e8c3';
    ctx.fillText('计数区间由穷举相容身份归属得到，两端均有可实现归属', canvas.width - 22, footY + 68);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
  });
  return blob;
}
