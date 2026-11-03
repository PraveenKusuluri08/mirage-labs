import { memo, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import type { Agent, Assignment, Connector, LogEntry, Mission, Team, TeamId } from '../types';
import { Person, type PersonState } from '../tower/Person';
import { HALL, MAYA_SPOT, PLAZA, VW, W, plazaAt, type P, type Room, type Sim } from './Base';

/**
 * The campus in WebGL: team cabins, Mission Control in the middle, orchards and a ring building.
 * It reuses the 2D map's layout and walking simulation: a map point (x, y) sits at world (x, 0, 2y).
 * Two cameras: the overview (orthographic, pitched 30°, so it lines up with the map) and walk mode,
 * a third-person camera behind your own character so you can stroll up to anyone and watch their screen.
 */

type VB = { x: number; y: number; w: number; h: number };
export interface RoomInfo { running: number; count: number; level: number; title: string; sub: string; color: string }
export interface PlayerState { x: number; z: number; heading: number; camYaw: number; target: [number, number] | null; moving: boolean }
export type Squad = Assignment & { name: string; color: string };

interface Props {
  rooms: Record<string, Room>;
  teams: Record<TeamId, Team>;
  agents: Agent[];
  sims: MutableRefObject<Record<string, Sim>>;
  logs: Record<string, LogEntry[]>;
  towers: { conn: Connector; p: P; active: boolean }[];
  roomInfo: Record<string, RoomInfo>;
  activeStations: Set<string>;
  vb: VB;
  night: boolean;
  selectedId: string | null;
  captions: Record<string, string | null>;
  alerts: Set<string>;
  squadOf: Record<string, { name: string; color: string }>;
  hall: { busy: boolean; title: string; sub: string; level: number };
  mission: Mission | null;
  squads: Squad[];
  introKey: number;
  /** Stop redrawing while a panel covers the scene, so the panel animates smoothly. */
  paused?: boolean;
  walk: boolean;
  player: MutableRefObject<PlayerState>;
  onNear: (id: string | null) => void;
  onAgent: (id: string) => void;
  onTower: () => void;
  onBackground: () => void;
}

const wp = (p: P, y = 0): [number, number, number] => [p.x, y, p.y * 2];
const SIDE = W * Math.SQRT2; // side of a room's square floor
const WALL_H = 62;
const PITCH = Math.PI / 6;
const PERSON = 25;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/* ---------------------------------------------------------------- walls, used for drawing and for walking into */

interface Seg { a: [number, number]; b: [number, number]; back: boolean }

/** A cabin's four walls as segments in world space, with a doorway cut where the paths meet it. */
function cabinWalls(room: Room): Seg[] {
  const [cx, , cz] = wp(room.c);
  const R = W;
  const L: [number, number] = [cx - R, cz];
  const T: [number, number] = [cx, cz - R];
  const Rt: [number, number] = [cx + R, cz];
  const B: [number, number] = [cx, cz + R];
  const edges: Seg[] = [{ a: L, b: T, back: true }, { a: T, b: Rt, back: true }, { a: Rt, b: B, back: false }, { a: B, b: L, back: false }];
  const [dx, , dz] = wp(room.door);
  let best = 0;
  let bestD = Infinity;
  let bestS = 0.5;
  edges.forEach((e, i) => {
    const ex = e.b[0] - e.a[0];
    const ez = e.b[1] - e.a[1];
    const len2 = ex * ex + ez * ez;
    const s = Math.min(1, Math.max(0, ((dx - e.a[0]) * ex + (dz - e.a[1]) * ez) / len2));
    const d = Math.hypot(e.a[0] + ex * s - dx, e.a[1] + ez * s - dz);
    if (d < bestD) { bestD = d; best = i; bestS = s; }
  });
  const out: Seg[] = [];
  edges.forEach((e, i) => {
    if (i !== best) return out.push(e);
    const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    const g = 30 / len;
    const s0 = Math.max(0.08, bestS - g);
    const s1 = Math.min(0.92, bestS + g);
    const at = (s: number): [number, number] => [e.a[0] + (e.b[0] - e.a[0]) * s, e.a[1] + (e.b[1] - e.a[1]) * s];
    out.push({ a: e.a, b: at(s0), back: e.back }, { a: at(s1), b: e.b, back: e.back });
  });
  return out;
}

/* ---------------------------------------------------------------- live screens (canvas textures) */

function useCanvasTexture(w: number, h: number) {
  return useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { canvas, ctx: canvas.getContext('2d')!, tex };
  }, [w, h]);
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines) break;
    } else cur = next;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) lines[maxLines - 1] = clip(lines[maxLines - 1], Math.max(4, lines[maxLines - 1].length - 1));
  return lines;
}

const FONT = '-apple-system, "SF Pro Text", "Inter", "Helvetica Neue", Arial, sans-serif';

