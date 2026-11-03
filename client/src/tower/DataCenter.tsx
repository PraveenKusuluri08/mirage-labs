import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FloorCtx } from './Interiors';
import { DESK_Z, PLATE, SEATS, SEAT_Z } from './layout3d';
import { B, Cyl, G, Monitor, OfficeChair, RB, SnakePlant, TextPanel, glow, mat } from './kit';

const RACK_W = 0.66;
const RACK_D = 1.0;
const RACK_H = 2.2;
const RACKS_X = Array.from({ length: 12 }, (_, i) => -3.6 + i * 0.7);
const ROW_A = -3.35;
const ROW_B = -1.0;
const TRAY_Y = 2.75;
const FACE_W = 0.6;
const NET_X = [-2.6, -1.5, -0.4, 0.7, 1.8, 2.9, 4.0];
const NET_Z = 3.45;
const NET_UNITS = [0.35, 0.55, 0.75, 0.95, 1.15];
const UNITS = 16;
const UNIT_H = 0.11;
const UNIT_Y0 = 0.14;

/** Faces with lights: z of the face plane and which way it points. */
const FACES = [
  { z: ROW_A + RACK_D / 2 + 0.012, dir: 1 },
  { z: ROW_B - RACK_D / 2 - 0.012, dir: -1 },
  { z: ROW_B + RACK_D / 2 + 0.012, dir: 1 },
];

let rackTex: THREE.CanvasTexture | null = null;
function rackTexture() {
  if (rackTex) return rackTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#080c12';
  ctx.fillRect(0, 0, 128, 512);
  const px = 512 / 2.1;
  for (let u = 0; u < UNITS; u++) {
    const top = 512 - (UNIT_Y0 - 0.05 + (u + 1) * UNIT_H) * px;
    ctx.fillStyle = u % 3 === 0 ? '#1a2230' : '#141b26';
    ctx.fillRect(6, top + 2, 116, UNIT_H * px - 4);
    ctx.fillStyle = '#0b0f16';
    for (let k = 0; k < 9; k++) ctx.fillRect(14 + k * 9, top + 8, 5, UNIT_H * px - 16);
  }
  const sw = 512 - (2.05 - 0.05) * px;
  ctx.fillStyle = '#2b3546';
  ctx.fillRect(4, sw - 10, 120, 22);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 124, 508);
  rackTex = new THREE.CanvasTexture(c);
  rackTex.colorSpace = THREE.SRGBColorSpace;
  return rackTex;
}

const LED_COLORS = ['#22c55e', '#22c55e', '#38bdf8', '#3b82f6', '#f59e0b', '#a3e635'].map((c) => new THREE.Color(c));

function Leds({ y, fast }: { y: number; fast: boolean }) {
  const leds = useMemo(() => {
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const out: { p: THREE.Vector3; dir: number; c: number; rate: number; phase: number; duty: number; port: boolean }[] = [];
    for (const f of FACES) {
      for (const x of RACKS_X) {
        for (let u = 0; u < UNITS; u++) {
          if (rnd() < 0.12) continue;
          const uy = UNIT_Y0 + u * UNIT_H + UNIT_H / 2;
          const n = 1 + Math.floor(rnd() * 3);
          for (let k = 0; k < n; k++) {
            out.push({ p: new THREE.Vector3(x + f.dir * (0.18 + k * 0.045), uy, f.z), dir: f.dir, c: Math.floor(rnd() * LED_COLORS.length), rate: 0.5 + rnd() * 3, phase: rnd(), duty: 0.3 + rnd() * 0.6, port: false });
          }
        }
        for (let k = 0; k < 12; k++) {
          out.push({ p: new THREE.Vector3(x - 0.26 + k * 0.047, 2.05, f.z + f.dir * 0.004), dir: f.dir, c: k % 4 === 3 ? 4 : 0, rate: 1 + rnd() * 5, phase: rnd(), duty: 0.6, port: true });
        }
      }
    }
    for (const x of NET_X) {
      for (const uy of NET_UNITS) {
        for (let k = 0; k < 12; k++) {
          out.push({ p: new THREE.Vector3(x - 0.25 + k * 0.045, uy + 0.01, NET_Z + 0.215), dir: 1, c: k % 5 === 4 ? 4 : k % 3 === 0 ? 2 : 0, rate: 1 + rnd() * 6, phase: rnd(), duty: 0.55, port: true });
        }
      }
    }
    return out;
  }, []);
  const ref = useRef<THREE.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    leds.forEach((l, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.dir > 0 ? 0 : Math.PI);
      sc.set(l.port ? 0.03 : 0.036, l.port ? 0.026 : 0.03, 1);
      m.compose(new THREE.Vector3(l.p.x, l.p.y + y, l.p.z), q, sc);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, LED_COLORS[l.c]);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  }, [leds, y]);
  const speed = useRef(1);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);
  useFrame(({ clock }, dt) => {
    const mesh = ref.current;
    if (!mesh.instanceColor) return;
    speed.current += ((fast ? 3.2 : 1) - speed.current) * Math.min(1, dt * 2);
    const t = clock.elapsedTime * speed.current;
    const arr = mesh.instanceColor.array as Float32Array;
    for (let i = 0; i < leds.length; i++) {
      const l = leds[i];
      const ph = (t * l.rate + l.phase) % 1;
      const k = ph < l.duty ? 1 : 0.06;
      const c = LED_COLORS[l.c];
      arr[i * 3] = c.r * k * 2.2;
      arr[i * 3 + 1] = c.g * k * 2.2;
      arr[i * 3 + 2] = c.b * k * 2.2;
    }
    mesh.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[G.plane, material, leds.length]} frustumCulled={false} />;
}

