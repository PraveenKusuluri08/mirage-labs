import * as THREE from 'three';

const cache = new Map<string, THREE.CanvasTexture>();

function make(key: string, w: number, h: number, repeat: [number, number], draw: (ctx: CanvasRenderingContext2D) => void) {
  let t = cache.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** Light polished concrete with soft mottling and faint seams. */
export const concreteTex = () => make('concrete', 512, 512, [3, 1.5], (ctx) => {
  ctx.fillStyle = '#c9c6c0';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 260; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 10 + rnd() * 50;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() > 0.5 ? '255,255,255' : '150,145,140';
    g.addColorStop(0, `rgba(${tone},0.1)`);
    g.addColorStop(1, `rgba(${tone},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.fillStyle = 'rgba(120,115,110,0.18)';
  ctx.fillRect(0, 0, 512, 2);
  ctx.fillRect(0, 0, 2, 512);
});

/** Wood planks. */
export const woodTex = (base = '#d9b48a', key = 'wood') => make(key, 512, 512, [3, 2], (ctx) => {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);
  const rows = 8;
  const rh = 512 / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 200;
    while (x < 512) {
      const len = 160 + rnd() * 200;
      const l = (rnd() - 0.5) * 18;
      ctx.fillStyle = `rgba(${l > 0 ? '255,255,255' : '90,55,25'},${Math.abs(l) / 90})`;
      ctx.fillRect(x, r * rh, len, rh);
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = 'rgba(110,70,35,0.08)';
        ctx.fillRect(x, r * rh + rnd() * rh, len, 1.5);
      }
      ctx.fillStyle = 'rgba(90,55,25,0.35)';
      ctx.fillRect(x, r * rh, 2, rh);
      x += len;
    }
    ctx.fillStyle = 'rgba(90,55,25,0.35)';
    ctx.fillRect(0, r * rh, 512, 2);
  }
});

/** Dark polished marble with veins. */
export const marbleTex = () => make('marble', 512, 512, [2, 1], (ctx) => {
  ctx.fillStyle = '#4a4542';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14; i++) {
    ctx.strokeStyle = `rgba(225,215,200,${0.04 + rnd() * 0.07})`;
    ctx.lineWidth = 0.6 + rnd() * 1.6;
    ctx.beginPath();
    let x = rnd() * 512, y = rnd() * 512;
    ctx.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (rnd() - 0.3) * 90;
      y += (rnd() - 0.5) * 90;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, 512, 2);
  ctx.fillRect(0, 0, 2, 512);
  ctx.fillRect(0, 255, 512, 2);
  ctx.fillRect(255, 0, 2, 512);
});

/** Raised data-center floor: 60cm grey tiles, some perforated. */
export const tileTex = () => make('tiles', 512, 512, [9, 4], (ctx) => {
  const n = 2;
  const s = 512 / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      ctx.fillStyle = '#262c35';
      ctx.fillRect(i * s, j * s, s, s);
      ctx.fillStyle = '#3a424e';
      ctx.fillRect(i * s + 5, j * s + 5, s - 10, s - 10);
      if ((i + j) % 2 === 0) {
        ctx.fillStyle = '#2a3039';
        for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) ctx.fillRect(i * s + 24 + a * 18, j * s + 24 + b * 18, 8, 8);
      }
    }
  }
});