/** What someone's monitor shows: their live step on top and their recent steps below. */
function drawDeskScreen(ctx: CanvasRenderingContext2D, agent: Agent, log: LogEntry[], color: string) {
  const { width: w, height: h } = ctx.canvas;
  const busy = agent.status === 'working' || agent.status === 'thinking';
  ctx.fillStyle = busy ? '#ffffff' : '#e9e9ee';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f2f2f7';
  ctx.fillRect(0, 0, w, 40);
  ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(22 + i * 20, 20, 6, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = '#6e6e73';
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText(`${agent.name} — ${agent.role}`, 90, 27);
  ctx.fillStyle = color;
  ctx.fillRect(0, 40, w, 4);
  ctx.font = `600 15px ${FONT}`;
  ctx.fillStyle = busy ? color : '#8e8e93';
  ctx.fillText(busy ? (agent.status === 'thinking' ? 'THINKING' : 'WORKING') : agent.status === 'queued' ? 'WAITING' : 'IDLE', 22, 72);
  ctx.fillStyle = '#1d1d1f';
  ctx.font = `600 26px ${FONT}`;
  const head = busy ? agent.activity || 'Getting started…' : 'Free for work';
  wrap(ctx, head, w - 44, 2).forEach((l, i) => ctx.fillText(l, 22, 106 + i * 32));
  const steps = log.filter((e) => e.kind === 'tool_use' || e.kind === 'task_start' || e.kind === 'task_done').slice(-6).reverse();
  ctx.font = `400 18px ${FONT}`;
  let y = 182;
  for (const e of steps) {
    if (y > h - 14) break;
    const mark = e.kind === 'task_done' ? '✓' : e.kind === 'task_start' ? '▶' : '•';
    ctx.fillStyle = e.kind === 'task_done' ? '#248a3d' : '#3a3a3c';
    ctx.fillText(`${mark}  ${clip((e.text ?? '').replace(/\s+/g, ' '), 46)}`, 22, y);
    y += 28;
  }
  if (!steps.length) {
    ctx.fillStyle = '#8e8e93';
    ctx.fillText('No steps yet today.', 22, y);
  }
}

function AgentScreen({ agent, log, color, size }: { agent: Agent; log: LogEntry[]; color: string; size: [number, number] }) {
  const { ctx, tex } = useCanvasTexture(512, 320);
  const key = `${agent.status}|${agent.activity}|${log.length ? log[log.length - 1].id : ''}`;
  useEffect(() => {
    drawDeskScreen(ctx, agent, log, color);
    tex.needsUpdate = true;
  }, [key, color]);
  return (
    <mesh userData={{ keep: true }}>
      <planeGeometry args={size} />
      <meshBasicMaterial map={tex} toneMapped={false} />
    </mesh>
  );
}

/** The big wall in Mission Control: the current job, every squad and who is on it. */
function MissionWall({ mission, squads, agents }: { mission: Mission | null; squads: Squad[]; agents: Agent[] }) {
  const { ctx, tex } = useCanvasTexture(1280, 640);
  const key = JSON.stringify([mission?.id, mission?.status, mission?.questions?.filter((q) => !q.answer).length, squads.map((s) => [s.name, s.status]), agents.filter((a) => a.status !== 'idle').map((a) => a.id)]);
  useEffect(() => {
    const { width: w, height: h } = ctx.canvas;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0f172a');
    g.addColorStop(1, '#111827');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#93c5fd';
    ctx.font = `700 26px ${FONT}`;
    ctx.fillText('MISSION CONTROL', 48, 64);
    const live = mission && !['done', 'failed', 'cancelled'].includes(mission.status);
    ctx.textAlign = 'right';
    ctx.fillStyle = live ? '#30d158' : '#8e8e93';
    ctx.fillText(live ? (mission!.status === 'needs_input' ? '● NEEDS YOUR ANSWER' : '● LIVE') : mission ? `LAST JOB · ${mission.status.toUpperCase()}` : 'IDLE', w - 48, 64);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5f5f7';
    ctx.font = `600 44px ${FONT}`;
    const title = mission ? mission.prompt : 'No job running. Ask Maya, or run one of your playbooks.';
    wrap(ctx, title, w - 96, 2).forEach((l, i) => ctx.fillText(l, 48, 130 + i * 54));
    let y = 270;
    if (!squads.length) {
      ctx.fillStyle = '#8e8e93';
      ctx.font = `400 30px ${FONT}`;
      ctx.fillText(mission?.status === 'planning' ? 'Maya is planning who does what…' : 'Squads appear here when a job is staffed.', 48, y);
    }
    for (const s of squads.slice(0, 6)) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(62, y - 10, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5f5f7';
      ctx.font = `600 32px ${FONT}`;
      ctx.fillText(s.name, 88, y);
      const people = (s.members ?? []).map((m) => agents.find((a) => a.id === m.assignee)?.name ?? m.assignee).join(', ');
      ctx.fillStyle = '#a1a1a6';
      ctx.font = `400 26px ${FONT}`;
      ctx.fillText(clip(people, 40), 520, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = s.status === 'running' ? '#30d158' : s.status === 'done' ? '#64d2ff' : s.status === 'failed' ? '#ff453a' : '#8e8e93';
      ctx.font = `600 26px ${FONT}`;
      ctx.fillText(s.status === 'running' ? 'WORKING' : s.status.toUpperCase(), w - 48, y);
      ctx.textAlign = 'left';
      y += 58;
    }
    tex.needsUpdate = true;
  }, [key]);
  return (
    <mesh userData={{ keep: true }}>
      <planeGeometry args={[200, 100]} />
      <meshBasicMaterial map={tex} toneMapped={false} />
    </mesh>
  );
}

/* ---------------------------------------------------------------- camera */

function CameraRig({ vb, introKey }: { vb: VB; introKey: number }) {
  const { camera, size } = useThree();
  const cur = useRef({ cx: vb.x + vb.w / 2, cy: vb.y + vb.h / 2, w: vb.w, h: vb.h });
  const start = useRef(performance.now());
  useEffect(() => {
    start.current = performance.now();
  }, [introKey]);
  useFrame((_, dt) => {
    const cam = camera as THREE.OrthographicCamera;
    const c = cur.current;
    // Glide toward the requested view instead of jumping: the smooth, weighty camera feel.
    const k = 1 - Math.pow(0.0008, dt);
    c.cx += (vb.x + vb.w / 2 - c.cx) * k;
    c.cy += (vb.y + vb.h / 2 - c.cy) * k;
    c.w += (vb.w - c.w) * k;
    c.h += (vb.h - c.h) * k;
    const t = clamp01((performance.now() - start.current) / 3600);
    const e = easeInOut(t);
    const pitch = PITCH + (1 - e) * 0.85;
    const yaw = (1 - e) * -0.75;
    const zoomOut = 1 + (1 - e) * 0.9;
    const target = new THREE.Vector3(c.cx, 0, c.cy * 2 + (1 - e) * 120);
    const d = 4000;
    cam.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, target.z + Math.cos(yaw) * Math.cos(pitch) * d);
    cam.lookAt(target);
    const scale = Math.max(c.w / size.width, c.h / size.height) * zoomOut;
    cam.left = (-size.width * scale) / 2;
    cam.right = (size.width * scale) / 2;
    cam.top = (size.height * scale) / 2;
    cam.bottom = (-size.height * scale) / 2;
    cam.near = 10;
    cam.far = 9000;
    cam.updateProjectionMatrix();
  });
  return null;
}

/* ---------------------------------------------------------------- build-in */

/** Scales a group up from the ground, shows its edges as a glowing wireframe, then fades the solid in. */
function useBuildIn(group: MutableRefObject<THREE.Group | null>, delay: number, introKey: number, edgeRest: number) {
  const mats = useRef<{ solid: THREE.Material[]; lines: THREE.LineBasicMaterial[] } | null>(null);
  const start = useRef(performance.now());
  const done = useRef(false);
  useEffect(() => {
    start.current = performance.now();
    done.current = false;
    mats.current = null;
  }, [introKey]);
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    if (!mats.current) {
      const solid: THREE.Material[] = [];
      const lines: THREE.LineBasicMaterial[] = [];
      g.traverse((o) => {
        if ((o as THREE.LineSegments).isLineSegments) lines.push((o as THREE.LineSegments).material as THREE.LineBasicMaterial);
        else if ((o as THREE.Mesh).isMesh && !o.userData.keep) {
          const m = (o as THREE.Mesh).material as THREE.Material;
          if (!solid.includes(m)) solid.push(m);
        }
      });
      mats.current = { solid, lines };
    }
    const t = (performance.now() - start.current) / 1000 - delay;
    const p = clamp01(t / 1.7);
    const grow = easeOut(clamp01(p / 0.45));
    const fill = clamp01((p - 0.45) / 0.55);
    if (done.current && p >= 1) {
      for (const l of mats.current.lines) l.opacity = edgeRest;
      return;
    }
    g.scale.set(1, Math.max(0.001, grow), 1);
    g.visible = t > 0;
    for (const m of mats.current.solid) {
      m.transparent = fill < 1;
      m.opacity = fill;
      m.depthWrite = fill > 0.5;
    }
    for (const l of mats.current.lines) l.opacity = p < 1 ? 1 - fill * (1 - edgeRest) : edgeRest;
    if (p >= 1) done.current = true;
  });
}