function Rack({ x, z, y, rearLit }: { x: number; z: number; y: number; rearLit: boolean }) {
  const tex = rackTexture();
  return (
    <group position={[x, y, z]}>
      <mesh position={[0, RACK_H / 2, 0]} scale={[RACK_W, RACK_H, RACK_D]} geometry={G.box} material={mat('#11161f', 0.45, 0.6)} castShadow receiveShadow />
      {[1, ...(rearLit ? [-1] : [])].map((d) => (
        <mesh key={d} position={[0, 1.1, (d * RACK_D) / 2 + d * 0.002]} rotation={[0, d > 0 ? 0 : Math.PI, 0]} scale={[FACE_W, 2.1, 1]} geometry={G.plane}>
          <meshStandardMaterial map={tex} roughness={0.5} metalness={0.4} />
        </mesh>
      ))}
      <B p={[0, RACK_H + 0.01, 0]} s={[RACK_W + 0.01, 0.02, RACK_D + 0.01]} c="#1f2937" m={0.6} r={0.4} />
    </group>
  );
}

type Pt = [number, number, number];
const CABLE_COLORS = ['#2563eb', '#facc15', '#ef4444', '#22c55e'];

function useCables(y: number) {
  return useMemo(() => {
    let s = 3;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const groups: THREE.BufferGeometry[][] = CABLE_COLORS.map(() => []);
    const add = (pts: Pt[], color: number, r = 0.022, seg = 28) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([a, b, c]) => new THREE.Vector3(a, b + y, c)));
      groups[color % CABLE_COLORS.length].push(new THREE.TubeGeometry(curve, seg, r, 6, false));
    };
    // drops from the overhead trays into each rack top
    for (const z of [ROW_A, ROW_B]) {
      RACKS_X.forEach((x, i) => {
        add([[x - 0.1, TRAY_Y, z], [x - 0.05, TRAY_Y - 0.25, z + 0.05], [x, RACK_H + 0.02, z + 0.1]], i, 0.03, 10);
        if (i % 2) add([[x + 0.1, TRAY_Y, z], [x + 0.14, TRAY_Y - 0.3, z - 0.08], [x + 0.18, RACK_H + 0.02, z - 0.15]], i + 1, 0.02, 10);
      });
    }
    // sagging bundles hanging across the cold aisle between the trays
    for (let k = 0; k < 7; k++) {
      const x = -3.4 + k * 1.2 + rnd() * 0.3;
      const sag = 0.35 + rnd() * 0.3;
      add([[x, TRAY_Y, ROW_A + 0.15], [x + 0.08, TRAY_Y - sag, (ROW_A + ROW_B) / 2], [x + 0.16, TRAY_Y, ROW_B - 0.15]], k, 0.022 + rnd() * 0.012);
      add([[x + 0.05, TRAY_Y, ROW_A + 0.15], [x + 0.12, TRAY_Y - sag - 0.1, (ROW_A + ROW_B) / 2], [x + 0.2, TRAY_Y, ROW_B - 0.15]], k + 1, 0.018);
    }
    // loose loops hanging below the trays
    for (const z of [ROW_A + 0.2, ROW_B + 0.2]) {
      for (let k = 0; k < 5; k++) {
        const x = -3.2 + k * 1.7 + rnd() * 0.4;
        const d = 0.3 + rnd() * 0.25;
        add([[x, TRAY_Y - 0.02, z], [x + 0.2, TRAY_Y - d, z + 0.12], [x + 0.45, TRAY_Y - d * 0.9, z + 0.1], [x + 0.65, TRAY_Y - 0.02, z]], k + 2, 0.02);
      }
    }
    // a waterfall of cables at the end of the rows down to the floor
    for (let k = 0; k < 4; k++) {
      const z = ROW_A + 0.4 + k * 0.5;
      add([[4.75, TRAY_Y, ROW_A + 0.1 + k * 0.05], [4.95, TRAY_Y - 0.3, z], [5.05, 1.2, z + 0.1], [5.0, 0.04, z + 0.3], [5.4, 0.03, z + 0.5]], k, 0.03);
    }
    // cables running across the floor from row B to Dev's console
    for (let k = 0; k < 4; k++) {
      const x0 = -3.2 + k * 0.6;
      const zz = -0.25 + k * 0.12;
      add([[x0, 0.5, ROW_B + RACK_D / 2], [x0, 0.04, ROW_B + RACK_D / 2 + 0.15], [x0 - 0.6, 0.03, zz + 0.25], [-4.6, 0.03, zz + 0.1 - rnd() * 0.2], [-5.1, 0.03, DESK_Z + 0.2], [-5.4, 0.5, DESK_Z]], k, 0.024, 40);
    }
    // a few floor cables crossing the cold aisle
    for (let k = 0; k < 3; k++) {
      const x = -2.6 + k * 2.6;
      add([[x, 0.03, ROW_A + RACK_D / 2], [x + 0.3, 0.03, -2.4], [x + 0.1, 0.03, -2.0], [x + 0.45, 0.03, ROW_B - RACK_D / 2]], k + 3, 0.022);
    }
    // patch cables looping out of the front network racks
    NET_X.forEach((x, i) => {
      for (let k = 0; k < 3; k++) {
        const uy = NET_UNITS[(i + k) % NET_UNITS.length];
        const x0 = x - 0.2 + k * 0.15;
        add([[x0, uy, NET_Z + 0.22], [x0 + 0.05, uy - 0.18, NET_Z + 0.34], [x0 + 0.2, uy - 0.25, NET_Z + 0.33], [x0 + 0.25, uy - 0.2, NET_Z + 0.22]], i + k, 0.012, 14);
      }
      add([[x, 0.2, NET_Z - 0.2], [x - 0.1, 0.03, NET_Z - 0.5], [x - 0.3, 0.03, 1.0], [x - 0.2, 0.03, ROW_B + RACK_D / 2 + 0.2], [x - 0.15, 0.4, ROW_B + RACK_D / 2]], i + 1, 0.022, 30);
    });
    return groups.map((g) => (g.length ? mergeGeometries(g) : null));
  }, [y]);
}

