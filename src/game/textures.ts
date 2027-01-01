import * as THREE from 'three';
import { COURT, TeamId } from './types';

function configureColorTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createCourtTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;

  // Base warm maple fill
  ctx.fillStyle = '#cf9e65';
  ctx.fillRect(0, 0, w, h);

  // Base court varnish roughness (low = glossy)
  rCtx.fillStyle = '#3a3a3a';
  rCtx.fillRect(0, 0, w, h);

  // Draw individual maple planks along X
  const plankRows = 44;
  const rowH = h / plankRows;
  for (let row = 0; row < plankRows; row++) {
    let x = -((row * 73) % 180);
    const y = row * rowH;
    while (x < w) {
      const plankLen = 110 + (((row * 31 + Math.floor(x)) * 17) % 130);
      const toneShift = (((row * 19 + Math.floor(x / 40)) * 29) % 24) - 12;
      const r = Math.min(255, Math.max(0, 206 + toneShift));
      const g = Math.min(255, Math.max(0, 156 + Math.round(toneShift * 0.82)));
      const b = Math.min(255, Math.max(0, 98 + Math.round(toneShift * 0.6)));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, plankLen, rowH);

      // Subtle wood grain lines
      ctx.strokeStyle = `rgba(120, 72, 30, 0.08)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + rowH * 0.35);
      ctx.lineTo(x + plankLen - 4, y + rowH * 0.38);
      ctx.moveTo(x + 8, y + rowH * 0.72);
      ctx.lineTo(x + plankLen - 6, y + rowH * 0.69);
      ctx.stroke();

      // Plank seam
      ctx.strokeStyle = 'rgba(92, 54, 22, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, plankLen, rowH);

      // Slight roughness variation per plank
      const rv = 48 + (Math.abs(toneShift) % 18);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x, y, plankLen, rowH);

      x += plankLen;
    }
  }

  // World-to-canvas helpers:
  // Court X in [-14, +14] -> canvas x in [0, w]
  // Court Z in [-7.5, +7.5] -> canvas y in [0, h]
  const toX = (wx: number) => ((wx + COURT.HALF_LENGTH) / COURT.LENGTH) * w;
  const toY = (wz: number) => ((wz + COURT.HALF_WIDTH) / COURT.WIDTH) * h;
  const scaleX = w / COURT.LENGTH;
  const scaleY = h / COURT.WIDTH;

  // Painted Keys (Home attacks right, Away attacks left)
  const paintKey = (side: -1 | 1, fill: string) => {
    const x1 = toX(side * COURT.HALF_LENGTH);
    const x2 = toX(side * COURT.KEY_END_X);
    const y1 = toY(-COURT.KEY_HALF_W);
    const y2 = toY(COURT.KEY_HALF_W);
    const left = Math.min(x1, x2);
    const width = Math.abs(x2 - x1);
    ctx.fillStyle = fill;
    ctx.fillRect(left, y1, width, y2 - y1);

    // Slightly glossier paint
    rCtx.fillStyle = '#2d2d2d';
    rCtx.fillRect(left, y1, width, y2 - y1);
  };

  paintKey(-1, 'rgba(26, 63, 148, 0.88)');
  paintKey(1, 'rgba(176, 36, 42, 0.88)');

  // Center court emblem
  const cx = toX(0);
  const cy = toY(0);
  ctx.save();
  ctx.fillStyle = '#142b63';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 1.8 * scaleX, 1.8 * scaleY, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 1.52 * scaleX, 1.52 * scaleY, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 54px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('METRO', cx, cy - 12);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 28px "Barlow Condensed", sans-serif';
  ctx.fillText('ARENA', cx, cy + 28);
  ctx.restore();

  // Crisp white hardwood markings
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4.5;

  // Outer boundary lines (inset slightly for clean edge)
  ctx.strokeRect(3, 3, w - 6, h - 6);

  // Half-court line
  ctx.beginPath();
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, h);
  ctx.stroke();

  // Center circle outer ring
  ctx.beginPath();
  ctx.ellipse(cx, cy, 1.8 * scaleX, 1.8 * scaleY, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Draw keys, free-throw circles, restricted arcs, and 3-point lines for both ends
  ([-1, 1] as const).forEach((side) => {
    const baseX = toX(side * COURT.HALF_LENGTH);
    const ftX = toX(side * COURT.KEY_END_X);
    const keyTop = toY(-COURT.KEY_HALF_W);
    const keyBottom = toY(COURT.KEY_HALF_W);
    const keyH = keyBottom - keyTop;

    // Key outline
    ctx.strokeRect(
      Math.min(baseX, ftX),
      keyTop,
      Math.abs(ftX - baseX),
      keyH
    );

    // Free throw circle (radius 1.8m)
    ctx.beginPath();
    ctx.ellipse(ftX, cy, 1.8 * scaleX, 1.8 * scaleY, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Hoop center
    const hoopX = toX(side * COURT.HOOP_X);

    // Restricted area arc (radius 1.25m)
    ctx.beginPath();
    if (side === -1) {
      ctx.ellipse(
        hoopX,
        cy,
        1.25 * scaleX,
        1.25 * scaleY,
        0,
        -Math.PI / 2,
        Math.PI / 2
      );
    } else {
      ctx.ellipse(
        hoopX,
        cy,
        1.25 * scaleX,
        1.25 * scaleY,
        0,
        Math.PI / 2,
        (Math.PI * 3) / 2
      );
    }
    ctx.stroke();

    // 3-point arc + corner lines
    const r3 = COURT.THREE_RADIUS;
    const cornerZ = COURT.CORNER_THREE_Z;
    // Where circle of radius r3 intersects z = ±cornerZ:
    const dx = Math.sqrt(Math.max(0, r3 * r3 - cornerZ * cornerZ));
    const intersectX = side === -1 ? -COURT.HOOP_X + dx : COURT.HOOP_X - dx;
    const angle = Math.asin(cornerZ / r3);

    ctx.beginPath();
    if (side === -1) {
      ctx.moveTo(baseX, toY(-cornerZ));
      ctx.lineTo(toX(intersectX), toY(-cornerZ));
      ctx.ellipse(
        hoopX,
        cy,
        r3 * scaleX,
        r3 * scaleY,
        0,
        -angle,
        angle
      );
      ctx.lineTo(baseX, toY(cornerZ));
    } else {
      ctx.moveTo(baseX, toY(-cornerZ));
      ctx.lineTo(toX(intersectX), toY(-cornerZ));
      ctx.ellipse(
        hoopX,
        cy,
        r3 * scaleX,
        r3 * scaleY,
        0,
        Math.PI + angle,
        Math.PI - angle,
        true
      );
      ctx.lineTo(baseX, toY(cornerZ));
    }
    ctx.stroke();

    // Key lane hash marks
    const hashOffsets = [1.8, 2.7, 3.6, 4.5];
    hashOffsets.forEach((off) => {
      const hx = toX(side * (COURT.HALF_LENGTH - off));
      ctx.beginPath();
      ctx.moveTo(hx, keyTop - 8);
      ctx.lineTo(hx, keyTop);
      ctx.moveTo(hx, keyBottom);
      ctx.lineTo(hx, keyBottom + 8);
      ctx.stroke();
    });
  });

  const map = configureColorTexture(canvas, maxAnisotropy);
  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.needsUpdate = true;

  return { map, roughnessMap };
}

export function createBasketballTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;

  // Rich basketball leather orange with subtle panel shading
  const leatherGrad = ctx.createLinearGradient(0, 0, 0, h);
  leatherGrad.addColorStop(0, '#d96522');
  leatherGrad.addColorStop(0.5, '#cf5c1c');
  leatherGrad.addColorStop(1, '#ba4c14');
  ctx.fillStyle = leatherGrad;
  ctx.fillRect(0, 0, w, h);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Leather panels have medium grip roughness (~0.55)
  rCtx.fillStyle = '#8c8c8c';
  rCtx.fillRect(0, 0, w, h);

  // Pebble grain
  for (let i = 0; i < 7200; i++) {
    const px = (i * 7919) % w;
    const py = (i * 3571) % h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(90, 32, 8, 0.16)' : 'rgba(255, 148, 72, 0.14)';
    ctx.fillRect(px, py, 2, 2);

    bCtx.fillStyle = i % 2 === 0 ? '#adadad' : '#525252';
    bCtx.fillRect(px, py, 2, 2);
  }

  // Subtle embossed pro stamp on front panel
  ctx.save();
  ctx.fillStyle = 'rgba(251, 191, 36, 0.82)';
  ctx.font = '800 22px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SHADOWHOOP', w * 0.5, h * 0.34);
  ctx.fillStyle = 'rgba(24, 20, 18, 0.72)';
  ctx.font = '700 13px "Barlow Condensed", sans-serif';
  ctx.fillText('OFFICIAL GAME BALL', w * 0.5, h * 0.39);
  ctx.restore();

  // Seams (equator, meridian, and curved ribs) — matte rubber channels
  const drawSeam = (fn: (c: CanvasRenderingContext2D) => void) => {
    ctx.strokeStyle = '#181412';
    ctx.lineWidth = 8;
    fn(ctx);
    bCtx.strokeStyle = '#141414';
    bCtx.lineWidth = 9;
    fn(bCtx);
    rCtx.strokeStyle = '#dedede';
    rCtx.lineWidth = 9;
    fn(rCtx);
  };

  // Horizontal equator
  drawSeam((c) => {
    c.beginPath();
    c.moveTo(0, h / 2);
    c.lineTo(w, h / 2);
    c.stroke();
  });

  // Vertical seams
  drawSeam((c) => {
    c.beginPath();
    c.moveTo(w * 0.25, 0);
    c.lineTo(w * 0.25, h);
    c.moveTo(w * 0.75, 0);
    c.lineTo(w * 0.75, h);
    c.stroke();
  });

  // Classic basketball curved side seams
  drawSeam((c) => {
    c.beginPath();
    c.bezierCurveTo(w * 0.05, h * 0.18, w * 0.45, h * 0.18, w * 0.5, h * 0.5);
    c.moveTo(0, h * 0.16);
    c.bezierCurveTo(w * 0.15, h * 0.42, w * 0.35, h * 0.42, w * 0.5, h * 0.16);
    c.stroke();

    c.beginPath();
    c.moveTo(w * 0.5, h * 0.84);
    c.bezierCurveTo(w * 0.65, h * 0.58, w * 0.85, h * 0.58, w, h * 0.84);
    c.stroke();
  });

  const map = configureColorTexture(canvas, maxAnisotropy);
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
}

export function createJerseyTexture(
  team: TeamId,
  jerseyNumber: number,
  playerName: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const primary = team === 'home' ? '#1d4ed8' : '#b91c1c';
  const primaryDark = team === 'home' ? '#172554' : '#7f1d1d';
  const trim = team === 'home' ? '#f59e0b' : '#f8fafc';
  const darkTrim = team === 'home' ? '#0f172a' : '#111827';

  // Vertical fabric gradient for richer chest/hem depth
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, primary);
  bgGrad.addColorStop(0.75, primary);
  bgGrad.addColorStop(1, primaryDark);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle athletic mesh perforation dots
  ctx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 0; y < h; y += 8) {
    for (let x = y % 16 === 0 ? 0 : 4; x < w; x += 8) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Side gusset stripes (at UV 0.0 and 0.5/1.0 wraps)
  ctx.fillStyle = trim;
  ctx.fillRect(0, 0, 32, h);
  ctx.fillRect(w * 0.5 - 16, 0, 32, h);
  ctx.fillRect(w - 32, 0, 32, h);

  ctx.fillStyle = darkTrim;
  ctx.fillRect(12, 0, 8, h);
  ctx.fillRect(w * 0.5 - 4, 0, 8, h);
  ctx.fillRect(w - 20, 0, 8, h);

  // Ribbed V-neck collar & armhole trim curves
  ctx.fillStyle = trim;
  ctx.fillRect(0, 0, w, 20);
  ctx.fillStyle = darkTrim;
  ctx.fillRect(0, 20, w, 6);

  // Front V-neck dip at UV x = 0.25
  ctx.fillStyle = darkTrim;
  ctx.beginPath();
  ctx.moveTo(w * 0.25 - 42, 0);
  ctx.lineTo(w * 0.25, 62);
  ctx.lineTo(w * 0.25 + 42, 0);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = trim;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(w * 0.25 - 42, 4);
  ctx.lineTo(w * 0.25, 60);
  ctx.lineTo(w * 0.25 + 42, 4);
  ctx.stroke();

  // Subtle shoulder chest band accent
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 74, w, 10);

  // Front team wordmark + number (UV x = 0.25)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 34px "Barlow Condensed", sans-serif';
  ctx.lineWidth = 5;
  ctx.strokeStyle = darkTrim;
  ctx.strokeText(team === 'home' ? 'METRO' : 'TITANS', w * 0.25, 138);
  ctx.fillStyle = trim;
  ctx.fillText(team === 'home' ? 'METRO' : 'TITANS', w * 0.25, 138);

  ctx.font = '800 162px "Barlow Condensed", sans-serif';
  ctx.lineWidth = 10;
  ctx.strokeStyle = darkTrim;
  ctx.strokeText(String(jerseyNumber), w * 0.25, 282);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(jerseyNumber), w * 0.25, 282);
  ctx.restore();

  // Back player last name + number (UV x = 0.75)
  const lastName = playerName.includes(' ')
    ? playerName.split(' ').slice(1).join(' ').toUpperCase()
    : playerName.toUpperCase();
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 34px "Barlow Condensed", sans-serif';
  ctx.lineWidth = 5;
  ctx.strokeStyle = darkTrim;
  ctx.strokeText(lastName, w * 0.75, 118);
  ctx.fillStyle = trim;
  ctx.fillText(lastName, w * 0.75, 118);

  ctx.font = '800 170px "Barlow Condensed", sans-serif';
  ctx.lineWidth = 10;
  ctx.strokeStyle = darkTrim;
  ctx.strokeText(String(jerseyNumber), w * 0.75, 282);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(jerseyNumber), w * 0.75, 282);
  ctx.restore();

  return configureColorTexture(canvas, maxAnisotropy);
}

export function createShortsTexture(
  team: TeamId,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const primary = team === 'home' ? '#1e40af' : '#991b1b';
  const trim = team === 'home' ? '#f59e0b' : '#f1f5f9';
  const darkTrim = team === 'home' ? '#0f172a' : '#111827';

  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, w, h);

  // Waistband
  ctx.fillStyle = darkTrim;
  ctx.fillRect(0, 0, w, 34);
  ctx.fillStyle = trim;
  ctx.fillRect(0, 34, w, 10);

  // Side stripes matching jersey
  ctx.fillStyle = trim;
  ctx.fillRect(0, 0, 18, h);
  ctx.fillRect(w * 0.5 - 9, 0, 18, h);
  ctx.fillRect(w - 18, 0, 18, h);

  ctx.fillStyle = darkTrim;
  ctx.fillRect(6, 0, 6, h);
  ctx.fillRect(w * 0.5 - 3, 0, 6, h);
  ctx.fillRect(w - 12, 0, 6, h);

  // Bottom hem trim
  ctx.fillStyle = trim;
  ctx.fillRect(0, h - 14, w, 8);

  return configureColorTexture(canvas, maxAnisotropy);
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    4,
    size / 2,
    size / 2,
    size / 2
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createJumbotronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c1220';
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 240);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 62px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('METRO ARENA', 256, 108);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 34px "Barlow Condensed", sans-serif';
  ctx.fillText('SHADOWHOOP 5V5 CHAMPIONSHIP', 256, 166);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface LiveJumbotronController {
  texture: THREE.CanvasTexture;
  update: (
    homeScore: number,
    awayScore: number,
    quarter: number,
    clockSeconds: number,
    shotClock: number,
    flashTitle: string | null,
    flashTeam: 'home' | 'away' | 'neutral'
  ) => void;
}

export function createLiveJumbotronController(
  maxAnisotropy: number
): LiveJumbotronController {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(4, maxAnisotropy);

  let lastKey = '';

  const update = (
    homeScore: number,
    awayScore: number,
    quarter: number,
    clockSeconds: number,
    shotClock: number,
    flashTitle: string | null,
    flashTeam: 'home' | 'away' | 'neutral'
  ) => {
    const clockSecInt = Math.max(0, Math.ceil(clockSeconds));
    const shotSecInt = Math.max(0, Math.ceil(shotClock));
    const key = `${homeScore}|${awayScore}|${quarter}|${clockSecInt}|${shotSecInt}|${flashTitle ?? ''}|${flashTeam}`;
    if (key === lastKey) return;
    lastKey = key;

    // Deep broadcast slate gradient
    const bg = ctx.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, '#070b14');
    bg.addColorStop(1, '#111a2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 256);

    // Outer illuminated frame
    const accent =
      flashTitle && flashTeam === 'home'
        ? '#3b82f6'
        : flashTitle && flashTeam === 'away'
          ? '#ef4444'
          : '#f59e0b';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 7;
    ctx.strokeRect(6, 6, 500, 244);

    // Header bar
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(10, 10, 492, 42);
    ctx.fillStyle = '#f59e0b';
    ctx.font = '800 22px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('SHADOWHOOP', 24, 38);
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText('METRO ARENA', 488, 38);

    // Home team block
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(22, 66, 130, 108);
    ctx.fillStyle = '#e0f2fe';
    ctx.font = '700 24px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('METRO', 87, 94);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 66px "Barlow Condensed", sans-serif';
    ctx.fillText(String(homeScore), 87, 158);

    // Away team block
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(360, 66, 130, 108);
    ctx.fillStyle = '#fee2e2';
    ctx.font = '700 24px "Barlow Condensed", sans-serif';
    ctx.fillText('TITANS', 425, 94);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 66px "Barlow Condensed", sans-serif';
    ctx.fillText(String(awayScore), 425, 158);

    // Center clock block
    const mins = Math.floor(clockSecInt / 60);
    const rem = clockSecInt % 60;
    const clockStr = `${mins}:${rem.toString().padStart(2, '0')}`;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(164, 66, 184, 108);
    const qLabel =
      quarter <= 4 ? `Q${quarter}` : quarter === 5 ? 'OT' : `OT${quarter - 4}`;
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 22px "Barlow Condensed", sans-serif';
    ctx.fillText(qLabel, 256, 92);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 44px "Barlow Condensed", sans-serif';
    ctx.fillText(clockStr, 256, 134);
    ctx.fillStyle = shotSecInt <= 5 ? '#f87171' : '#fbbf24';
    ctx.font = '700 22px "Barlow Condensed", sans-serif';
    ctx.fillText(`SHOT ${shotSecInt.toString().padStart(2, '0')}`, 256, 164);

    // Bottom dynamic ticker / play flash
    ctx.fillStyle = flashTitle ? accent : '#162036';
    ctx.fillRect(22, 188, 468, 46);
    ctx.fillStyle = flashTitle ? '#070b14' : '#cbd5e1';
    ctx.font = '800 28px "Barlow Condensed", sans-serif';
    ctx.fillText(
      flashTitle ? flashTitle.toUpperCase() : '5V5 PRO CHAMPIONSHIP · LIVE',
      256,
      220
    );

    texture.needsUpdate = true;
  };

  update(0, 0, 1, 180, 24, null, 'neutral');
  return { texture, update };
}

export interface LiveShotClockController {
  texture: THREE.CanvasTexture;
  update: (shotClock: number, clockSeconds: number) => void;
}

export function createLiveShotClockController(): LiveShotClockController {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  let lastKey = '';

  const update = (shotClock: number, clockSeconds: number) => {
    const sc = Math.max(0, Math.ceil(shotClock));
    const gc = Math.max(0, Math.ceil(clockSeconds));
    const key = `${sc}|${gc}`;
    if (key === lastKey) return;
    lastKey = key;

    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, 256, 160);

    ctx.strokeStyle = sc <= 5 ? '#ef4444' : '#334155';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 248, 152);

    // Giant glowing shot clock digits
    ctx.fillStyle = sc <= 5 ? '#ef4444' : '#f97316';
    ctx.font = '800 94px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(sc.toString().padStart(2, '0'), 128, 102);

    // Game clock strip underneath
    const mins = Math.floor(gc / 60);
    const rem = gc % 60;
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 32px "Barlow Condensed", sans-serif';
    ctx.fillText(`${mins}:${rem.toString().padStart(2, '0')}`, 128, 144);

    texture.needsUpdate = true;
  };

  update(24, 180);
  return { texture, update };
}

export function createLedRibbonTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#091124');
  grad.addColorStop(0.5, '#172554');
  grad.addColorStop(1, '#091124');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 128);

  // Subtle top/bottom accent stripes
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 6, 1024, 6);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 116, 1024, 6);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 54px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SHADOWHOOP  ·  METRO ARENA  ·  PRO SERIES  ·', 512, 82);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}