/** A box with an edge overlay: bright during the wireframe build-in, a fine line after. */
function Block({ size, color, position, rotation, emissive, emissiveIntensity = 0, rough = 0.6, metal = 0, opacity = 1, keep, edge = '#7cc4ff' }: {
  size: [number, number, number];
  color: THREE.ColorRepresentation;
  position?: [number, number, number];
  rotation?: [number, number, number];
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  rough?: number;
  metal?: number;
  opacity?: number;
  keep?: boolean;
  edge?: string;
}) {
  const geo = useMemo(() => new THREE.BoxGeometry(...size), [size[0], size[1], size[2]]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo), [geo]);
  const glass = opacity < 1;
  return (
    <group position={position} rotation={rotation}>
      <mesh geometry={geo} castShadow={!glass} receiveShadow userData={{ keep: keep || glass }}>
        <meshStandardMaterial color={color} roughness={rough} metalness={metal} emissive={emissive ?? '#000000'} emissiveIntensity={emissiveIntensity} transparent={glass} opacity={opacity} depthWrite={!glass} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={edge} transparent opacity={0} />
      </lineSegments>
    </group>
  );
}

const GLASS = '#cfe6f3';
const ALU = '#d9dde3';
const WHITE = '#f6f6f3';
const OAK = '#d8b98c';

/* ---------------------------------------------------------------- cabins */

function Wall({ seg, c, night }: { seg: Seg; c: [number, number]; night: boolean }) {
  const ax = seg.a[0] - c[0];
  const az = seg.a[1] - c[1];
  const bx = seg.b[0] - c[0];
  const bz = seg.b[1] - c[1];
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 4) return null;
  const pos = (y: number): [number, number, number] => [(ax + bx) / 2, y, (az + bz) / 2];
  const rot: [number, number, number] = [0, Math.atan2(-(bz - az), bx - ax), 0];
  const lit = night ? '#ffe2a8' : GLASS;
  return seg.back ? (
    <group>
      <Block size={[len, 22, 4]} position={pos(11)} rotation={rot} color={WHITE} rough={0.85} />
      <Block size={[len, 28, 2]} position={pos(36)} rotation={rot} color={lit} opacity={night ? 0.75 : 0.45} rough={0.05} metal={0.2} emissive={night ? '#ffcf7a' : undefined} emissiveIntensity={night ? 0.5 : 0} />
      <Block size={[len, 12, 4]} position={pos(WALL_H - 6)} rotation={rot} color={WHITE} rough={0.85} />
      <Block size={[4, WALL_H, 5]} position={[ax, WALL_H / 2, az]} color={WHITE} />
      <Block size={[4, WALL_H, 5]} position={[bx, WALL_H / 2, bz]} color={WHITE} />
    </group>
  ) : (
    <group>
      <Block size={[len, 8, 3]} position={pos(4)} rotation={rot} color={WHITE} rough={0.85} />
      <Block size={[len, WALL_H - 16, 1.2]} position={pos(8 + (WALL_H - 16) / 2)} rotation={rot} color={GLASS} opacity={0.2} rough={0.03} metal={0.3} />
      <Block size={[len, 8, 3]} position={pos(WALL_H - 4)} rotation={rot} color={WHITE} rough={0.85} />
      <Block size={[3, WALL_H, 4]} position={[ax, WALL_H / 2, az]} color={ALU} metal={0.6} rough={0.3} />
      <Block size={[3, WALL_H, 4]} position={[bx, WALL_H / 2, bz]} color={ALU} metal={0.6} rough={0.3} />
    </group>
  );
}

function Desk({ x, z, agent, log, color }: { x: number; z: number; agent?: Agent; log: LogEntry[]; color: string }) {
  return (
    <group position={[x, 0, z]}>
      {/* desk in front of the seat; the person faces it, so you look over their shoulder at the screen */}
      <Block size={[44, 2, 20]} position={[0, 17, -14]} color="#fbfbfa" rough={0.3} />
      <Block size={[2, 16, 16]} position={[-20, 8, -14]} color={ALU} metal={0.7} rough={0.3} />
      <Block size={[2, 16, 16]} position={[20, 8, -14]} color={ALU} metal={0.7} rough={0.3} />
      <Block size={[2, 9, 2]} position={[0, 22, -21]} color={ALU} metal={0.7} rough={0.3} />
      <Block size={[38, 24, 1.6]} position={[0, 38, -22]} color="#d1d5db" metal={0.5} rough={0.3} />
      <group position={[0, 38, -21.1]}>
        {agent ? <AgentScreen agent={agent} log={log} color={color} size={[35.5, 21.5]} /> : null}
      </group>
      {/* chair */}
      <Block size={[16, 3, 15]} position={[0, 10, 3]} color="#2c2c2e" rough={0.6} />
      <Block size={[16, 16, 2.5]} position={[0, 19, 11]} color="#2c2c2e" rough={0.6} />
      <Block size={[2, 9, 2]} position={[0, 4.5, 3]} color={ALU} metal={0.7} rough={0.3} />
    </group>
  );
}

