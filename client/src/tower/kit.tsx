import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type V3 = [number, number, number];

/* ---------------- shared geometry & materials ---------------- */

const geoCache = new Map<string, THREE.BufferGeometry>();
export function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g as T;
}

export const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 18, 14),
  sphereLo: new THREE.SphereGeometry(0.5, 10, 8),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 18),
  cylLo: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  plane: new THREE.PlaneGeometry(1, 1),
  circle: new THREE.CircleGeometry(0.5, 28),
};

export const rbox = (w: number, h: number, d: number, r = 0.05) =>
  geo(`rb${w}|${h}|${d}|${r}`, () => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)));
export const taper = (rt: number, rb: number, h: number, seg = 16) =>
  geo(`tp${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));

interface MatOpts { e?: string; ei?: number; opacity?: number; basic?: boolean; side?: THREE.Side; env?: number }
const matCache = new Map<string, THREE.Material>();
export function mat(color: string, rough = 0.8, metal = 0, o: MatOpts = {}): THREE.Material {
  const key = `${color}|${rough}|${metal}|${o.e ?? ''}|${o.ei ?? 0}|${o.opacity ?? 1}|${o.basic ? 1 : 0}|${o.side ?? 0}`;
  let m = matCache.get(key);
  if (!m) {
    const transparent = o.opacity != null && o.opacity < 1;
    m = o.basic
      ? new THREE.MeshBasicMaterial({ color, transparent, opacity: o.opacity ?? 1, toneMapped: false, side: o.side ?? THREE.FrontSide, depthWrite: !transparent })
      : new THREE.MeshStandardMaterial({
        color, roughness: rough, metalness: metal, emissive: o.e ?? '#000000', emissiveIntensity: o.ei ?? 0,
        transparent, opacity: o.opacity ?? 1, depthWrite: !transparent, side: o.side ?? THREE.FrontSide,
      });
    matCache.set(key, m);
  }
  return m;
}
export const glow = (color: string, opacity = 1) => mat(color, 1, 0, { basic: true, opacity });

/* ---------------- primitives ---------------- */

interface PrimProps { p: V3; s: V3; c?: string; r?: number; m?: number; rot?: V3; cast?: boolean; material?: THREE.Material }

export function B({ p, s, c = '#ffffff', r = 0.8, m = 0, rot, cast = false, material }: PrimProps) {
  return <mesh position={p} scale={s} rotation={rot} geometry={G.box} material={material ?? mat(c, r, m)} castShadow={cast} receiveShadow />;
}
/** Rounded box. */
export function RB({ p, s, c = '#ffffff', r = 0.8, m = 0, rot, cast = false, rad = 0.05, material }: PrimProps & { rad?: number }) {
  return <mesh position={p} rotation={rot} geometry={rbox(s[0], s[1], s[2], rad)} material={material ?? mat(c, r, m)} castShadow={cast} receiveShadow />;
}
export function Cyl({ p, s, c = '#ffffff', r = 0.8, m = 0, rot, cast = false, lo, material }: PrimProps & { lo?: boolean }) {
  return <mesh position={p} scale={s} rotation={rot} geometry={lo ? G.cylLo : G.cyl} material={material ?? mat(c, r, m)} castShadow={cast} receiveShadow />;
}
export function Sph({ p, s, c = '#ffffff', r = 0.8, m = 0, rot, cast = false, lo, material }: PrimProps & { lo?: boolean }) {
  return <mesh position={p} scale={s} rotation={rot} geometry={lo ? G.sphereLo : G.sphere} material={material ?? mat(c, r, m)} castShadow={cast} receiveShadow />;
}

/* ---------------- canvas panels ---------------- */

export function useCanvasTexture(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, W: number, H: number) => void) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext('2d')!, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

const FONT = 'Inter, system-ui, -apple-system, sans-serif';

/** A flat panel showing text drawn on a canvas, so signs and screens are real 3D surfaces. */
export function TextPanel({
  position, rotation, size, lines, bg = '#0f172a', fg = '#f8fafc', accent, title, glow: lit = true, frame,
}: {
  position: V3; rotation?: V3; size: [number, number]; lines: string[]; bg?: string; fg?: string; accent?: string; title?: string; glow?: boolean; frame?: string;
}) {
  const W = 1024;
  const H = Math.round((W * size[1]) / size[0]);
  const texture = useCanvasTexture(JSON.stringify([lines, bg, fg, accent, title, size]), W, H, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    let y = 0;
    if (title) {
      const th = Math.min(H * 0.3, 110);
      ctx.fillStyle = accent ?? '#f59e0b';
      ctx.fillRect(28, th * 0.42, 10, th * 0.5);
      ctx.fillStyle = accent ?? '#f59e0b';
      ctx.font = `800 ${Math.round(th * 0.42)}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(title, 54, th * 0.68);
      y = th * 1.05;
    }
    const rest = H - y;
    const lh = Math.min(rest / Math.max(lines.length, 1), title ? 72 : H * 0.8);
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    lines.forEach((line, i) => {
      ctx.font = `${i === 0 && !title ? 800 : 600} ${Math.round(lh * 0.6)}px ${FONT}`;
      let text = line;
      while (ctx.measureText(text).width > W - 70 && text.length > 3) text = `${text.slice(0, -2)}…`;
      ctx.fillText(text, title ? 54 : 32, y + lh * (i + 0.5));
    });
  });
  return (
    <group position={position} rotation={rotation}>
      {frame && <mesh position={[0, 0, -0.03]} scale={[size[0] + 0.1, size[1] + 0.1, 0.05]} geometry={G.box} material={mat(frame, 0.4, 0.5)} />}
      <mesh scale={[size[0], size[1], 1]} geometry={G.plane}>
        {lit ? <meshBasicMaterial map={texture} toneMapped={false} /> : <meshStandardMaterial map={texture} roughness={0.8} />}
      </mesh>
    </group>
  );
}