function Tray({ y, z, c }: { y: number; z: number; c: string }) {
  const x0 = RACKS_X[0] - 0.6;
  const x1 = RACKS_X[RACKS_X.length - 1] + 0.6;
  const w = x1 - x0;
  const cx = (x0 + x1) / 2;
  return (
    <group position={[cx, y + TRAY_Y, z]}>
      <B p={[0, 0, 0]} s={[w, 0.03, 0.5]} c={c} m={0.4} r={0.5} />
      {[-0.25, 0.25].map((dz) => <B key={dz} p={[0, 0.06, dz]} s={[w, 0.12, 0.02]} c={c} m={0.4} r={0.5} />)}
      {Array.from({ length: 5 }, (_, i) => <Cyl key={i} p={[-w / 2 + 0.3 + (i * (w - 0.6)) / 4, 0.24, 0]} s={[0.02, 0.45, 0.02]} c="#94a3b8" m={0.7} r={0.3} lo />)}
      {/* bundled cables lying in the tray */}
      {CABLE_COLORS.map((col, i) => <Cyl key={col} p={[0, 0.05, -0.15 + i * 0.1]} s={[0.07, w - 0.1, 0.07]} rot={[0, 0, Math.PI / 2]} c={col} r={0.5} lo />)}
    </group>
  );
}