const Cabin = memo(function Cabin({ room, info, active, delay, introKey, night, agents, logs, walk, player }: {
  room: Room;
  info: RoomInfo;
  active: string[];
  delay: number;
  introKey: number;
  night: boolean;
  agents: Agent[];
  logs: Record<string, LogEntry[]>;
  walk: boolean;
  player: MutableRefObject<PlayerState>;
}) {
  const group = useRef<THREE.Group>(null);
  useBuildIn(group, delay, introKey, night ? 0.3 : 0.05);
  const col = info.color;
  const c = wp(room.c);
  const walls = useMemo(() => cabinWalls(room), [room]);
  const scan = useRef<THREE.Mesh>(null);
  const globe = useRef<THREE.Mesh>(null);
  const roof = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (scan.current) {
      scan.current.visible = info.running > 0;
      scan.current.position.y = 2 + ((t * 22) % (WALL_H + 4));
      (scan.current.material as THREE.MeshBasicMaterial).opacity = 0.4 * (1 - scan.current.position.y / (WALL_H + 6));
    }
    if (globe.current) globe.current.rotation.y += active.includes('globe') ? 0.06 : 0.003;
    if (roof.current) {
      // The roof is there from outside and fades as you walk up, so you can always see in.
      const d = Math.hypot(player.current.x - c[0], player.current.z - c[2]);
      const target = walk ? clamp01((d - 170) / 260) * 0.96 : 0;
      const m = roof.current.material as THREE.MeshStandardMaterial;
      m.opacity += (target - m.opacity) * 0.12;
      roof.current.visible = m.opacity > 0.02;
    }
  });
  const byId = Object.fromEntries(agents.map((a) => [a.id, a]));
  return (
    <group position={c}>
      <group ref={group}>
        <Block size={[SIDE + 14, 8, SIDE + 14]} position={[0, -4, 0]} rotation={[0, Math.PI / 4, 0]} color={WHITE} rough={0.9} />
        <Block size={[SIDE, 1.5, SIDE]} position={[0, 0.8, 0]} rotation={[0, Math.PI / 4, 0]} color={night ? '#d9cbb3' : '#ece2d0'} rough={0.7} />
        <Block size={[SIDE * 0.5, 0.6, SIDE * 0.42]} position={[0, 1.8, 30]} rotation={[0, Math.PI / 4, 0]} color={col} opacity={0.22} />
        {walls.map((s, i) => <Wall key={i} seg={s} c={[c[0], c[2]]} night={night} />)}
        {/* a coloured band under the roofline in the team colour */}
        <Block size={[SIDE + 2, 3, 1]} position={[-W / 2 + 2.6, WALL_H + 0.5, -W / 2 + 2.6]} rotation={[0, Math.PI / 4, 0]} color={col} emissive={col} emissiveIntensity={0.4} />
        <Block size={[SIDE + 2, 3, 1]} position={[W / 2 - 2.6, WALL_H + 0.5, -W / 2 + 2.6]} rotation={[0, -Math.PI / 4, 0]} color={col} emissive={col} emissiveIntensity={0.4} />
        {/* stations */}
        <group position={[-62, 0, -58]} rotation={[0, Math.PI / 4, 0]}>
          <Block size={[36, 44, 10]} position={[0, 22, 0]} color={OAK} rough={0.7} emissive="#ffd27a" emissiveIntensity={active.includes('shelf') ? 0.35 : 0} />
          {[10, 23, 36].map((y, i) => <Block key={y} size={[30, 7, 2]} position={[0, y, 5.2]} color={['#e5e7eb', '#cbd5e1', col][i]} />)}
        </group>
        <group position={[62, 0, -58]} rotation={[0, -Math.PI / 4, 0]}>
          <Block size={[44, 26, 1.2]} position={[0, 36, 1]} color="#ffffff" rough={0.1} emissive={col} emissiveIntensity={active.includes('board') ? 0.35 : 0} />
          <Block size={[24, 1.4, 0.5]} position={[-7, 41, 1.9]} color={col} />
          <Block size={[16, 1.4, 0.5]} position={[-11, 35, 1.9]} color="#94a3b8" />
          <Block size={[20, 1.4, 0.5]} position={[4, 30, 1.9]} color="#94a3b8" />
        </group>
        <group position={[0, 0, -88]}>
          <Block size={[2, 14, 2]} position={[0, 7, 0]} color={ALU} metal={0.7} rough={0.3} />
          <mesh ref={globe} position={[0, 23, 0]} castShadow>
            <sphereGeometry args={[9, 24, 18]} />
            <meshStandardMaterial color="#ffffff" emissive="#60a5fa" emissiveIntensity={active.includes('globe') ? 0.7 : 0.05} roughness={0.25} />
          </mesh>
        </group>
        {Object.entries(room.desks).map(([id, d]) => {
          const [x, , z] = wp(d);
          return <Desk key={id} x={x - c[0]} z={z - c[2]} agent={byId[id]} log={logs[id] ?? []} color={col} />;
        })}
        <group position={[W - 30, 0, 0]}>
          <Block size={[10, 10, 10]} position={[0, 5, 0]} color="#ffffff" rough={0.4} />
          <mesh position={[0, 18, 0]} castShadow><icosahedronGeometry args={[9, 1]} /><meshStandardMaterial color="#5f9e4a" flatShading roughness={0.9} /></mesh>
        </group>
      </group>
      <mesh ref={roof} position={[0, WALL_H + 3, 0]} rotation={[0, Math.PI / 4, 0]} castShadow userData={{ keep: true }} visible={false}>
        <boxGeometry args={[SIDE + 22, 5, SIDE + 22]} />
        <meshStandardMaterial color="#fbfbf9" roughness={0.4} transparent opacity={0} />
      </mesh>
      <mesh ref={scan} rotation={[-Math.PI / 2, 0, Math.PI / 4]} userData={{ keep: true }}>
        <ringGeometry args={[SIDE * 0.69, SIDE * 0.71, 4]} />
        <meshBasicMaterial color={col} transparent opacity={0.4} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      <Html position={[0, WALL_H + 30, -W * 0.95]} center zIndexRange={[20, 0]} className="v3-html">
        <div className={`v3-banner ${info.running ? 'hot' : ''}`} style={{ ['--c' as string]: col }}>
          <i />
          <b>{info.title}</b>
          <span>{info.running ? `${info.running} working` : `${info.count} people`}</span>
        </div>
      </Html>
    </group>
  );
});

/* ---------------------------------------------------------------- Mission Control */

function MissionControl({ busy, title, sub, introKey, night, mission, squads, agents, maya, logs }: {
  busy: boolean; title: string; sub: string; introKey: number; night: boolean; mission: Mission | null; squads: Squad[]; agents: Agent[]; maya?: Agent; logs: Record<string, LogEntry[]>;
}) {
  const group = useRef<THREE.Group>(null);
  useBuildIn(group, 0.2, introKey, night ? 0.3 : 0.05);
  const halo = useRef<THREE.Group>(null);
  const rings = useRef<THREE.Mesh[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const k = busy ? 2.5 : 0.8;
    if (halo.current) halo.current.position.y = 140 + Math.sin(t * 1.4) * 4;
    rings.current.forEach((r, i) => {
      if (!r) return;
      r.rotation.x = Math.PI / 2 + Math.sin(t * 0.6 * k + i * 2) * 0.35;
      r.rotation.y = t * 0.4 * k * (i % 2 ? -1 : 1);
    });
  });
  const hz = HALL.y * 2;
  const mz = MAYA_SPOT.y * 2 - hz;
  return (
    <group position={[HALL.x, 0, hz]}>
      <group ref={group}>
        <mesh position={[0, 0.6, 0]} receiveShadow><cylinderGeometry args={[160, 160, 1.2, 72]} /><meshStandardMaterial color="#ecebe6" roughness={0.9} /></mesh>
        <mesh position={[0, 1.6, 0]} receiveShadow><cylinderGeometry args={[82, 82, 2, 64]} /><meshStandardMaterial color="#d8cdb8" roughness={0.6} /></mesh>
        <mesh position={[0, 30, 0]} userData={{ keep: true }}>
          <cylinderGeometry args={[82, 82, 58, 64, 1, true]} />
          <meshStandardMaterial color={GLASS} transparent opacity={0.3} roughness={0.05} metalness={0.3} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        <mesh position={[0, 62, 0]} castShadow><cylinderGeometry args={[104, 104, 6, 72]} /><meshStandardMaterial color="#fafaf8" roughness={0.35} metalness={0.15} /></mesh>
        <mesh position={[0, 58.6, 0]}><torusGeometry args={[104, 1, 6, 96]} /><meshStandardMaterial color={ALU} metalness={0.8} roughness={0.25} /></mesh>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh key={i} position={[Math.cos((i / 6) * Math.PI * 2) * 80, 30, Math.sin((i / 6) * Math.PI * 2) * 80]}><cylinderGeometry args={[1.6, 1.6, 58, 8]} /><meshStandardMaterial color={ALU} metalness={0.7} roughness={0.3} /></mesh>
        ))}
        {/* the mission wall faces the plaza; Maya's desk sits in front of it */}
        <group position={[0, 0, 108]}>
          <Block size={[214, 112, 6]} position={[0, 64, 0]} color="#e5e7eb" metal={0.4} rough={0.3} />
          <group position={[0, 64, 3.2]}><MissionWall mission={mission} squads={squads} agents={agents} /></group>
          <Block size={[8, 8, 30]} position={[-80, 4, 0]} color={ALU} metal={0.6} rough={0.3} />
          <Block size={[8, 8, 30]} position={[80, 4, 0]} color={ALU} metal={0.6} rough={0.3} />
        </group>
        <group position={[0, 0, mz]}>
          <Desk x={0} z={0} agent={maya} log={maya ? logs[maya.id] ?? [] : []} color="#818cf8" />
        </group>
      </group>
      <group ref={halo} position={[0, 140, 0]}>
        <mesh userData={{ keep: true }}>
          <sphereGeometry args={[12, 32, 24]} />
          <meshStandardMaterial color="#ffffff" emissive={busy ? '#a5b4fc' : '#e0e7ff'} emissiveIntensity={busy ? 1.6 : 0.9} roughness={0.15} toneMapped={false} />
        </mesh>
        {['#60a5fa', '#c084fc', '#f472b6'].map((col, i) => (
          <mesh key={col} ref={(el) => { if (el) rings.current[i] = el; }} userData={{ keep: true }}>
            <torusGeometry args={[26 + i * 6, 0.8, 8, 96]} />
            <meshBasicMaterial color={col} toneMapped={false} transparent opacity={0.85} />
          </mesh>
        ))}
        <pointLight color="#c7d2fe" intensity={busy ? 2.2 : 1} distance={380} decay={1.3} />
      </group>
      <Html position={[0, 190, 0]} center zIndexRange={[20, 0]} className="v3-html">
        <div className={`v3-banner hall ${busy ? 'hot' : ''}`} style={{ ['--c' as string]: '#818cf8' }}>
          <i />
          <b>{title}</b>
          <span>{sub}</span>
        </div>
      </Html>
    </group>
  );
}