/** "PROJECT STATUS" wall screen with a big number and a small line chart. */
export function StatusScreen({ p, rot, size = [2.6, 1.6], title = 'PROJECT STATUS', value, caption, series, accent = '#3b82f6' }: {
  p: V3; rot?: V3; size?: [number, number]; title?: string; value: string | number; caption: string; series: number[]; accent?: string;
}) {
  const W = 768;
  const H = Math.round((W * size[1]) / size[0]);
  const texture = useCanvasTexture(JSON.stringify([title, value, caption, series, accent, size]), W, H, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${Math.round(H * 0.1)}px ${FONT}`;
    ctx.textBaseline = 'top';
    ctx.fillText(title, W * 0.06, H * 0.07);
    ctx.fillStyle = '#64748b';
    ctx.font = `600 ${Math.round(H * 0.06)}px ${FONT}`;
    ctx.fillText(caption, W * 0.06, H * 0.22);
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${Math.round(H * 0.2)}px ${FONT}`;
    ctx.fillText(String(value), W * 0.06, H * 0.3);
    const x0 = W * 0.06, x1 = W * 0.94, y0 = H * 0.92, y1 = H * 0.55;
    const max = Math.max(1, ...series);
    const pts = series.map((v, i) => [x0 + ((x1 - x0) * i) / Math.max(1, series.length - 1), y0 - ((y0 - y1) * v) / max] as const);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(x1, y0);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, y1, 0, y0);
    grad.addColorStop(0, `${accent}88`);
    grad.addColorStop(1, `${accent}08`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    for (let i = 0; i < 4; i++) ctx.fillRect(W * 0.62 + i * W * 0.08, H * 0.12, W * 0.055, H * 0.2 + ((i * 37) % 30));
  });
  return (
    <group position={p} rotation={rot}>
      <mesh position={[0, 0, -0.03]} scale={[size[0] + 0.08, size[1] + 0.08, 0.05]} geometry={G.box} material={mat('#1f2937', 0.4, 0.3)} />
      <mesh scale={[size[0], size[1], 1]} geometry={G.plane}>
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

const NOTE_COLORS = ['#fde047', '#fdba74', '#86efac', '#93c5fd', '#f9a8d4', '#fcd34d'];

/** Whiteboard (optionally kanban-style with columns) covered in sticky notes. */
export function Whiteboard({ p, rot, w = 2.4, h = 1.3, columns, seed = 1, stand = false }: {
  p: V3; rot?: V3; w?: number; h?: number; columns?: string[]; seed?: number; stand?: boolean;
}) {
  const W = 768;
  const H = Math.round((W * h) / w);
  const texture = useCanvasTexture(JSON.stringify(['wb', w, h, columns, seed]), W, H, (ctx) => {
    ctx.fillStyle = '#fbfbfa';
    ctx.fillRect(0, 0, W, H);
    let r = seed * 9301;
    const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    if (columns?.length) {
      const cw = W / columns.length;
      columns.forEach((col, i) => {
        ctx.fillStyle = '#334155';
        ctx.font = `800 ${Math.round(H * 0.08)}px ${FONT}`;
        ctx.textBaseline = 'top';
        ctx.fillText(col, i * cw + 18, 16);
        if (i) {
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(i * cw, 10, 3, H - 20);
        }
        const n = 2 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          ctx.fillStyle = NOTE_COLORS[Math.floor(rnd() * NOTE_COLORS.length)];
          ctx.fillRect(i * cw + 18 + (k % 2) * cw * 0.45, H * 0.2 + Math.floor(k / 2) * H * 0.26 + rnd() * 8, cw * 0.38, H * 0.2);
        }
      });
    } else {
      for (let k = 0; k < 14; k++) {
        ctx.fillStyle = NOTE_COLORS[Math.floor(rnd() * NOTE_COLORS.length)];
        const x = W * 0.06 + (k % 5) * W * 0.12 + rnd() * 10;
        const y = H * 0.12 + Math.floor(k / 5) * H * 0.28 + rnd() * 10;
        ctx.fillRect(x, y, W * 0.09, H * 0.2);
      }
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(W * 0.7, H * 0.75);
      ctx.bezierCurveTo(W * 0.78, H * 0.3, W * 0.86, H * 0.9, W * 0.94, H * 0.25);
      ctx.stroke();
    }
  });
  return (
    <group position={p} rotation={rot}>
      <mesh position={[0, 0, -0.025]} scale={[w + 0.08, h + 0.08, 0.04]} geometry={G.box} material={mat('#cbd5e1', 0.4, 0.6)} />
      <mesh scale={[w, h, 1]} geometry={G.plane}>
        <meshStandardMaterial map={texture} roughness={0.5} />
      </mesh>
      <B p={[0, -h / 2 - 0.06, 0.04]} s={[w * 0.9, 0.04, 0.08]} c="#94a3b8" m={0.5} r={0.4} />
      {stand && (
        <>
          {[-1, 1].map((s) => <B key={s} p={[s * (w / 2 - 0.1), -h / 2 - 0.4, -0.03]} s={[0.05, 1.0, 0.05]} c="#94a3b8" m={0.6} r={0.3} />)}
          {[-1, 1].map((s) => <B key={`f${s}`} p={[s * (w / 2 - 0.1), -h / 2 - 0.9, -0.03]} s={[0.06, 0.04, 0.6]} c="#64748b" m={0.6} r={0.3} />)}
        </>
      )}
    </group>
  );
}

