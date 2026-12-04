import type { Frame } from '../../../shared/document';
import { fitInside } from '../../../shared/rasterCanvas';
import { ellipsePolygon, type Pt } from '../model/geometry';
import type { ScenarioSeed, BlobSpec } from '../model/scenario';

// Browser renderer for the built-in synthetic powder scenarios. The drawn
// bright rims use the exact same wobbled ellipse polygons that seed the
// pre-traced contours, so overlays align with the visible outlines.

const TONES: Record<BlobSpec['tone'], { core: string; rim: string; glow: string }> = {
  cyan: { core: 'rgba(120, 236, 220, 0.55)', rim: 'rgba(214, 255, 246, 0.95)', glow: 'rgba(84, 214, 196, 0.5)' },
  amber: { core: 'rgba(240, 202, 116, 0.55)', rim: 'rgba(255, 240, 205, 0.95)', glow: 'rgba(224, 178, 92, 0.5)' },
  green: { core: 'rgba(150, 214, 160, 0.5)', rim: 'rgba(226, 255, 232, 0.95)', glow: 'rgba(110, 190, 130, 0.5)' },
  blue: { core: 'rgba(130, 170, 240, 0.5)', rim: 'rgba(226, 236, 255, 0.95)', glow: 'rgba(100, 140, 224, 0.5)' },
};

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pathFromPoints(points: Pt[]): Path2D {
  const path = new Path2D();
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
  path.closePath();
  return path;
}

function renderFrame(seed: ScenarioSeed, frameIndex: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = seed.width;
  canvas.height = seed.height;
  const ctx = canvas.getContext('2d')!;

  // Dark microscope field with a soft vignette.
  const bg = ctx.createRadialGradient(seed.width / 2, seed.height / 2, 80, seed.width / 2, seed.height / 2, seed.width * 0.72);
  bg.addColorStop(0, '#101713');
  bg.addColorStop(1, '#070a08');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, seed.width, seed.height);

  // Deterministic sensor grain.
  const rand = lcg(1000 + frameIndex * 77);
  for (let i = 0; i < 1800; i++) {
    const x = rand() * seed.width;
    const y = rand() * seed.height;
    const a = 0.02 + rand() * 0.05;
    ctx.fillStyle = `rgba(190, 220, 200, ${a.toFixed(3)})`;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  const spec = seed.frames[frameIndex];
  for (const blob of spec.blobs) {
    const tone = TONES[blob.tone];
    const points = ellipsePolygon(blob.cx, blob.cy, blob.rx, blob.ry, 44, 0.035, blob.seed);
    const path = pathFromPoints(points);
    const glowScale = blob.glow ?? 1;
    const radius = Math.max(blob.rx, blob.ry) * (1.7 + glowScale * 0.25);

    // Outer defocus glow.
    const glow = ctx.createRadialGradient(blob.cx, blob.cy, Math.min(blob.rx, blob.ry) * 0.2, blob.cx, blob.cy, radius);
    glow.addColorStop(0, tone.glow);
    glow.addColorStop(0.55, tone.glow.replace(/[\d.]+\)$/, '0.16)'));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.save();
    ctx.translate(blob.cx, blob.cy);
    ctx.scale(blob.rx / Math.max(blob.rx, blob.ry), blob.ry / Math.max(blob.rx, blob.ry));
    ctx.translate(-blob.cx, -blob.cy);
    ctx.beginPath();
    ctx.arc(blob.cx, blob.cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Body fill inside the traced contour.
    const body = ctx.createRadialGradient(blob.cx - blob.rx * 0.18, blob.cy - blob.ry * 0.22, 4, blob.cx, blob.cy, Math.max(blob.rx, blob.ry));
    body.addColorStop(0, tone.core);
    body.addColorStop(0.6, tone.glow.replace(/[\d.]+\)$/, '0.22)'));
    body.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = body;
    ctx.fill(path);

    // Bright contour rim (the outline the user traces).
    ctx.save();
    ctx.shadowColor = tone.glow;
    ctx.shadowBlur = 14 * glowScale;
    ctx.strokeStyle = tone.rim;
    ctx.lineWidth = 2.6;
    ctx.stroke(path);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 0.9;
    ctx.stroke(path);
    ctx.restore();

    // A few internal wavy striations to suggest mineral texture.
    ctx.save();
    ctx.clip(path);
    ctx.strokeStyle = tone.glow.replace(/[\d.]+\)$/, '0.18)');
    ctx.lineWidth = 1.1;
    for (let k = -3; k <= 3; k++) {
      ctx.beginPath();
      const yBase = blob.cy + k * blob.ry * 0.26;
      for (let x = blob.cx - blob.rx; x <= blob.cx + blob.rx; x += 6) {
        const y = yBase + Math.sin((x - blob.cx) * 0.12 + blob.seed + k) * 3.2;
        if (x === blob.cx - blob.rx) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  return canvas;
}

export async function renderScenarioFrames(seed: ScenarioSeed): Promise<Frame[]> {
  const frames: Frame[] = [];
  for (let i = 0; i < seed.frames.length; i++) {
    const spec = seed.frames[i];
    const canvas = renderFrame(seed, i);
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, seed.width, seed.height).data;

    const thumb = document.createElement('canvas');
    const size = fitInside({ width: seed.width, height: seed.height }, { width: 144, height: 100 });
    thumb.width = Math.max(1, Math.round(size.width));
    thumb.height = Math.max(1, Math.round(size.height));
    thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);

    frames.push({
      id: spec.id,
      name: spec.name,
      width: seed.width,
      height: seed.height,
      layer: spec.layer,
      pixels,
      thumbnail: thumb.toDataURL('image/webp'),
    });
  }
  return frames;
}