/* ---------------------------------------------------------------- people */

function Villager({ agent, sims, selected, caption, alert, squad, walk, player, onClick }: {
  agent: Agent;
  sims: MutableRefObject<Record<string, Sim>>;
  selected: boolean;
  caption: string | null;
  alert: boolean;
  squad?: { name: string; color: string };
  walk: boolean;
  player: MutableRefObject<PlayerState>;
  onClick: () => void;
}) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const label = useRef<HTMLDivElement>(null);
  const last = useRef<{ x: number; y: number; yaw: number } | null>(null);
  const state = useRef<PersonState>({ pose: 'standing', typing: false, thinking: false, carry: false });
  useFrame(({ clock }, dt) => {
    const s = sims.current[agent.id];
    if (!s || !root.current || !body.current) return;
    const seated = s.pose === 'seated';
    root.current.position.set(s.x, seated ? 6 : 0, s.y * 2);
    const prev = last.current ?? { x: s.x, y: s.y, yaw: 0 };
    const dx = s.x - prev.x;
    const dz = (s.y - prev.y) * 2;
    let yaw = prev.yaw;
    if (seated) yaw = Math.PI;
    else if (Math.hypot(dx, dz) > 0.05) yaw = Math.atan2(dx, dz);
    let diff = yaw - body.current.rotation.y;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    body.current.rotation.y += diff * Math.min(1, dt * 10);
    last.current = { x: s.x, y: s.y, yaw };
    state.current.pose = s.pose === 'walking' ? 'walking' : seated ? 'seated' : 'standing';
    state.current.typing = seated && agent.status === 'working';
    state.current.thinking = agent.status === 'thinking';
    state.current.carry = s.carry;
    if (ring.current) ring.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * 0.06);
    if (label.current) {
      // In walk mode, only nearby people show their tags, like in a game.
      const d = walk ? Math.hypot(player.current.x - s.x, player.current.z - s.y * 2) : 0;
      label.current.style.display = !walk || d < 520 || selected ? '' : 'none';
      label.current.classList.toggle('far', walk && d > 300);
    }
  });
  return (
    <group ref={root} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {selected && (
        <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.8, 0]}>
          <ringGeometry args={[14, 17, 48]} />
          <meshBasicMaterial color="#60a5fa" toneMapped={false} transparent opacity={0.9} />
        </mesh>
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.5, 0]}>
        <circleGeometry args={[11, 24]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <group ref={body} scale={PERSON}>
        <Person look={agent.look} state={state} />
      </group>
      <Html position={[0, 68, 0]} center zIndexRange={[30, 10]} className="v3-html">
        <div ref={label} className="v3-agent" onClick={(e) => { e.stopPropagation(); onClick(); }}>
          {caption && <div className={`v3-cap ${alert ? 'alert' : ''} ${agent.status}`}>{caption}</div>}
          <div className={`v3-name ${agent.status} ${selected ? 'sel' : ''}`}>
            <i />{agent.name}
            {squad && <span className="v3-squad" style={{ ['--c' as string]: squad.color }}>{squad.name}</span>}
          </div>
        </div>
      </Html>
    </group>
  );
}

/* ---------------------------------------------------------------- you (walk mode) */

const CEO_LOOK: Agent['look'] = { skin: '#d9a066', hair: '#1a1a1a', hairStyle: 'short', shirt: '#0a84ff', pants: '#1e3a8a', accessory: 'glasses' };
const RING_LIMIT = { rx: 740, rz: 965 };

function useKeys(enabled: boolean) {
  const keys = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled) return;
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift'].includes(k)) {
        keys.current.add(k);
        if (k.startsWith('Arrow')) e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      keys.current.clear();
    };
  }, [enabled]);
  return keys;
}

/** Pushes a point out of walls, Mission Control and the ring building. */
function resolve(x: number, z: number, walls: Seg[]): [number, number] {
  let nx = x;
  let nz = z;
  for (const s of walls) {
    const ex = s.b[0] - s.a[0];
    const ez = s.b[1] - s.a[1];
    const l2 = ex * ex + ez * ez || 1;
    const t = Math.min(1, Math.max(0, ((nx - s.a[0]) * ex + (nz - s.a[1]) * ez) / l2));
    const cx = s.a[0] + ex * t;
    const cz = s.a[1] + ez * t;
    const d = Math.hypot(nx - cx, nz - cz);
    if (d < 12 && d > 0.0001) {
      nx = cx + ((nx - cx) / d) * 12;
      nz = cz + ((nz - cz) / d) * 12;
    }
  }
  const hx = nx - HALL.x;
  const hz = nz - HALL.y * 2;
  const hd = Math.hypot(hx, hz);
  if (hd < 94) {
    nx = HALL.x + (hx / (hd || 1)) * 94;
    nz = HALL.y * 2 + (hz / (hd || 1)) * 94;
  }
  const ex = (nx - HALL.x) / RING_LIMIT.rx;
  const ez = (nz - HALL.y * 2) / RING_LIMIT.rz;
  const e = Math.hypot(ex, ez);
  if (e > 1) {
    nx = HALL.x + (ex / e) * RING_LIMIT.rx;
    nz = HALL.y * 2 + (ez / e) * RING_LIMIT.rz;
  }
  return [nx, nz];
}

/** The cabin a world point is inside, if any. */
function cabinAt(x: number, z: number, rooms: Room[]) {
  return rooms.find((r) => Math.abs(x - r.c.x) / W + Math.abs(z - r.c.y * 2) / W < 0.98) ?? null;
}