/* ---------------- plants ---------------- */

const LEAF = ['#3f7d20', '#4d9a28', '#2f6b1a', '#5aa832'];

function Pot({ c = '#f5f5f4', r = 0.22, h = 0.44 }: { c?: string; r?: number; h?: number }) {
  return (
    <group>
      <mesh position={[0, h / 2, 0]} geometry={taper(r, r * 0.75, h)} material={mat(c, 0.55)} castShadow receiveShadow />
      <mesh position={[0, h - 0.02, 0]} scale={[r * 1.8, 0.02, r * 1.8]} geometry={G.cylLo} material={mat('#3f2a1d', 1)} />
    </group>
  );
}

/** Tall fiddle-leaf fig: thin trunk, big glossy paddle leaves. */
export function FiddleLeaf({ p, s = 1, pot = '#f5f5f4' }: { p: V3; s?: number; pot?: string }) {
  const leaves = useMemo(() => Array.from({ length: 16 }, (_, i) => {
    const a = i * 2.4;
    const y = 0.95 + (i / 16) * 0.95;
    const rr = 0.18 + (1 - i / 16) * 0.12;
    return { pos: [Math.cos(a) * rr, y, Math.sin(a) * rr] as V3, rot: [0.5 * Math.sin(a), -a, 0.7] as V3, c: LEAF[i % 4] };
  }), []);
  return (
    <group position={p} scale={s}>
      <Pot c={pot} r={0.24} h={0.5} />
      <Cyl p={[0, 1.1, 0]} s={[0.05, 1.3, 0.05]} c="#6b4f2a" lo />
      {leaves.map((l, i) => (
        <mesh key={i} position={l.pos} rotation={l.rot} scale={[0.3, 0.42, 0.06]} geometry={G.sphereLo} material={mat(l.c, 0.45)} castShadow />
      ))}
    </group>
  );
}