function Crac({ y, z, busy }: { y: number; z: number; busy: boolean }) {
  const fan = useRef<THREE.Group>(null!);
  useFrame((_, dt) => {
    fan.current.rotation.x += dt * (busy ? 9 : 3);
  });
  return (
    <group position={[PLATE.x1 - 0.5, y, z]}>
      <RB p={[0, 1.15, 0]} s={[0.85, 2.3, 1.5]} c="#e2e8f0" r={0.5} m={0.2} rad={0.03} cast />
      {Array.from({ length: 10 }, (_, i) => <B key={i} p={[-0.43, 0.25 + i * 0.09, 0]} s={[0.01, 0.03, 1.3]} c="#94a3b8" />)}
      <group ref={fan} position={[-0.44, 1.75, 0]}>
        <Cyl p={[0, 0, 0]} s={[0.02, 0.02, 0.02]} c="#334155" />
        {[0, 1, 2, 3].map((i) => <B key={i} p={[0, 0, 0]} s={[0.01, 0.5, 0.08]} rot={[(i * Math.PI) / 4, 0, 0]} c="#475569" />)}
      </group>
      <mesh position={[-0.432, 1.75, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[0.62, 0.62, 1]} geometry={G.circle} material={mat('#1e293b', 0.6)} />
      <mesh position={[-0.435, 1.2, 0.45]} rotation={[0, -Math.PI / 2, 0]} scale={[0.26, 0.14, 1]} geometry={G.plane} material={glow('#38bdf8')} />
    </group>
  );
}

function NetRack({ x, y }: { x: number; y: number }) {
  const post = mat('#1f2937', 0.4, 0.7);
  return (
    <group position={[x, y, NET_Z]}>
      {[-0.29, 0.29].flatMap((dx) => [-0.2, 0.2].map((dz) => <mesh key={`${dx}${dz}`} position={[dx, 0.7, dz]} scale={[0.04, 1.4, 0.04]} geometry={G.box} material={post} castShadow />))}
      {[0.02, 1.4].map((h) => <B key={h} p={[0, h, 0]} s={[0.62, 0.04, 0.44]} c="#1f2937" m={0.6} r={0.4} />)}
      {NET_UNITS.map((uy) => (
        <group key={uy}>
          <B p={[0, uy, 0]} s={[0.56, 0.07, 0.4]} c={uy === NET_UNITS[2] ? '#334155' : '#111827'} m={0.5} r={0.4} />
          <B p={[0, uy + 0.01, 0.202]} s={[0.54, 0.035, 0.004]} c="#0b0f16" />
        </group>
      ))}
    </group>
  );
}

function ConsoleDesk({ y, active }: { y: number; active: boolean }) {
  const x = SEATS.dev.x;
  const c = '#22d3ee';
  return (
    <group position={[x, y, 0]}>
      <RB p={[0, 0.74, DESK_Z]} s={[2.4, 0.06, 0.85]} c="#1f2937" r={0.4} m={0.3} rad={0.02} cast />
      {[-1.15, 1.15].map((sx) => <B key={sx} p={[sx, 0.36, DESK_Z]} s={[0.05, 0.72, 0.8]} c="#111827" m={0.4} r={0.4} />)}
      <B p={[0, 0.45, DESK_Z + 0.4]} s={[2.3, 0.5, 0.02]} c="#111827" />
      <B p={[0, 0.2, DESK_Z + 0.415]} s={[2.2, 0.02, 0.005]} material={glow(c)} />
      {[-0.72, 0, 0.72].map((dx, i) => <Monitor key={dx} p={[dx, 0.77, DESK_Z + 0.18 + Math.abs(dx) * -0.12]} active={active || i === 1} color={c} rot={-dx * 0.35} w={0.62} />)}
      <B p={[0, 1.2, DESK_Z + 0.3]} s={[0.05, 0.9, 0.05]} c="#374151" />
      {[-0.36, 0.36].map((dx) => <Monitor key={dx} p={[dx, 1.18, DESK_Z + 0.3]} active color={dx < 0 ? '#22c55e' : '#38bdf8'} rot={-dx * 0.25} w={0.62} />)}
      <B p={[0, 0.78, DESK_Z - 0.22]} s={[0.5, 0.02, 0.15]} c="#334155" />
      <OfficeChair p={[0, 0, SEAT_Z]} c="#1f2937" frame="#475569" />
    </group>
  );
}

export function DataCenter({ y, busy, active, night }: FloorCtx) {
  const fast = busy('execution') || busy('research') || active('dev');
  const cables = useCables(y);
  return (
    <group>
      {RACKS_X.map((x) => <Rack key={`a${x}`} x={x} z={ROW_A} y={y} rearLit={false} />)}
      {RACKS_X.map((x) => <Rack key={`b${x}`} x={x} z={ROW_B} y={y} rearLit />)}
      {NET_X.map((x) => <NetRack key={`n${x}`} x={x} y={y} />)}
      <Leds y={y} fast={fast} />
      {/* cold-aisle strip lighting */}
      {[ROW_A + RACK_D / 2 + 0.06, ROW_B - RACK_D / 2 - 0.06].map((z) => (
        <mesh key={z} position={[0.4, y + 0.015, z]} rotation={[-Math.PI / 2, 0, 0]} scale={[8.6, 0.05, 1]} geometry={G.plane} material={glow('#38bdf8')} />
      ))}
      {FACES.map((f) => (
        <B key={`t${f.z}`} p={[0.4, y + RACK_H - 0.03, f.z]} s={[8.5, 0.025, 0.02]} material={glow('#38bdf8')} />
      ))}
      <mesh position={[0.4, y + 0.012, (ROW_A + ROW_B) / 2]} rotation={[-Math.PI / 2, 0, 0]} scale={[8.6, 1.25, 1]} geometry={G.plane} material={glow('#0ea5e9', night ? 0.14 : 0.08)} />
      <Tray y={y} z={ROW_A} c="#eab308" />
      <Tray y={y} z={ROW_B} c="#94a3b8" />
      {cables.map((g, i) => g && <mesh key={i} geometry={g} material={mat(CABLE_COLORS[i], 0.5)} />)}
      <Crac y={y} z={-3.1} busy={fast} />
      <Crac y={y} z={-1.3} busy={fast} />
      {/* fire suppression + UPS */}
      {[-8.45, -7.95].map((x) => (
        <group key={x} position={[x, y, PLATE.z0 + 0.3]}>
          <Cyl p={[0, 0.7, 0]} s={[0.36, 1.4, 0.36]} c="#dc2626" r={0.35} m={0.3} cast />
          <mesh position={[0, 1.45, 0]} scale={[0.36, 0.2, 0.36]} geometry={G.sphere} material={mat('#dc2626', 0.35, 0.3)} />
          <Cyl p={[0, 1.6, 0]} s={[0.08, 0.14, 0.08]} c="#9ca3af" m={0.7} r={0.3} lo />
        </group>
      ))}
      <TextPanel position={[-8.2, y + 2.25, PLATE.z0 + 0.03]} size={[1.6, 0.46]} lines={['⚠ FIRE SUPPRESSION · FM-200']} bg="#b91c1c" fg="#ffffff" />
      {[-6.6, -5.9].map((x, i) => (
        <group key={x} position={[x, y, PLATE.z0 + 0.35]}>
          <RB p={[0, 0.95, 0]} s={[0.6, 1.9, 0.6]} c="#1f2937" m={0.4} r={0.45} rad={0.02} cast />
          <mesh position={[0, 1.5, 0.302]} scale={[0.3, 0.14, 1]} geometry={G.plane} material={glow(i ? '#22c55e' : '#38bdf8')} />
          {[0.4, 0.7, 1.0].map((h) => <B key={h} p={[0, h, 0.302]} s={[0.5, 0.01, 0.005]} c="#475569" />)}
        </group>
      ))}
      <TextPanel position={[PLATE.x0 + 0.04, y + 1.85, -0.2]} rotation={[0, Math.PI / 2, 0]} size={[2.6, 1.1]} title="DATA CENTER" accent="#22d3ee" lines={[fast ? '▲ Load: HIGH' : '● Load: normal', `${RACKS_X.length * 2} racks · cooling ${fast ? '92%' : '64%'}`]} bg="#020617" fg="#e0f2fe" frame="#111827" />
      <ConsoleDesk y={y} active={active('dev')} />
      <SnakePlant p={[-8.4, y, 0.6]} s={1.1} pot="#1f2937" />
      <SnakePlant p={[6.2, y, -3.6]} pot="#1f2937" />
    </group>
  );
}