/** A walking route like the agents use: out the door, around the plaza ring, in through the target's door. */
function planRoute(x: number, z: number, target: [number, number], rooms: Room[]): [number, number][] {
  const here = cabinAt(x, z, rooms);
  const there = cabinAt(target[0], target[1], rooms);
  if (here && here === there) return [target];
  if (!here && !there && Math.hypot(target[0] - x, target[1] - z) < 220) return [target];
  const door = (r: Room, out: number): [number, number] => {
    const [dx, , dz] = wp(r.door);
    const [cx, , cz] = wp(r.c);
    const l = Math.hypot(dx - cx, dz - cz) || 1;
    return [dx + ((dx - cx) / l) * out, dz + ((dz - cz) / l) * out];
  };
  const ang = (vx: number, vy: number) => Math.atan2((vy - HALL.y) / PLAZA.ry, (vx - HALL.x) / PLAZA.rx);
  const pts: [number, number][] = [];
  if (here) pts.push(door(here, -22), door(here, 30));
  const a1 = here ? here.angle : ang(x, z / 2);
  const a2 = there ? there.angle : ang(target[0], target[1] / 2);
  let diff = a2 - a1;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(diff) / 0.3));
  for (let k = 0; k <= steps; k++) {
    const q = plazaAt(a1 + (diff * k) / steps);
    pts.push([q.x, q.y * 2]);
  }
  if (there) pts.push(door(there, 30), door(there, -22));
  pts.push(target);
  return pts;
}

function Player({ player, walls, rooms, sims, agents, onNear }: { player: MutableRefObject<PlayerState>; walls: Seg[]; rooms: Room[]; sims: MutableRefObject<Record<string, Sim>>; agents: Agent[]; onNear: (id: string | null) => void }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const state = useRef<PersonState>({ pose: 'standing', typing: false, thinking: false, carry: false });
  const keys = useKeys(true);
  const near = useRef<string | null>(null);
  const route = useRef<{ for: [number, number] | null; pts: [number, number][] }>({ for: null, pts: [] });
  useFrame((_, dtRaw) => {
    const dt = Math.min(0.05, dtRaw);
    const p = player.current;
    const k = keys.current;
    const f = (k.has('w') || k.has('ArrowUp') ? 1 : 0) - (k.has('s') || k.has('ArrowDown') ? 1 : 0);
    const r = (k.has('d') || k.has('ArrowRight') ? 1 : 0) - (k.has('a') || k.has('ArrowLeft') ? 1 : 0);
    let mx = 0;
    let mz = 0;
    if (f || r) {
      p.target = null;
      mx = -Math.sin(p.camYaw) * f + Math.cos(p.camYaw) * r;
      mz = -Math.cos(p.camYaw) * f - Math.sin(p.camYaw) * r;
    } else if (p.target) {
      if (route.current.for !== p.target) route.current = { for: p.target, pts: planRoute(p.x, p.z, p.target, rooms) };
      while (route.current.pts.length > 1 && Math.hypot(route.current.pts[0][0] - p.x, route.current.pts[0][1] - p.z) < 14) route.current.pts.shift();
      const way = route.current.pts[0] ?? p.target;
      mx = way[0] - p.x;
      mz = way[1] - p.z;
      if (Math.hypot(p.target[0] - p.x, p.target[1] - p.z) < 6) {
        p.target = null;
        mx = 0;
        mz = 0;
      }
    }
    const len = Math.hypot(mx, mz);
    p.moving = len > 0;
    if (len > 0) {
      const speed = (k.has('Shift') ? 300 : 170) * dt;
      const base = Math.atan2(mx, mz);
      // Try straight ahead first, then veer a little either way, so you slide around corners instead of sticking.
      let best = { x: p.x, z: p.z, gain: 0, ang: base };
      for (const off of [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) {
        const ang = base + off;
        const [nx, nz] = resolve(p.x + Math.sin(ang) * speed, p.z + Math.cos(ang) * speed, walls);
        const gain = ((nx - p.x) * Math.sin(base) + (nz - p.z) * Math.cos(base));
        if (gain > best.gain + 0.01) best = { x: nx, z: nz, gain, ang };
        if (off === 0 && gain > speed * 0.8) break;
      }
      if (best.gain > 0) {
        p.x = best.x;
        p.z = best.z;
        p.heading = best.ang;
      } else {
        p.moving = false;
        if (p.target) p.target = null;
      }
    }
    if (root.current && body.current) {
      root.current.position.set(p.x, 0, p.z);
      let diff = p.heading - body.current.rotation.y;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      body.current.rotation.y += diff * Math.min(1, dt * 12);
    }
    state.current.pose = p.moving ? 'walking' : 'standing';
    // who is close enough to talk to
    let best: string | null = null;
    let bestD = 85;
    for (const a of agents) {
      const s = sims.current[a.id];
      if (!s) continue;
      const d = Math.hypot(s.x - p.x, s.y * 2 - p.z);
      if (d < bestD) { bestD = d; best = a.id; }
    }
    if (best !== near.current) {
      near.current = best;
      onNear(best);
    }
  });
  useEffect(() => () => onNear(null), []);
  return (
    <group ref={root}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.6, 0]}>
        <ringGeometry args={[13, 16, 48]} />
        <meshBasicMaterial color="#0a84ff" toneMapped={false} transparent opacity={0.85} />
      </mesh>
      <group ref={body} scale={PERSON * 1.05}>
        <Person look={CEO_LOOK} state={state} />
      </group>
      <Html position={[0, 70, 0]} center zIndexRange={[31, 11]} className="v3-html">
        <div className="v3-name you"><i />You</div>
      </Html>
    </group>
  );
}

/** Third-person camera: sits behind you, drag to look around, scroll to move closer or further. */
/** How far along p→q (0..1) the first wall crossing is, in the ground plane. */
function firstHit(px: number, pz: number, qx: number, qz: number, walls: Seg[]) {
  let best = 1;
  const rx = qx - px;
  const rz = qz - pz;
  for (const s of walls) {
    const sx = s.b[0] - s.a[0];
    const sz = s.b[1] - s.a[1];
    const den = rx * sz - rz * sx;
    if (Math.abs(den) < 1e-6) continue;
    const t = ((s.a[0] - px) * sz - (s.a[1] - pz) * sx) / den;
    const u = ((s.a[0] - px) * rz - (s.a[1] - pz) * rx) / den;
    if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
  }
  return best;
}