/** Snake plant: upright pointed blades. */
export function SnakePlant({ p, s = 1, pot = '#e7e5e4' }: { p: V3; s?: number; pot?: string }) {
  const blades = useMemo(() => Array.from({ length: 9 }, (_, i) => {
    const a = (i / 9) * Math.PI * 2;
    return { pos: [Math.cos(a) * 0.09, 0.62 + (i % 3) * 0.06, Math.sin(a) * 0.09] as V3, rot: [Math.sin(a) * 0.18, a, Math.cos(a) * 0.18] as V3, h: 0.7 + (i % 3) * 0.18 };
  }), []);
  return (
    <group position={p} scale={s}>
      <Pot c={pot} r={0.2} h={0.4} />
      {blades.map((b, i) => (
        <mesh key={i} position={b.pos} rotation={b.rot} scale={[0.09, b.h, 0.025]} geometry={G.cone} material={mat(i % 2 ? '#3f6212' : '#4d7c0f', 0.6)} castShadow />
      ))}
    </group>
  );
}

/** Round bush in a pot. */
export function Bush({ p, s = 1, pot = '#d6d3d1' }: { p: V3; s?: number; pot?: string }) {
  return (
    <group position={p} scale={s}>
      <Pot c={pot} r={0.26} h={0.42} />
      <Sph p={[0, 0.78, 0]} s={[0.72, 0.66, 0.72]} c="#4d9a28" lo cast />
      <Sph p={[0.18, 0.95, 0.08]} s={[0.42, 0.4, 0.42]} c="#5aa832" lo />
      <Sph p={[-0.16, 0.92, -0.1]} s={[0.4, 0.38, 0.4]} c="#3f7d20" lo />
    </group>
  );
}

/** Leafy palm-like plant with arching fronds. */
export function Palmette({ p, s = 1, pot = '#57534e' }: { p: V3; s?: number; pot?: string }) {
  return (
    <group position={p} scale={s}>
      <Pot c={pot} r={0.24} h={0.46} />
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.25, 0.85, Math.sin(a) * 0.25]} rotation={[0, -a, 0.9]} scale={[0.12, 0.85, 0.3]} geometry={G.sphereLo} material={mat(LEAF[i % 4], 0.5)} castShadow />
        );
      })}
    </group>
  );
}

/** Small plant for desks and shelves. */
export function SmallPlant({ p, s = 1, pot = '#f5f5f4', kind = 0 }: { p: V3; s?: number; pot?: string; kind?: number }) {
  return (
    <group position={p} scale={s}>
      <mesh position={[0, 0.07, 0]} geometry={taper(0.08, 0.06, 0.14, 12)} material={mat(pot, 0.5)} />
      {kind % 2 === 0 ? (
        <Sph p={[0, 0.2, 0]} s={[0.2, 0.17, 0.2]} c={LEAF[kind % 4]} lo />
      ) : (
        [0, 1, 2, 3].map((i) => <mesh key={i} position={[0, 0.2, 0]} rotation={[0.35 * Math.cos(i * 1.6), i * 1.6, 0.35 * Math.sin(i * 1.6)]} scale={[0.04, 0.22, 0.012]} geometry={G.cone} material={mat('#4d7c0f', 0.6)} />)
      )}
    </group>
  );
}

/** Pot hanging from the ceiling with trailing vines. `p` is the ceiling attachment point. */
export function HangingPlant({ p, drop = 0.8 }: { p: V3; drop?: number }) {
  return (
    <group position={p}>
      <Cyl p={[0, -drop / 2, 0]} s={[0.008, drop, 0.008]} c="#a8a29e" lo />
      <mesh position={[0, -drop - 0.1, 0]} geometry={taper(0.16, 0.1, 0.2, 14)} material={mat('#f5f5f4', 0.5)} castShadow />
      <Sph p={[0, -drop + 0.02, 0]} s={[0.36, 0.2, 0.36]} c="#4d9a28" lo />
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2;
        const len = 0.35 + (i % 3) * 0.15;
        return (
          <group key={i} position={[Math.cos(a) * 0.15, -drop - 0.05, Math.sin(a) * 0.15]}>
            {Array.from({ length: Math.round(len / 0.09) }, (_, k) => (
              <Sph key={k} p={[0, -k * 0.09, 0]} s={[0.09, 0.08, 0.09]} c={LEAF[(i + k) % 4]} lo />
            ))}
          </group>
        );
      })}
    </group>
  );
}

/* ---------------- furniture ---------------- */

/** Ergonomic office chair, seat top at ~0.5, backrest towards -z (the worker faces +z). */
export function OfficeChair({ p, rot = 0, c = '#e5e7eb', frame = '#9ca3af' }: { p: V3; rot?: number; c?: string; frame?: string }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <RB p={[0, 0.46, 0]} s={[0.58, 0.09, 0.54]} c={c} rad={0.04} cast />
      <RB p={[0, 0.88, -0.3]} s={[0.54, 0.62, 0.08]} c={c} rad={0.04} rot={[-0.12, 0, 0]} cast />
      <B p={[0, 0.6, -0.27]} s={[0.06, 0.28, 0.04]} c={frame} m={0.5} r={0.4} />
      <Cyl p={[0, 0.27, 0]} s={[0.05, 0.36, 0.05]} c={frame} m={0.6} r={0.3} lo />
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2;
        return <B key={i} p={[Math.sin(a) * 0.17, 0.06, Math.cos(a) * 0.17]} s={[0.05, 0.04, 0.34]} rot={[0, a, 0]} c={frame} m={0.5} r={0.4} />;
      })}
    </group>
  );
}

/** Simple side chair used around tables. Faces +z by default. */
export function SideChair({ p, rot = 0, c = '#d6c2a1', leg = '#78716c' }: { p: V3; rot?: number; c?: string; leg?: string }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <RB p={[0, 0.45, 0]} s={[0.44, 0.06, 0.42]} c={c} rad={0.025} />
      <RB p={[0, 0.72, -0.2]} s={[0.42, 0.42, 0.05]} c={c} rad={0.025} />
      {[-0.17, 0.17].flatMap((x) => [-0.16, 0.16].map((z) => <Cyl key={`${x}${z}`} p={[x, 0.21, z]} s={[0.035, 0.42, 0.035]} c={leg} lo />))}
    </group>
  );
}

export function Monitor({ p, active, color, rot = 0, w = 0.62 }: { p: V3; active: boolean; color: string; rot?: number; w?: number }) {
  const screen = useRef<THREE.MeshStandardMaterial>(null!);
  useFrame(({ clock }) => {
    if (screen.current) screen.current.emissiveIntensity = active ? 0.9 + Math.sin(clock.elapsedTime * 3 + p[0]) * 0.25 : 0.12;
  });
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <B p={[0, 0.01, 0]} s={[0.22, 0.02, 0.16]} c="#d1d5db" m={0.4} r={0.4} />
      <B p={[0, 0.16, 0.02]} s={[0.04, 0.3, 0.03]} c="#d1d5db" m={0.4} r={0.4} />
      <RB p={[0, 0.38, 0]} s={[w, w * 0.6, 0.035]} c="#e5e7eb" r={0.4} m={0.2} rad={0.012} cast />
      <mesh position={[0, 0.38, -0.019]} rotation={[0, Math.PI, 0]} scale={[w - 0.04, w * 0.6 - 0.04, 1]} geometry={G.plane}>
        <meshStandardMaterial ref={screen} color="#0f172a" emissive={color} emissiveIntensity={0.12} roughness={0.3} />
      </mesh>
      {/* glowing status strip on the back, visible from the street side */}
      <mesh position={[0, 0.2, 0.019]} scale={[w * 0.5, 0.012, 1]} geometry={G.plane} material={active ? glow(color) : mat('#cbd5e1', 0.5)} />
    </group>
  );
}

export function DeskLamp({ p, rot = 0 }: { p: V3; rot?: number }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <Cyl p={[0, 0.01, 0]} s={[0.12, 0.02, 0.12]} c="#1f2937" lo />
      <B p={[0, 0.2, 0]} s={[0.02, 0.4, 0.02]} rot={[0.25, 0, 0]} c="#374151" />
      <B p={[0, 0.38, 0.1]} s={[0.02, 0.02, 0.22]} c="#374151" />
      <mesh position={[0, 0.36, 0.2]} rotation={[0.4, 0, 0]} geometry={taper(0.03, 0.07, 0.08, 12)} material={mat('#111827', 0.5)} />
    </group>
  );
}

export function Mug({ p, c = '#ffffff' }: { p: V3; c?: string }) {
  return <mesh position={[p[0], p[1] + 0.05, p[2]]} geometry={taper(0.04, 0.035, 0.1, 12)} material={mat(c, 0.4)} />;
}