function FollowCam({ player, walls }: { player: MutableRefObject<PlayerState>; walls: Seg[] }) {
  const { camera, gl } = useThree();
  const st = useRef({ dist: 260, pitch: 0.5, start: performance.now(), from: new THREE.Vector3() });
  useEffect(() => {
    st.current.start = performance.now();
    st.current.from.copy(camera.position.lengthSq() > 1 ? camera.position : new THREE.Vector3(player.current.x, 1400, player.current.z + 1200));
    const el = gl.domElement;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      player.current.camYaw -= (e.clientX - drag.x) * 0.006;
      st.current.pitch = Math.min(1.2, Math.max(0.18, st.current.pitch + (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      st.current.dist = Math.min(900, Math.max(110, st.current.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  const look = useMemo(() => new THREE.Vector3(), []);
  const want = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const p = player.current;
    const s = st.current;
    // Pull the camera in front of any wall between it and you (only walls lower than the camera matter).
    const flat = Math.cos(s.pitch) * s.dist;
    const cx = p.x + Math.sin(p.camYaw) * flat;
    const cz = p.z + Math.cos(p.camYaw) * flat;
    const camY = 18 + Math.sin(s.pitch) * s.dist;
    const hit = camY < WALL_H + 30 ? firstHit(p.x, p.z, cx, cz, walls) : 1;
    const d = hit < 1 ? Math.max(40, s.dist * hit - 14) : s.dist;
    want.set(
      p.x + Math.sin(p.camYaw) * Math.cos(s.pitch) * d,
      18 + Math.sin(s.pitch) * d + (hit < 1 ? 20 : 0),
      p.z + Math.cos(p.camYaw) * Math.cos(s.pitch) * d,
    );
    look.set(p.x, 34, p.z);
    const t = clamp01((performance.now() - s.start) / 1600);
    if (t < 1) camera.position.lerpVectors(s.from, want, easeInOut(t));
    else camera.position.lerp(want, 1 - Math.pow(0.0005, dt));
    camera.lookAt(look);
  });
  return null;
}

/* ---------------------------------------------------------------- app kiosks (connectors) */

function Kiosk({ conn, p, active, onClick, delay, introKey, night }: { conn: Connector; p: P; active: boolean; onClick: () => void; delay: number; introKey: number; night: boolean }) {
  const group = useRef<THREE.Group>(null);
  useBuildIn(group, delay, introKey, night ? 0.35 : 0.06);
  const beam = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!beam.current) return;
    beam.current.visible = active;
    const k = (clock.elapsedTime * 1.1) % 1;
    beam.current.scale.setScalar(0.5 + k * 2.4);
    (beam.current.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
  });
  return (
    <group position={wp(p)} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <group ref={group}>
        <mesh position={[0, 1, 0]} receiveShadow><cylinderGeometry args={[22, 22, 2, 40]} /><meshStandardMaterial color="#ecebe6" roughness={0.9} /></mesh>
        <mesh position={[0, 26, 0]} castShadow><capsuleGeometry args={[9, 34, 8, 24]} /><meshStandardMaterial color="#fafaf8" roughness={0.3} metalness={0.1} /></mesh>
        <mesh position={[0, 38, 8.6]}><circleGeometry args={[5.5, 32]} /><meshBasicMaterial color={conn.color} toneMapped={false} /></mesh>
      </group>
      <mesh ref={beam} position={[0, 2.5, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ keep: true }}>
        <ringGeometry args={[12, 14, 48]} />
        <meshBasicMaterial color={conn.color} transparent toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <Html position={[0, 68, 0]} center zIndexRange={[20, 0]} className="v3-html">
        <div className={`v3-tower ${conn.status.state} ${active ? 'on' : ''}`} onClick={onClick}>
          <span>{conn.icon}</span>
          <b>{conn.name.length > 20 ? `${conn.name.slice(0, 19)}…` : conn.name}</b>
        </div>
      </Html>
    </group>
  );
}

/* ---------------------------------------------------------------- landscape */

const RING_OUT = { rx: 860, rz: 1110 };
const RING_IN = { rx: 770, rz: 1000 };

const Ground = memo(function Ground({ night, walk, player }: { night: boolean; walk: boolean; player: MutableRefObject<PlayerState> }) {
  // In walk mode a click on the grass walks you there.
  const go = (e: { stopPropagation: () => void; delta: number; point: THREE.Vector3 }) => {
    e.stopPropagation();
    if (walk && e.delta < 6) player.current.target = [e.point.x, e.point.z];
  };
  const grid = useMemo(() => {
    const g = new THREE.GridHelper(5200, 130, '#38bdf8', '#1e3a5f');
    const m = g.material as THREE.LineBasicMaterial;
    m.transparent = true;
    m.opacity = 0.16;
    g.position.set(VW / 2, 0.15, HALL.y * 2);
    return g;
  }, []);
  const court = useMemo(() => {
    const s = new THREE.Shape();
    s.absellipse(0, 0, RING_IN.rx, RING_IN.rz, 0, Math.PI * 2, false, 0);
    return new THREE.ShapeGeometry(s, 96);
  }, []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[VW / 2, -0.5, HALL.y * 2]} receiveShadow onClick={go}>
        <planeGeometry args={[7000, 7000]} />
        <meshStandardMaterial color={night ? '#0d1a24' : '#b8d49a'} roughness={1} />
      </mesh>
      <mesh geometry={court} rotation={[-Math.PI / 2, 0, 0]} position={[HALL.x, -0.2, HALL.y * 2]} receiveShadow onClick={go}>
        <meshStandardMaterial color={night ? '#112330' : '#a7cc84'} roughness={1} />
      </mesh>
      {night && <primitive object={grid} />}
    </group>
  );
});

/** The ring building: a continuous glass façade under a white roof, around the whole campus. */
const RingBuilding = memo(function RingBuilding({ night }: { night: boolean }) {
  const geo = useMemo(() => {
    const outer = new THREE.Shape();
    outer.absellipse(0, 0, RING_OUT.rx, RING_OUT.rz, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, RING_IN.rx, RING_IN.rz, 0, Math.PI * 2, true, 0);
    outer.holes.push(hole);
    return new THREE.ExtrudeGeometry(outer, { depth: 44, bevelEnabled: false, curveSegments: 160 });
  }, []);
  const roof = useMemo(() => {
    const outer = new THREE.Shape();
    outer.absellipse(0, 0, RING_OUT.rx + 10, RING_OUT.rz + 10, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, RING_IN.rx - 10, RING_IN.rz - 10, 0, Math.PI * 2, true, 0);
    outer.holes.push(hole);
    return new THREE.ExtrudeGeometry(outer, { depth: 4, bevelEnabled: false, curveSegments: 160 });
  }, []);
  const mats = useMemo(() => [
    new THREE.MeshStandardMaterial({ color: '#f2f2ef', roughness: 0.6 }),
    new THREE.MeshStandardMaterial({ color: night ? '#3b5a78' : '#bcd9ea', roughness: 0.05, metalness: 0.4, emissive: night ? '#f5c97a' : '#000000', emissiveIntensity: night ? 0.35 : 0 }),
  ], [night]);
  return (
    <group position={[HALL.x, 0, HALL.y * 2]}>
      <mesh geometry={geo} material={mats} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow />
      <mesh geometry={roof} rotation={[-Math.PI / 2, 0, 0]} position={[0, 44, 0]} castShadow>
        <meshStandardMaterial color="#fbfbf9" roughness={0.4} metalness={0.1} />
      </mesh>
    </group>
  );
});

const Paths = memo(function Paths({ rooms, night }: { rooms: Record<string, Room>; night: boolean }) {
  const ring = useMemo(() => {
    const outer = new THREE.Shape();
    outer.absellipse(0, 0, PLAZA.rx + 12, PLAZA.ry * 2 + 20, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, PLAZA.rx - 12, PLAZA.ry * 2 - 20, 0, Math.PI * 2, true, 0);
    outer.holes.push(hole);
    return new THREE.ShapeGeometry(outer, 96);
  }, []);
  const color = night ? '#24384a' : '#efece4';
  return (
    <group>
      <mesh geometry={ring} rotation={[-Math.PI / 2, 0, 0]} position={[HALL.x, 0.4, HALL.y * 2]} receiveShadow>
        <meshStandardMaterial color={color} roughness={0.95} />
      </mesh>
      {Object.values(rooms).map((r) => {
        const a = wp(r.door);
        const b = wp(plazaAt(r.angle));
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const ang = Math.atan2(b[0] - a[0], b[2] - a[2]);
        return (
          <mesh key={r.id} position={[(a[0] + b[0]) / 2, 0.35, (a[2] + b[2]) / 2]} rotation={[-Math.PI / 2, 0, ang]} receiveShadow>
            <planeGeometry args={[18, len]} />
            <meshStandardMaterial color={color} roughness={0.95} />
          </mesh>
        );
      })}
    </group>
  );
});

/** Orchards between the pods and an outer belt of trees, like the park around the ring. */
const Orchard = memo(function Orchard({ rooms, night }: { rooms: Record<string, Room>; night: boolean }) {
  const spots = useMemo(() => {
    const out: [number, number, number][] = [];
    const n = Math.max(1, Object.keys(rooms).length);
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
      for (const [k, off] of [[0.82, 0], [0.9, 0.06], [0.9, -0.06], [0.97, 0.02]] as const) {
        out.push([HALL.x + 590 * k * Math.cos(a + off), 0, HALL.y * 2 + 660 * k * Math.sin(a + off)]);
      }
    }
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + (i % 2) * 0.03;
      const k = 1.13 + (i % 3) * 0.05;
      out.push([HALL.x + RING_OUT.rx * k * Math.cos(a), 0, HALL.y * 2 + RING_OUT.rz * k * Math.sin(a)]);
    }
    return out;
  }, [rooms]);
  const crown = useMemo(() => new THREE.IcosahedronGeometry(15, 1), []);
  const trunk = useMemo(() => new THREE.CylinderGeometry(2, 2.6, 18, 6), []);
  const leaf = useMemo(() => new THREE.MeshStandardMaterial({ color: night ? '#1f4d2e' : '#6faa52', roughness: 0.9, flatShading: true }), [night]);
  const bark = useMemo(() => new THREE.MeshStandardMaterial({ color: '#8b6b4a', roughness: 1 }), []);
  return (
    <group>
      {spots.map((p, i) => (
        <group key={i} position={p} scale={0.85 + (i % 4) * 0.12}>
          <mesh geometry={trunk} material={bark} position={[0, 9, 0]} castShadow />
          <mesh geometry={crown} material={leaf} position={[0, 28, 0]} castShadow />
        </group>
      ))}
    </group>
  );
});