/** Standard work desk centred on x, worker at z = seatZ facing +z. */
export function WorkDesk({ x, y, z, seatZ, active, color, w = 1.6, top = '#d8b98f', chair = '#e5e7eb', monitors = 1, base = '#f8fafc', chairFrame }: {
  x: number; y: number; z: number; seatZ: number; active: boolean; color: string; w?: number; top?: string; chair?: string; monitors?: number; base?: string; chairFrame?: string;
}) {
  return (
    <group position={[x, y, 0]}>
      <RB p={[0, 0.74, z]} s={[w, 0.05, 0.8]} c={top} r={0.45} rad={0.02} cast />
      <B p={[w / 2 - 0.04, 0.36, z]} s={[0.04, 0.72, 0.74]} c={base} r={0.6} />
      <B p={[-w / 2 + 0.24, 0.36, z]} s={[0.42, 0.7, 0.72]} c={base} r={0.6} />
      {[0.2, 0.43].map((yy) => <B key={yy} p={[-w / 2 + 0.24, yy, z + 0.365]} s={[0.36, 0.008, 0.01]} c="#a8a29e" />)}
      <B p={[0, 0.5, z + 0.36]} s={[w - 0.1, 0.4, 0.02]} c={base} r={0.6} />
      {monitors === 1 ? (
        <Monitor p={[0, 0.765, z + 0.18]} active={active} color={color} />
      ) : (
        <>
          <Monitor p={[-0.33, 0.765, z + 0.16]} active={active} color={color} rot={0.18} w={0.56} />
          <Monitor p={[0.33, 0.765, z + 0.16]} active={active} color={color} rot={-0.18} w={0.56} />
        </>
      )}
      <B p={[0, 0.775, z - 0.2]} s={[0.46, 0.02, 0.14]} c="#f8fafc" r={0.5} />
      <B p={[0.34, 0.772, z - 0.2]} s={[0.07, 0.015, 0.1]} c="#f8fafc" r={0.5} />
      <DeskLamp p={[w / 2 - 0.15, 0.765, z + 0.18]} rot={Math.PI} />
      <Mug p={[w / 2 - 0.25, 0.765, z - 0.15]} c={color} />
      <OfficeChair p={[0, 0, seatZ]} c={chair} frame={chairFrame} />
    </group>
  );
}

/** Rounded rug lying on the floor. */
export function Rug({ p, w, d, c, rad = 0.3 }: { p: V3; w: number; d: number; c: string; rad?: number }) {
  return <mesh position={[p[0], p[1] + 0.012, p[2]]} geometry={rbox(w, 0.024, d, rad)} material={mat(c, 0.95)} receiveShadow />;
}

/** Bookshelf against a wall (back faces -z). Books are instanced. */
export function Bookshelf({ p, rot = 0, w = 1.6, h = 2, d = 0.38, c = '#f8fafc', seed = 3, plants = true, binders = false }: {
  p: V3; rot?: number; w?: number; h?: number; d?: number; c?: string; seed?: number; plants?: boolean; binders?: boolean;
}) {
  const shelves = Math.max(2, Math.round(h / 0.42));
  const gap = h / shelves;
  const books = useMemo(() => {
    let r = seed * 7919;
    const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    const palette = binders ? ['#f8fafc', '#e5e7eb', '#cbd5e1', '#1e3a8a', '#e7e5e4'] : ['#be123c', '#1d4ed8', '#15803d', '#ca8a04', '#f8fafc', '#0f766e', '#7c3aed', '#ea580c', '#334155'];
    const out: { x: number; y: number; w: number; h: number; c: string; tilt: number }[] = [];
    for (let s = 0; s < shelves; s++) {
      let x = -w / 2 + 0.06;
      const end = w / 2 - 0.06 - (plants && s % 2 === 1 ? 0.35 : 0);
      if (rnd() < 0.25) x += 0.3;
      while (x < end - 0.06) {
        const bw = binders ? 0.07 : 0.035 + rnd() * 0.04;
        const bh = binders ? gap * 0.78 : gap * (0.55 + rnd() * 0.3);
        if (x + bw > end) break;
        out.push({ x: x + bw / 2, y: s * gap + 0.03 + bh / 2, w: bw, h: bh, c: palette[Math.floor(rnd() * palette.length)], tilt: rnd() < 0.06 ? 0.25 : 0 });
        x += bw + 0.005;
        if (rnd() < 0.08) x += 0.2;
      }
    }
    return out;
  }, [w, h, shelves, gap, seed, plants, binders]);
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    books.forEach((b, i) => {
      q.setFromEuler(new THREE.Euler(0, 0, b.tilt));
      m.compose(new THREE.Vector3(b.x, b.y, 0), q, new THREE.Vector3(b.w, b.h, d * 0.75));
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, col.set(b.c));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [books, d]);
  return (
    <group position={p} rotation={[0, rot, 0]}>
      {[-1, 1].map((s) => <B key={s} p={[s * (w / 2 - 0.02), h / 2, 0]} s={[0.04, h, d]} c={c} r={0.6} cast />)}
      <B p={[0, h / 2, -d / 2 + 0.01]} s={[w, h, 0.02]} c={c} r={0.7} />
      {Array.from({ length: shelves + 1 }, (_, i) => <B key={i} p={[0, i * gap + 0.01, 0]} s={[w, 0.03, d]} c={c} r={0.6} />)}
      <instancedMesh ref={ref} args={[G.box, mat('#ffffff', 0.7), books.length]} />
      {plants && Array.from({ length: Math.floor(shelves / 2) }, (_, i) => (
        <SmallPlant key={i} p={[w / 2 - 0.2, (i * 2 + 1) * gap + 0.02, 0]} s={1.1} kind={i + seed} />
      ))}
    </group>
  );
}

/** Round table with chairs around it. */
export function RoundTable({ p, r = 0.6, chairs = 4, top = '#f8fafc', chair = '#d6c2a1', start = 0 }: { p: V3; r?: number; chairs?: number; top?: string; chair?: string; start?: number }) {
  return (
    <group position={p}>
      <Cyl p={[0, 0.73, 0]} s={[r * 2, 0.04, r * 2]} c={top} r={0.35} cast />
      <Cyl p={[0, 0.37, 0]} s={[0.07, 0.72, 0.07]} c="#a8a29e" m={0.5} r={0.4} lo />
      <Cyl p={[0, 0.015, 0]} s={[0.5, 0.03, 0.5]} c="#a8a29e" m={0.5} r={0.4} />
      {Array.from({ length: chairs }, (_, i) => {
        const a = start + (i / chairs) * Math.PI * 2;
        return <SideChair key={i} p={[Math.sin(a) * (r + 0.35), 0, Math.cos(a) * (r + 0.35)]} rot={a + Math.PI} c={chair} />;
      })}
    </group>
  );
}

export function Sofa({ p, rot = 0, c = '#94a3b8', w = 2 }: { p: V3; rot?: number; c?: string; w?: number }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <RB p={[0, 0.24, 0]} s={[w, 0.3, 0.85]} c={c} rad={0.08} r={0.95} cast />
      {[-1, 1].map((s) => <RB key={s} p={[s * (w / 4 - 0.01), 0.44, 0.04]} s={[w / 2 - 0.12, 0.14, 0.7]} c={c} rad={0.06} r={0.95} />)}
      <RB p={[0, 0.62, -0.34]} s={[w, 0.6, 0.2]} c={c} rad={0.08} r={0.95} cast />
      {[-1, 1].map((s) => <RB key={`a${s}`} p={[s * (w / 2 - 0.08), 0.45, 0]} s={[0.18, 0.46, 0.85]} c={c} rad={0.07} r={0.95} />)}
      {[-1, 1].map((s) => <Cyl key={`l${s}`} p={[s * (w / 2 - 0.12), 0.04, 0.3]} s={[0.05, 0.08, 0.05]} c="#78716c" lo />)}
    </group>
  );
}

export function Armchair({ p, rot = 0, c = '#a8a29e', throwC }: { p: V3; rot?: number; c?: string; throwC?: string }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <RB p={[0, 0.38, 0]} s={[0.8, 0.18, 0.72]} c={c} rad={0.07} r={0.95} cast />
      <RB p={[0, 0.78, -0.3]} s={[0.8, 0.72, 0.16]} c={c} rad={0.08} r={0.95} rot={[-0.18, 0, 0]} cast />
      {[-1, 1].map((s) => <RB key={s} p={[s * 0.38, 0.55, 0]} s={[0.12, 0.28, 0.66]} c={c} rad={0.05} r={0.95} />)}
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <Cyl key={`${sx}${sz}`} p={[sx * 0.3, 0.14, sz * 0.25]} s={[0.04, 0.3, 0.04]} c="#a16207" r={0.6} rot={[sz * 0.15, 0, -sx * 0.15]} lo />))}
      {throwC && <RB p={[0.15, 0.82, -0.2]} s={[0.4, 0.7, 0.05]} c={throwC} rad={0.02} r={1} rot={[-0.3, 0, 0.1]} />}
    </group>
  );
}