/** Soft light packets running from a busy pod to the plaza. */
function DataFlow({ rooms, roomInfo }: { rooms: Record<string, Room>; roomInfo: Record<string, RoomInfo> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const busy = Object.values(rooms).filter((r) => roomInfo[r.id]?.running);
  const PER = 5;
  const color = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    let i = 0;
    for (const r of busy) {
      const a = wp(r.door, 3);
      const b = wp(plazaAt(r.angle), 3);
      for (let k = 0; k < PER; k++) {
        const t = (clock.elapsedTime * 0.4 + k / PER) % 1;
        m.makeTranslation(a[0] + (b[0] - a[0]) * t, 3, a[2] + (b[2] - a[2]) * t);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, color.set(roomInfo[r.id].color));
        i++;
      }
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 12 * PER]}>
      <sphereGeometry args={[2.6, 12, 10]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

function Lights({ night }: { night: boolean }) {
  const dir = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    const l = dir.current;
    if (!l) return;
    l.target.position.set(HALL.x, 0, HALL.y * 2);
    l.target.updateMatrixWorld();
    const c = l.shadow.camera as THREE.OrthographicCamera;
    c.left = -1400;
    c.right = 1400;
    c.top = 1400;
    c.bottom = -1400;
    c.near = 10;
    c.far = 5000;
    c.updateProjectionMatrix();
  }, []);
  return (
    <>
      <hemisphereLight args={[night ? '#5b7bb0' : '#f4f8ff', night ? '#0b1020' : '#c9d8b5', night ? 0.8 : 1.15]} />
      <ambientLight intensity={night ? 0.15 : 0.3} />
      <directionalLight
        ref={dir}
        position={[HALL.x - 900, 1500, HALL.y * 2 + 700]}
        intensity={night ? 0.3 : 1.8}
        color={night ? '#a5b4fc' : '#fffaf0'}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.0004}
        shadow-radius={4}
      />
    </>
  );
}

/* ---------------------------------------------------------------- scene */

export default function Village3D(props: Props) {
  const { rooms, agents, sims, logs, towers, roomInfo, activeStations, vb, night, selectedId, captions, alerts, squadOf, hall, mission, squads, introKey, paused, walk, player, onNear, onAgent, onTower, onBackground } = props;
  const roomList = Object.values(rooms);
  const walls = useMemo<Seg[]>(() => [
    ...roomList.flatMap(cabinWalls),
    { a: [HALL.x - 108, HALL.y * 2 + 108], b: [HALL.x + 108, HALL.y * 2 + 108], back: true },
  ], [rooms]);
  const sky = night ? '#060b14' : '#eef3f7';
  const maya = agents.find((a) => a.id === 'maya');
  return (
    <Canvas
      className={`village3d ${walk ? 'walking' : ''}`}
      shadows="soft"
      frameloop={paused ? 'never' : 'always'}
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onPointerMissed={onBackground}
    >
      {walk ? (
        <>
          <PerspectiveCamera makeDefault fov={50} near={2} far={9000} />
          <FollowCam player={player} walls={walls} />
          <Player player={player} walls={walls} rooms={roomList} sims={sims} agents={agents} onNear={onNear} />
        </>
      ) : (
        <>
          <OrthographicCamera makeDefault position={[HALL.x, 2000, HALL.y * 2 + 3400]} near={10} far={9000} />
          <CameraRig vb={vb} introKey={introKey} />
        </>
      )}
      <color attach="background" args={[sky]} />
      <fog attach="fog" args={[sky, walk ? 1600 : 5200, walk ? 4200 : 9000]} />
      <Lights night={night} />
      <Ground night={night} walk={walk} player={player} />
      <RingBuilding night={night} />
      <Paths rooms={rooms} night={night} />
      <Orchard rooms={rooms} night={night} />
      <MissionControl {...hall} introKey={introKey} night={night} mission={mission} squads={squads} agents={agents} maya={maya} logs={logs} />
      {roomList.map((r, i) => (
        <Cabin
          key={r.id}
          room={r}
          info={roomInfo[r.id]}
          active={(['shelf', 'board', 'globe'] as const).filter((st) => activeStations.has(`${r.id}:${st}`))}
          delay={0.5 + i * 0.16}
          introKey={introKey}
          night={night}
          agents={agents}
          logs={logs}
          walk={walk}
          player={player}
        />
      ))}
      {towers.map((t, i) => (
        <Kiosk key={t.conn.id} conn={t.conn} p={t.p} active={t.active} onClick={onTower} delay={1.9 + i * 0.12} introKey={introKey} night={night} />
      ))}
      <DataFlow rooms={rooms} roomInfo={roomInfo} />
      {agents.map((a) => (
        <Villager
          key={a.id}
          agent={a}
          sims={sims}
          selected={selectedId === a.id}
          caption={captions[a.id] ?? null}
          alert={alerts.has(a.id)}
          squad={squadOf[a.id]}
          walk={walk}
          player={player}
          onClick={() => onAgent(a.id)}
        />
      ))}
    </Canvas>
  );
}