export function FloorLamp({ p, on }: { p: V3; on: boolean }) {
  return (
    <group position={p}>
      <Cyl p={[0, 0.015, 0]} s={[0.3, 0.03, 0.3]} c="#d6d3d1" r={0.4} />
      <Cyl p={[0, 0.8, 0]} s={[0.025, 1.6, 0.025]} c="#e7e5e4" m={0.3} r={0.4} lo />
      <B p={[0.12, 1.6, 0]} s={[0.26, 0.02, 0.02]} c="#e7e5e4" />
      <mesh position={[0.25, 1.55, 0]} geometry={taper(0.08, 0.14, 0.16, 16)} material={on ? mat('#fff7ed', 0.6, 0, { e: '#ffd8a0', ei: 1.2 }) : mat('#f5f5f4', 0.6)} />
    </group>
  );
}

export function Printer({ p, rot = 0 }: { p: V3; rot?: number }) {
  return (
    <group position={p} rotation={[0, rot, 0]}>
      <RB p={[0, 0.36, 0]} s={[1.0, 0.72, 0.55]} c="#c69c6d" r={0.6} rad={0.02} cast />
      <B p={[0, 0.22, 0.28]} s={[0.9, 0.01, 0.01]} c="#8b6b47" />
      <RB p={[0.05, 0.9, 0]} s={[0.58, 0.36, 0.46]} c="#27272a" r={0.4} rad={0.03} cast />
      <B p={[0.05, 1.085, 0.02]} s={[0.4, 0.01, 0.3]} c="#3f3f46" />
      <B p={[0.05, 0.95, 0.24]} s={[0.36, 0.02, 0.06]} c="#f8fafc" />
      <B p={[-0.38, 0.77, 0]} s={[0.18, 0.1, 0.26]} c="#f8fafc" />
      <Sph p={[0.27, 1.03, 0.2]} s={[0.025, 0.025, 0.025]} material={glow('#22c55e')} lo />
    </group>
  );
}

export function WaterCooler({ p }: { p: V3 }) {
  return (
    <group position={p}>
      <RB p={[0, 0.5, 0]} s={[0.36, 1.0, 0.36]} c="#f8fafc" r={0.4} rad={0.03} cast />
      <B p={[0, 0.72, 0.185]} s={[0.12, 0.08, 0.02]} c="#3b82f6" />
      <Cyl p={[0, 1.22, 0]} s={[0.3, 0.44, 0.3]} material={mat('#60a5fa', 0.1, 0.1, { opacity: 0.65 })} />
    </group>
  );
}

export function Frame({ p, rot, w, h, c, art }: { p: V3; rot?: V3; w: number; h: number; c: string; art: string[] }) {
  return (
    <group position={p} rotation={rot}>
      <B p={[0, 0, 0]} s={[w + 0.08, h + 0.08, 0.04]} c={c} r={0.4} m={0.3} />
      <B p={[0, 0, 0.022]} s={[w, h, 0.005]} c="#fafaf9" r={0.9} />
      {art.map((col, i) => (
        <B key={i} p={[(i - (art.length - 1) / 2) * (w / (art.length + 0.6)), ((i % 2) - 0.5) * h * 0.15, 0.027]} s={[w / (art.length + 1.4), h * 0.62 - (i % 2) * h * 0.2, 0.005]} c={col} r={0.9} />
      ))}
    </group>
  );
}

/** Kitchen-style bar stool. */
export function Stool({ p, c = '#a16207' }: { p: V3; c?: string }) {
  return (
    <group position={p}>
      <Cyl p={[0, 0.74, 0]} s={[0.36, 0.06, 0.36]} c={c} r={0.6} />
      <Cyl p={[0, 0.37, 0]} s={[0.04, 0.74, 0.04]} c="#57534e" m={0.6} r={0.3} lo />
      <mesh position={[0, 0.3, 0]} rotation={[Math.PI / 2, 0, 0]} geometry={geo('stoolring', () => new THREE.TorusGeometry(0.14, 0.012, 6, 20))} material={mat('#57534e', 0.3, 0.6)} />
      <Cyl p={[0, 0.015, 0]} s={[0.32, 0.03, 0.32]} c="#57534e" m={0.6} r={0.3} />
    </group>
  );
}

export function CoffeeTable({ p, r = 0.45, c = '#f8fafc' }: { p: V3; r?: number; c?: string }) {
  return (
    <group position={p}>
      <Cyl p={[0, 0.4, 0]} s={[r * 2, 0.04, r * 2]} c={c} r={0.4} cast />
      {[0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2;
        return <Cyl key={i} p={[Math.sin(a) * r * 0.6, 0.2, Math.cos(a) * r * 0.6]} s={[0.03, 0.4, 0.03]} c="#a16207" lo />;
      })}
    </group>
  );
}
