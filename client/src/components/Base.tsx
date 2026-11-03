import { Suspense, lazy, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Agent, Connector, Conversation, LogEntry, Message, Mission, OfficeGate, Task, Team, TeamId } from '../types';
import { api } from '../api';
import { toolIcon } from '../layout';
import { Character, type Pose } from './Character';
import { STATUS } from './MissionBoard';
import { AgentSheet } from './AgentSheet';
import type { PlayerState, RoomInfo } from './Village3D';

const Village3D = lazy(() => import('./Village3D'));
const webgl = (() => {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
})();

/* ------------------------------------------------------------------ geometry */

export type P = { x: number; y: number };
type RoomKey = TeamId | 'hall';

export const VW = 1600;
export const VH = 1060;
export const HALL: P = { x: 800, y: 540 };
const RING = { rx: 590, ry: 330 };
export const PLAZA = { rx: 232, ry: 128 };
export const W = 128; // half-width of a room floor
const H = 64; // half-height of a room floor
const WALL = 44;
const S = 0.52; // villager scale
const SPEED = 74; // view units per second
export const MAYA_SPOT: P = { x: 800, y: 602 };

const ORDER: TeamId[] = ['leadership', 'research', 'design', 'infra', 'execution', 'reception', 'assistant', 'docs', 'quality'];
const NICK: Partial<Record<TeamId, string>> = {
  leadership: 'Clan Castle', research: 'Laboratory', design: 'Workshop', infra: 'Treasury', execution: 'Barracks',
  reception: 'Gate House', assistant: 'Helper Hut', docs: 'Scribe Tower', quality: 'Watch Tower',
};

// Desks sit in the front half of a room; the back half holds the activity stations.
const DESK_SPOTS: Record<number, P[]> = {
  1: [{ x: 0, y: 14 }],
  2: [{ x: -36, y: 14 }, { x: 36, y: 14 }],
  3: [{ x: -48, y: 10 }, { x: 48, y: 10 }, { x: 0, y: 30 }],
  4: [{ x: -52, y: 8 }, { x: 52, y: 8 }, { x: -20, y: 32 }, { x: 26, y: 30 }],
};

/** Where someone stands to use each station, relative to the room centre. */
type StationId = 'shelf' | 'board' | 'globe';
const STATION_SPOTS: Record<StationId, P> = { shelf: { x: -58, y: -17 }, board: { x: 62, y: -15 }, globe: { x: 2, y: -27 } };
const STATION_LABEL: Record<StationId, string> = { shelf: 'reading files', board: 'planning', globe: 'searching the web' };
const SQUAD_COLORS = ['#f43f5e', '#0ea5e9', '#a855f7', '#f59e0b', '#10b981', '#ec4899'];

/** Which station an agent's current tool belongs to: a room station, a connector tower, or their desk. */
function stationOf(a: Agent): string {
  if (a.status !== 'working' && a.status !== 'thinking') return 'desk';
  const t = a.activityTool || '';
  if (t.startsWith('mcp__')) {
    const server = t.split('__')[1];
    return server && server !== 'assistant' ? `conn:${server}` : 'desk';
  }
  if (t === 'WebSearch' || t === 'WebFetch') return 'globe';
  if (t === 'Read' || t === 'Glob' || t === 'Grep') return 'shelf';
  if (a.status === 'thinking') return 'board';
  return 'desk';
}

/** Connector towers stand between the room spokes, inside the ring. */
function towerSpots(n: number, rooms: number): P[] {
  const step = (2 * Math.PI) / Math.max(1, rooms);
  return Array.from({ length: Math.min(n, rooms) }, (_, i) => {
    const a = -Math.PI / 2 + (i + 0.5) * step;
    return { x: HALL.x + RING.rx * 0.63 * Math.cos(a), y: HALL.y + RING.ry * 0.63 * Math.sin(a) };
  });
}
const angleOf = (p: P) => Math.atan2((p.y - HALL.y) / PLAZA.ry, (p.x - HALL.x) / PLAZA.rx);

const iso = (u: number, v: number): P => ({ x: ((u - v) * W) / 2, y: ((u + v) * H) / 2 });
const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
export const plazaAt = (a: number, k = 1): P => ({ x: HALL.x + PLAZA.rx * k * Math.cos(a), y: HALL.y + PLAZA.ry * k * Math.sin(a) });

export interface Room {
  id: TeamId;
  c: P;
  angle: number;
  door: P;
  inside: P;
  doorOnBack: boolean;
  desks: Record<string, P>;
}

function buildRooms(teams: Record<TeamId, Team>): Record<string, Room> {
  const ids = ORDER.filter((id) => teams[id]);
  for (const id of Object.keys(teams) as TeamId[]) if (id !== 'management' && !ids.includes(id)) ids.push(id);
  const rooms: Record<string, Room> = {};
  ids.forEach((id, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / ids.length;
    const c = { x: HALL.x + RING.rx * Math.cos(angle), y: HALL.y + RING.ry * Math.sin(angle) };
    const dx0 = HALL.x - c.x;
    const dy0 = HALL.y - c.y;
    const len = Math.hypot(dx0, dy0) || 1;
    const dx = dx0 / len;
    const dy = dy0 / len;
    const t = 1 / (Math.abs(dx) / W + Math.abs(dy) / H);
    const members = teams[id].members;
    const spots = DESK_SPOTS[Math.min(4, Math.max(1, members.length))] ?? DESK_SPOTS[4];
    const desks: Record<string, P> = {};
    members.forEach((m, k) => {
      const s = spots[k] ?? { x: rand(-40, 40), y: rand(-10, 20) };
      desks[m] = add(c, s);
    });
    rooms[id] = {
      id, c, angle, desks, doorOnBack: dy < 0,
      door: { x: c.x + dx * t * 0.97, y: c.y + dy * t * 0.97 },
      inside: { x: c.x + dx * t * 0.5, y: c.y + dy * t * 0.5 },
    };
  });
  return rooms;
}

/* ------------------------------------------------------------------ simulation */

type Step =
  | { t: 'go'; to: P; room: RoomKey; carry?: boolean }
  | { t: 'wait'; ms: number; say?: string }
  | { t: 'sit' };

export interface Sim {
  x: number;
  y: number;
  room: RoomKey;
  path: P[];
  plan: Step[];
  planKind: 'idle' | 'busy' | 'trip';
  pose: Pose;
  facing: 1 | -1;
  carry: boolean;
  say: string | null;
  until: number;
  trips: { to: string; icon: string }[];
}

const KIND_ICON: Record<Message['kind'], string> = {
  talk: '🗣️',
  question: '❓',
  request: '🙋', assignment: '📋', handoff: '📦', report: '📊', chat: '💬', review: '🖼️', approval: '✅',
  debate: '⚔️', proposal: '💡', hire: '🙋', note: '📝',
};
const IDLE_SAYS = ['☕', '😄', '👍', '💡', '🏆', '⚔️', '🍖', '💎', '🎉'];
const busyStatus = (s?: Agent['status']) => s === 'working' || s === 'thinking' || s === 'queued';

/* ------------------------------------------------------------------ scenery */

export const TREES: P[] = [
  { x: 70, y: 90 }, { x: 150, y: 50 }, { x: 40, y: 220 }, { x: 1530, y: 80 }, { x: 1450, y: 40 }, { x: 1565, y: 230 },
  { x: 60, y: 900 }, { x: 140, y: 1010 }, { x: 30, y: 760 }, { x: 1540, y: 900 }, { x: 1460, y: 1010 }, { x: 1570, y: 760 },
  { x: 560, y: 1030 }, { x: 1040, y: 1032 }, { x: 600, y: 30 }, { x: 1010, y: 28 }, { x: 330, y: 22 }, { x: 1270, y: 22 },
  { x: 260, y: 1040 }, { x: 1340, y: 1040 },
];
export const ROCKS: P[] = [{ x: 470, y: 520 }, { x: 1130, y: 540 }, { x: 640, y: 380 }, { x: 965, y: 700 }, { x: 610, y: 715 }, { x: 990, y: 372 }];
export const BUSHES: P[] = [{ x: 520, y: 440 }, { x: 1080, y: 455 }, { x: 545, y: 640 }, { x: 1060, y: 630 }, { x: 700, y: 330 }, { x: 905, y: 752 }];
const CLOUDS = [
  { y: 120, s: 1, dur: 95, delay: -10 },
  { y: 420, s: 0.8, dur: 120, delay: -60 },
  { y: 760, s: 1.2, dur: 140, delay: -35 },
];

/* ------------------------------------------------------------------ component */

interface Props {
  agents: Agent[];
  teams: Record<TeamId, Team>;
  messages: Message[];
  tasks: Task[];
  logs: Record<string, LogEntry[]>;
  conversations: Record<string, Conversation[]>;
  missions: Mission[];
  activeMission: Mission | null;
  callsToday: number;
  selectedId: string | null;
  night: boolean;
  canAsk: boolean;
  connectors: Connector[];
  gates: OfficeGate[];
  canDecide: boolean;
  onToggleNight: () => void;
  onSelect: (id: string | null) => void;
  onOpenMission: () => void;
  onOpenConnectors: () => void;
}

export function Base(props: Props) {
  const { agents, teams, messages, missions, activeMission, callsToday, selectedId, night, onToggleNight, onSelect, onOpenMission, onOpenConnectors } = props;
  const rooms = useMemo(() => buildRooms(teams), [teams]);
  const towers = props.connectors.filter((c) => c.enabled);
  const towerPos = towerSpots(towers.length, Object.keys(rooms).length);
  const towerPosRef = useRef<Record<string, P>>({});
  towerPosRef.current = Object.fromEntries(towers.map((c, i) => [c.id, towerPos[i]]).filter(([, p]) => p));
  const [termId, setTermId] = useState<string | null>(null);
  const [captions, setCaptions] = useState(() => {
    try { return localStorage.getItem('base.captions') !== '0'; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem('base.captions', captions ? '1' : '0'); } catch {}
  }, [captions]);
  const [, setTick] = useState(0);

  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;

  const roomOf = (id: string): RoomKey => {
    const a = agentsRef.current.find((x) => x.id === id);
    if (!a || a.team === 'management' || !roomsRef.current[a.team]) return 'hall';
    return a.team;
  };
  const deskOf = (id: string): P => {
    const r = roomOf(id);
    if (r === 'hall') return id === 'maya' ? MAYA_SPOT : plazaAt(Math.PI / 2, 0.9);
    return roomsRef.current[r].desks[id] ?? roomsRef.current[r].c;
  };
  /** The spot for a station, or null when the agent should be at their desk. */
  const stationSpot = (id: string, st: string): { p: P; room: RoomKey } | null => {
    if (st === 'desk') return null;
    if (st.startsWith('conn:')) {
      const t = towerPosRef.current[st.slice(5)];
      return t ? { p: { x: t.x + (id.length % 2 ? -12 : 12), y: t.y + 16 }, room: 'hall' } : null;
    }
    const r = roomOf(id);
    if (r === 'hall') return null;
    const off = STATION_SPOTS[st as StationId];
    return off ? { p: add(roomsRef.current[r].c, { x: off.x + (id.charCodeAt(0) % 3) * 4 - 4, y: off.y }), room: r } : null;
  };

  const sims = useRef<Record<string, Sim>>({});
  for (const a of agents) {
    if (!sims.current[a.id]) {
      const d = deskOf(a.id);
      sims.current[a.id] = { ...d, room: roomOf(a.id), path: [], plan: [], planKind: 'idle', pose: 'seated', facing: 1, carry: false, say: null, until: performance.now() + rand(500, 6000), trips: [] };
    }
  }

  /* message trips: the sender walks over to the receiver carrying the note */
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(messages.map((m) => m.id));
      return;
    }
    for (const m of messages) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      const s = sims.current[m.from];
      if (!s || !sims.current[m.to] || m.from === m.to) continue;
      if (s.trips.length < 2) s.trips.push({ to: m.to, icon: KIND_ICON[m.kind] ?? '📨' });
    }
  }, [messages]);

  /* animation loop */
  const outer = useRef<Record<string, SVGGElement | null>>({});
  const inner = useRef<Record<string, SVGGElement | null>>({});
  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    const route = (s: Sim, to: P, toRoom: RoomKey): P[] => {
      const R = roomsRef.current;
      if (s.room === toRoom) return [to];
      const pts: P[] = [];
      const fromR = s.room === 'hall' ? null : R[s.room];
      const toR = toRoom === 'hall' ? null : R[toRoom];
      if (fromR) pts.push(fromR.inside, fromR.door);
      const a1 = fromR ? fromR.angle : angleOf(s);
      const a2 = toR ? toR.angle : angleOf(to);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      const steps = Math.max(1, Math.ceil(Math.abs(diff) / 0.3));
      for (let i = 0; i <= steps; i++) pts.push(plazaAt(a1 + (diff * i) / steps));
      if (toR) pts.push(toR.door, toR.inside);
      pts.push(to);
      return pts;
    };

    const randomIn = (room: RoomKey): P => {
      if (room === 'hall') return plazaAt(rand(0, Math.PI * 2), rand(0.92, 1.05));
      return add(roomsRef.current[room].c, iso(rand(-0.62, 0.62), rand(-0.62, 0.62)));
    };

    const visitSpot = (to: string): { p: P; room: RoomKey } => {
      const d = deskOf(to);
      return { p: { x: d.x + (Math.random() < 0.5 ? -26 : 26), y: d.y + 14 }, room: roomOf(to) };
    };

    const decide = (id: string, s: Sim, now: number) => {
      const a = agentsRef.current.find((x) => x.id === id);
      const home = roomOf(id);
      const desk = deskOf(id);
      const atDesk = s.room === home && Math.hypot(s.x - desk.x, s.y - desk.y) < 2;
      const sitAtDesk: Step[] = atDesk ? [{ t: 'sit' }] : [{ t: 'go', to: desk, room: home }, { t: 'sit' }];
      const trip = s.trips.shift();
      if (trip) {
        const v = visitSpot(trip.to);
        s.planKind = 'trip';
        s.plan = [{ t: 'go', to: v.p, room: v.room, carry: true }, { t: 'wait', ms: 2400, say: trip.icon }, { t: 'go', to: desk, room: home }, { t: 'sit' }];
        return;
      }
      if (busyStatus(a?.status)) {
        s.planKind = 'busy';
        const spot = a ? stationSpot(id, stationOf(a)) : null;
        if (spot) {
          const there = s.room === spot.room && Math.hypot(s.x - spot.p.x, s.y - spot.p.y) < 3;
          s.plan = there ? [{ t: 'wait', ms: 1000 }] : [{ t: 'go', to: spot.p, room: spot.room }, { t: 'wait', ms: 1000 }];
        } else {
          s.plan = atDesk ? [{ t: 'sit' }, { t: 'wait', ms: 1000 }] : sitAtDesk;
        }
        return;
      }
      s.planKind = 'idle';
      const r = Math.random();
      if (id === 'maya' || r < 0.34) s.plan = [...sitAtDesk, { t: 'wait', ms: rand(4000, 12000) }];
      else if (r < 0.74) s.plan = [{ t: 'go', to: randomIn(home), room: home }, { t: 'wait', ms: rand(1800, 5000), say: Math.random() < 0.25 ? pick(IDLE_SAYS) : undefined }];
      else if (r < 0.88) s.plan = [{ t: 'go', to: randomIn('hall'), room: 'hall' }, { t: 'wait', ms: rand(2500, 5000), say: pick(IDLE_SAYS) }];
      else {
        const keys = Object.keys(roomsRef.current).filter((k) => k !== home) as TeamId[];
        const other = keys.length ? pick(keys) : home;
        s.plan = [{ t: 'go', to: randomIn(other), room: other }, { t: 'wait', ms: rand(2500, 4500), say: pick(IDLE_SAYS) }];
      }
      void now;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const a of agentsRef.current) {
        const s = sims.current[a.id];
        if (!s) continue;
        // Work arrived: drop the stroll and head back to the desk once the current leg ends.
        if (busyStatus(a.status) && s.planKind === 'idle' && s.plan.length) {
          s.plan = [];
          if (!s.path.length) s.until = 0;
        }
        if (s.path.length) {
          const tgt = s.path[0];
          const dx = tgt.x - s.x;
          const dy = tgt.y - s.y;
          const d = Math.hypot(dx, dy);
          const stepLen = SPEED * dt;
          if (Math.abs(dx) > 0.5) s.facing = dx >= 0 ? 1 : -1;
          if (d <= stepLen) {
            s.x = tgt.x;
            s.y = tgt.y;
            s.path.shift();
          } else {
            s.x += (dx / d) * stepLen;
            s.y += (dy / d) * stepLen;
          }
          s.pose = 'walking';
        } else if (now >= s.until) {
          s.say = null;
          const step = s.plan.shift();
          if (!step) {
            decide(a.id, s, now);
          } else if (step.t === 'go') {
            s.path = route(s, step.to, step.room);
            s.room = step.room;
            s.carry = Boolean(step.carry);
          } else if (step.t === 'wait') {
            s.pose = s.pose === 'seated' ? 'seated' : 'standing';
            s.carry = false;
            s.say = step.say ?? null;
            s.until = now + step.ms;
          } else if (step.t === 'sit') {
            const d = deskOf(a.id);
            s.x = d.x;
            s.y = d.y;
            s.pose = 'seated';
            s.facing = 1;
            s.carry = false;
          }
        } else if (s.pose === 'walking') {
          s.pose = 'standing';
        }
        const o = outer.current[a.id];
        if (o) o.setAttribute('transform', `translate(${s.x.toFixed(1)},${(s.y - (s.pose === 'seated' ? 9 : 0)).toFixed(1)})`);
        const i = inner.current[a.id];
        if (i) i.setAttribute('transform', `scale(${S * s.facing},${S})`);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const t = setInterval(() => setTick((n) => n + 1), 220);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(t);
    };
  }, []);

  /* pan & zoom */
  const [vb, setVb] = useState({ x: 0, y: 0, w: VW, h: VH });
  const svgRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'3d' | 'map'>(() => {
    try { return webgl && localStorage.getItem('base.mode') !== 'map' ? '3d' : 'map'; } catch { return webgl ? '3d' : 'map'; }
  });
  const [introKey, setIntroKey] = useState(0);
  useEffect(() => {
    try { localStorage.setItem('base.mode', mode); } catch {}
  }, [mode]);
  // Walk mode: your own character on the campus, third-person.
  const [walk, setWalk] = useState(false);
  const walkRef = useRef(false);
  walkRef.current = walk && mode === '3d';
  const player = useRef<PlayerState>({ x: HALL.x, z: HALL.y * 2 + 300, heading: Math.PI, camYaw: 0, target: null, moving: false });
  const [near, setNear] = useState<string | null>(null);
  const [help, setHelp] = useState(() => {
    try { return localStorage.getItem('base.help.seen') !== '1'; } catch { return false; }
  });
  useEffect(() => {
    if (!help) return;
    try { localStorage.setItem('base.help.seen', '1'); } catch {}
    const t = setTimeout(() => setHelp(false), 9000);
    return () => clearTimeout(t);
  }, [help]);
  const drag = useRef<{ x: number; y: number; vb: typeof vb; moved: boolean } | null>(null);
  const zoomBy = (f: number, cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2) => {
    setVb((v) => {
      const w = Math.min(VW * 1.15, Math.max(VW * 0.28, v.w * f));
      const h = (w * VH) / VW;
      return { x: cx - ((cx - v.x) * w) / v.w, y: cy - ((cy - v.y) * h) / v.h, w, h };
    });
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (walkRef.current) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setVb((v) => {
        const scale = Math.max(v.w / r.width, v.h / r.height);
        const cx = v.x + (e.clientX - r.left - (r.width - v.w / scale) / 2) * scale;
        const cy = v.y + (e.clientY - r.top - (r.height - v.h / scale) / 2) * scale;
        const w = Math.min(VW * 1.15, Math.max(VW * 0.28, v.w * (e.deltaY > 0 ? 1.1 : 0.9)));
        const h = (w * VH) / VW;
        return { x: cx - ((cx - v.x) * w) / v.w, y: cy - ((cy - v.y) * h) / v.h, w, h };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  /* keyboard: arrows / WASD pan, +/- zoom, 0 resets */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const k = e.key;
      if (walkRef.current) {
        if ((k === 'e' || k === 'E' || k === 'Enter') && near) openAgent(near);
        else if (k === 'Escape') {
          if (termId) setTermId(null);
          else setWalk(false);
        }
        return;
      }
      const pan: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
        a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1],
      };
      if (pan[k]) {
        e.preventDefault();
        const [dx, dy] = pan[k];
        setVb((v) => ({ ...v, x: v.x + dx * v.w * 0.07, y: v.y + dy * v.h * 0.07 }));
      } else if (k === '+' || k === '=') zoomBy(0.85);
      else if (k === '-' || k === '_') zoomBy(1.18);
      else if (k === '0') setVb({ x: 0, y: 0, w: VW, h: VH });
      else if (k === 'Escape') setTermId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const onDown = (e: RPointerEvent) => {
    if (walkRef.current) return;
    drag.current = { x: e.clientX, y: e.clientY, vb, moved: false };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    const el = svgRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    const r = el.getBoundingClientRect();
    const scale = Math.max(d.vb.w / r.width, d.vb.h / r.height);
    setVb({ ...d.vb, x: d.vb.x - dx * scale, y: d.vb.y - dy * scale });
  };
  const onUp = () => {
    setTimeout(() => (drag.current = null), 0);
  };
  const wasDrag = () => Boolean(drag.current?.moved);

  const openAgent = (id: string) => {
    if (wasDrag()) return;
    setTermId(id);
    onSelect(id);
  };

  /* derived */
  const byId = Object.fromEntries(agents.map((a) => [a.id, a]));
  const working = agents.filter((a) => a.status === 'working' || a.status === 'thinking').length;
  const done = missions.filter((m) => m.status === 'done').length;
  const termAgent = termId ? byId[termId] : null;
  const live = activeMission && !['done', 'failed', 'cancelled'].includes(activeMission.status) ? activeMission : null;
  const squads = (live?.plan?.assignments ?? []).map((a, i) => ({ ...a, name: a.squad || teams[a.team]?.name || a.team, color: SQUAD_COLORS[i % SQUAD_COLORS.length] }));
  const squadOf: Record<string, { name: string; color: string }> = {};
  for (const sq of squads) for (const m of sq.members ?? []) squadOf[m.assignee] ??= { name: sq.name, color: sq.color };
  const activeStations = new Set<string>();
  for (const a of agents) {
    const st = stationOf(a);
    if (st !== 'desk') activeStations.add(st.startsWith('conn:') ? st : `${a.team}:${st}`);
  }
  const connById = Object.fromEntries(props.connectors.map((c) => [c.id, c]));
  const pendingGates = props.gates.filter((g) => g.status === 'pending');
  const waitingOn = new Set(pendingGates.map((g) => g.agentId));
  // A finished or cancelled job can't use an answer any more, so its questions stop asking.
  const openQs = missions.filter((m) => !['done', 'failed', 'cancelled'].includes(m.status)).flatMap((m) => (m.questions ?? []).filter((q) => !q.answer).map((q) => ({ ...q, missionId: m.id })));
  const asking = new Set(openQs.map((q) => q.from));
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const answer = async (missionId: string, qid: string) => {
    const text = (answers[qid] ?? '').trim();
    if (!text) return;
    setDeciding(qid);
    try {
      await api.post(`/api/missions/${missionId}/questions/${qid}`, { answer: text });
      setAnswers((a) => ({ ...a, [qid]: '' }));
    } finally {
      setDeciding(null);
    }
  };
  const [deciding, setDeciding] = useState<string | null>(null);
  const decide = async (id: string, action: 'accept' | 'refuse') => {
    setDeciding(id);
    try {
      await api.post(`/api/office/gates/${id}`, { action });
    } finally {
      setDeciding(null);
    }
  };
  const caption = (a: Agent): string | null => {
    if (waitingOn.has(a.id)) return '✋ needs your OK';
    if (asking.has(a.id)) return '❓ has a question for you';
    if (a.status === 'queued') return '⏳ waiting for a turn';
    if (a.status !== 'working' && a.status !== 'thinking') return null;
    const t = a.activityTool || '';
    const st = stationOf(a);
    let text = a.activity || (a.status === 'thinking' ? 'planning…' : 'working…');
    let icon = a.status === 'thinking' && !t ? '💭' : toolIcon(t);
    if (st.startsWith('conn:')) {
      const c = connById[st.slice(5)];
      icon = c?.icon ?? '🔌';
      text = `${c?.name ?? st.slice(5)}: ${t.split('__').pop()?.replace(/_/g, ' ')}`;
    } else if (st !== 'desk' && !a.activity) text = STATION_LABEL[st as StationId];
    const clipped = text.length > 30 ? `${text.slice(0, 29)}…` : text;
    return `${icon} ${clipped}`;
  };

  const captionMap: Record<string, string | null> = {};
  for (const a of agents) {
    const s = sims.current[a.id];
    captionMap[a.id] = s?.say ?? (captions ? caption(a) : null);
  }
  const roomInfo: Record<string, RoomInfo> = {};
  for (const r of Object.values(rooms)) {
    const team = teams[r.id];
    const members = team.members.map((m) => byId[m]).filter(Boolean);
    const running = members.filter((m) => m.status === 'working' || m.status === 'thinking').length;
    const level = Math.min(15, 1 + Math.floor(members.reduce((n, m) => n + m.tasksDone.length, 0) / 3));
    roomInfo[r.id] = { running, count: members.length, level, color: team.color, title: team.name, sub: `${NICK[r.id] ?? 'Hut'} · ${members.length} · ${running ? `${running} working` : 'resting'}` };
  }

  type Item = { key: string; y: number; node: JSX.Element };
  const items: Item[] = [];
  for (const room of Object.values(rooms)) {
    for (const [owner, d] of Object.entries(room.desks)) {
      const a = byId[owner];
      items.push({ key: `desk-${owner}`, y: d.y, node: <Desk key={`desk-${owner}`} p={d} color={teams[room.id].color} on={a?.status === 'working' || a?.status === 'thinking'} /> });
    }
  }
  for (const a of agents) {
    const s = sims.current[a.id];
    if (!s) continue;
    const seated = s.pose === 'seated';
    const busy = a.status === 'working' || a.status === 'thinking';
    const bubble = s.say ?? (a.status === 'thinking' ? '💭' : a.status === 'working' ? toolIcon(a.activityTool) : a.status === 'queued' ? '⏳' : null);
    const cap = captions && !s.say ? caption(a) : null;
    const capW = cap ? cap.length * 4.6 + 16 : 0;
    const sq = squadOf[a.id];
    items.push({
      key: a.id,
      y: seated ? s.y - 0.5 : s.y,
      node: (
        <g
          key={a.id}
          ref={(el) => { outer.current[a.id] = el; }}
          className={`villager ${selectedId === a.id ? 'selected' : ''} ${busy ? 'busy' : ''}`}
          transform={`translate(${s.x.toFixed(1)},${(s.y - (seated ? 9 : 0)).toFixed(1)})`}
          onClick={(e) => { e.stopPropagation(); openAgent(a.id); }}
        >
          {selectedId === a.id && <ellipse className="sel-ring" cx={0} cy={seated ? 9 : 0} rx={15} ry={6} />}
          <rect x={-12} y={-42} width={24} height={46} fill="transparent" />
          <g ref={(el) => { inner.current[a.id] = el; }} transform={`scale(${S * s.facing},${S})`}>
            <Character look={a.look} pose={s.pose} typing={seated && a.status === 'working'} thinking={a.status === 'thinking'} carrying={s.carry} />
          </g>
          {cap ? (
            <g className={`v-cap ${a.status} ${waitingOn.has(a.id) || asking.has(a.id) ? 'ask' : ''}`} transform="translate(0,-50)">
              <rect x={-capW / 2} y={-12} width={capW} height={16} rx={8} />
              <path d="M-3,4 L0,8 L3,4Z" />
              <text y={-1} textAnchor="middle">{cap}</text>
            </g>
          ) : bubble && (
            <g className={`v-bubble ${s.say ? 'say' : ''}`} transform="translate(0,-48)">
              <rect x={-11} y={-11} width={22} height={18} rx={6} />
              <path d="M-3,7 L0,11 L3,7Z" />
              <text y={3} textAnchor="middle">{bubble}</text>
            </g>
          )}
          <g className={`v-name ${a.status}`} transform={`translate(0,${seated ? 20 : 11})`}>
            <rect x={-a.name.length * 3.1 - 8} y={-6.5} width={a.name.length * 6.2 + 16} height={13} rx={6.5} />
            <circle cx={-a.name.length * 3.1 - 2} cy={0} r={2.4} />
            <text x={3} y={3.4} textAnchor="middle">{a.name}</text>
          </g>
          {sq && (
            <g className="v-squad" transform={`translate(0,${seated ? 33 : 24})`}>
              <rect x={-sq.name.length * 2.5 - 6} y={-5.5} width={sq.name.length * 5 + 12} height={11} rx={3} style={{ fill: sq.color }} />
              <text y={2.6} textAnchor="middle">{sq.name}</text>
            </g>
          )}
        </g>
      ),
    });
  }
  items.sort((a, b) => a.y - b.y);

  return (
    <div className={`base ${night ? 'night' : ''} mode-${mode}`}>
      <div ref={svgRef} className="base-stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
      {mode === '3d' ? (
        <Suspense fallback={<div className="loading">Raising the village…</div>}>
          <Village3D
            rooms={rooms}
            teams={teams}
            agents={agents}
            sims={sims}
            towers={towers.map((c, i) => ({ conn: c, p: towerPos[i], active: activeStations.has(`conn:${c.id}`) })).filter((t) => t.p)}
            roomInfo={roomInfo}
            activeStations={activeStations}
            vb={vb}
            night={night}
            selectedId={selectedId}
            captions={captionMap}
            alerts={new Set([...waitingOn, ...asking])}
            squadOf={squadOf}
            hall={{ busy: Boolean(live) || byId.maya?.status === 'working' || byId.maya?.status === 'thinking', title: 'Town Hall', sub: activeMission ? STATUS[activeMission.status] : 'Maya · waiting for orders', level: Math.min(15, 1 + Math.floor(done / 2)) }}
            introKey={introKey}
            logs={props.logs}
            mission={activeMission}
            squads={squads}
            walk={walk}
            paused={Boolean(termAgent)}
            player={player}
            onNear={setNear}
            onAgent={openAgent}
            onTower={() => !wasDrag() && onOpenConnectors()}
            onBackground={() => !wasDrag() && onSelect(null)}
          />
        </Suspense>
      ) : (
      <svg
        className="base-svg"
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <radialGradient id="grass" cx="50%" cy="50%" r="70%">
            <stop offset="0%" stopColor="#8fd14f" />
            <stop offset="70%" stopColor="#6cbc3a" />
            <stop offset="100%" stopColor="#4c9a2a" />
          </radialGradient>
          <pattern id="grassTex" width="40" height="20" patternUnits="userSpaceOnUse">
            <path d="M0,10 L20,0 L40,10 L20,20Z" fill="rgba(255,255,255,.035)" />
          </pattern>
          <radialGradient id="elixir" cx="40%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#fff" />
            <stop offset="35%" stopColor="#f0abfc" />
            <stop offset="75%" stopColor="#c026d3" />
            <stop offset="100%" stopColor="#701a75" />
          </radialGradient>
          <radialGradient id="glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(240,171,252,.75)" />
            <stop offset="100%" stopColor="rgba(240,171,252,0)" />
          </radialGradient>
          <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6" /></filter>
        </defs>

        <g className="scene" onClick={() => !wasDrag() && onSelect(null)}>
          <rect x={-400} y={-300} width={VW + 800} height={VH + 600} fill="#3f8a22" />
          <rect x={-400} y={-300} width={VW + 800} height={VH + 600} fill="url(#grass)" />
          <rect x={-400} y={-300} width={VW + 800} height={VH + 600} fill="url(#grassTex)" />

          {/* palisade */}
          <ellipse cx={HALL.x} cy={HALL.y + 6} rx={772} ry={502} fill="none" stroke="#4a2c12" strokeWidth={22} opacity={0.5} />
          <ellipse cx={HALL.x} cy={HALL.y} rx={772} ry={500} fill="none" stroke="#7a4a22" strokeWidth={18} />
          <ellipse cx={HALL.x} cy={HALL.y} rx={772} ry={500} fill="none" stroke="#b07a3f" strokeWidth={11} strokeDasharray="9 5" />

          {TREES.map((t, i) => <Tree key={i} p={t} k={i} />)}

          {/* paths */}
          <g className="paths">
            <ellipse cx={HALL.x} cy={HALL.y} rx={PLAZA.rx} ry={PLAZA.ry} className="path-edge" />
            {Object.values(rooms).map((r) => <line key={r.id} x1={r.door.x} y1={r.door.y} x2={plazaAt(r.angle).x} y2={plazaAt(r.angle).y} className="path-edge" />)}
            <ellipse cx={HALL.x} cy={HALL.y} rx={PLAZA.rx} ry={PLAZA.ry} className="path-fill" />
            {Object.values(rooms).map((r) => <line key={r.id} x1={r.door.x} y1={r.door.y} x2={plazaAt(r.angle).x} y2={plazaAt(r.angle).y} className="path-fill" />)}
            {Object.values(rooms).map((r) => {
              const p = plazaAt(r.angle);
              const busy = teams[r.id].members.some((m) => byId[m]?.status === 'working' || byId[m]?.status === 'thinking');
              return busy ? <line key={`f-${r.id}`} x1={r.door.x} y1={r.door.y} x2={p.x} y2={p.y} className="path-flow" style={{ stroke: teams[r.id].color }} /> : null;
            })}
          </g>

          {ROCKS.map((r, i) => <Rock key={i} p={r} />)}
          {BUSHES.map((b, i) => <Bush key={i} p={b} />)}

          <TownHall maya={byId.maya} mission={activeMission} />

          {Object.values(rooms).map((r) => {
            const team = teams[r.id];
            const members = team.members.map((m) => byId[m]).filter(Boolean);
            const running = members.filter((m) => m.status === 'working' || m.status === 'thinking').length;
            const level = 1 + Math.floor(members.reduce((n, m) => n + m.tasksDone.length, 0) / 3);
            return <RoomShell key={r.id} room={r} team={team} running={running} count={members.length} level={Math.min(level, 15)} active={(['shelf', 'board', 'globe'] as StationId[]).filter((st) => activeStations.has(`${r.id}:${st}`))} />;
          })}

          {towers.map((c, i) => towerPos[i] && (
            <Tower key={c.id} p={towerPos[i]} conn={c} active={activeStations.has(`conn:${c.id}`)} onClick={() => !wasDrag() && onOpenConnectors()} />
          ))}
          {!towers.length && (
            <g className="tower-sign" transform={`translate(${towerSpots(1, Object.keys(rooms).length)[0].x},${towerSpots(1, Object.keys(rooms).length)[0].y})`} onClick={(e) => { e.stopPropagation(); if (!wasDrag()) onOpenConnectors(); }}>
              <rect x={-2} y={-30} width={4} height={30} fill="#5b3a1e" />
              <rect x={-44} y={-46} width={88} height={22} rx={5} fill="#a86b32" stroke="#3b2412" strokeWidth={2} />
              <text y={-31} textAnchor="middle">🔌 Connect apps</text>
            </g>
          )}

          {items.map((it) => it.node)}

          {Object.values(rooms).map((r) => {
            const team = teams[r.id];
            const members = team.members.map((m) => byId[m]).filter(Boolean);
            const running = members.filter((m) => m.status === 'working' || m.status === 'thinking').length;
            const level = 1 + Math.floor(members.reduce((n, m) => n + m.tasksDone.length, 0) / 3);
            return <Banner key={r.id} p={{ x: r.c.x, y: r.c.y - H - WALL - 22 }} title={team.name} sub={`${NICK[r.id] ?? 'Hut'} · ${members.length} · ${running ? `${running} working` : 'resting'}`} color={team.color} level={Math.min(level, 15)} hot={running > 0} />;
          })}
          <Banner p={{ x: HALL.x, y: HALL.y - 196 }} title="Town Hall" sub={activeMission ? STATUS[activeMission.status] : 'Maya · waiting for orders'} color="#c026d3" level={Math.min(15, 1 + Math.floor(done / 2))} hot={Boolean(activeMission)} />

          <g className="clouds">
            {CLOUDS.map((c, i) => (
              <g key={i} style={{ animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }} className="cloud">
                <g transform={`translate(0,${c.y}) scale(${c.s})`}>
                  <ellipse cx={0} cy={0} rx={70} ry={26} />
                  <ellipse cx={40} cy={-14} rx={46} ry={26} />
                  <ellipse cx={-36} cy={-8} rx={38} ry={20} />
                </g>
              </g>
            ))}
          </g>
        </g>
      </svg>
      )}
      </div>

      {/* HUD */}
      <div className="coc-hud top-left">
        <div className="res"><span className="res-ic">👥</span><span className="res-bar"><i style={{ width: `${(working / Math.max(1, agents.length)) * 100}%` }} /></span><b>{working}/{agents.length}</b><small>agents working</small></div>
        <div className="res gold"><span className="res-ic">✓</span><span className="res-bar"><i style={{ width: `${Math.min(100, done * 5)}%` }} /></span><b>{done}</b><small>jobs done</small></div>
        <div className="res elixir"><span className="res-ic">⚡</span><span className="res-bar"><i style={{ width: `${Math.min(100, callsToday / 20)}%` }} /></span><b>{callsToday}</b><small>model calls today</small></div>
      </div>

      <div className="coc-hud top-right mission-scroll" role="button" tabIndex={0} onClick={onOpenMission}>
        <span className="ms-label">{activeMission ? STATUS[activeMission.status] : 'Nothing running'}</span>
        <span className="ms-text">{activeMission ? activeMission.prompt : 'Ask Maya below, or run one of your playbooks.'}</span>
        {squads.length > 0 && (
          <div className="squads">
            {squads.map((sq) => (
              <div key={sq.id} className={`squad ${sq.status}`}>
                <i style={{ background: sq.color }} />
                <b>{sq.name}</b>
                <span className="sq-st">{sq.status === 'running' ? '⚔️ working' : sq.status === 'done' ? '✔ done' : sq.status === 'failed' ? '✖ failed' : sq.dependsOn.length ? '⏳ waits' : '⏳ ready'}</span>
                <span className="sq-who">
                  {(sq.members ?? []).map((m) => byId[m.assignee]?.name ?? m.assignee).join(', ')}
                  {(sq.connectors ?? []).map((id) => <em key={id} title={connById[id]?.name ?? id}> {connById[id]?.icon ?? '🔌'}</em>)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {(pendingGates.length > 0 || openQs.length > 0) && (
        <div className="coc-hud top-center gate-box">
          <div className="gate-title">✋ {pendingGates.length + openQs.length === 1 ? 'Someone needs you' : `${pendingGates.length + openQs.length} people need you`}</div>
          {openQs.map((q) => (
            <div key={q.id} className="gate-row q">
              <span className="gate-text"><b>{byId[q.from]?.name ?? q.from} asks:</b> {q.question}</span>
              {props.canDecide && (
                <form className="gate-answer" onSubmit={(e) => { e.preventDefault(); answer(q.missionId, q.id); }}>
                  <input value={answers[q.id] ?? ''} placeholder="Type your answer…" onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} />
                  <button className="allow" disabled={deciding === q.id || !(answers[q.id] ?? '').trim()}>Send</button>
                </form>
              )}
            </div>
          ))}
          {pendingGates.map((g) => (
            <div key={g.id} className="gate-row">
              <span className="gate-text">{g.sentence}</span>
              {props.canDecide ? (
                <span className="gate-btns">
                  <button className="allow" disabled={deciding === g.id} onClick={() => decide(g.id, 'accept')}>Allow</button>
                  <button className="deny" disabled={deciding === g.id} onClick={() => decide(g.id, 'refuse')}>Deny</button>
                </span>
              ) : <span className="gate-text muted">waiting for the Mac</span>}
            </div>
          ))}
          <div className="gate-note">They wait here until you answer. Allowing covers this job only.</div>
        </div>
      )}

      <div className="coc-hud map-toolbar" role="toolbar" aria-label="Map controls">
        {!walk && (
          <div className="tb-group">
            <TB tip="Zoom out" k="−" onClick={() => zoomBy(1.25)}><Ico d="M5 12h14" /></TB>
            <TB tip="Zoom in" k="+" onClick={() => zoomBy(0.8)}><Ico d="M12 5v14M5 12h14" /></TB>
            <TB tip="See the whole campus" k="0" onClick={() => setVb({ x: 0, y: 0, w: VW, h: VH })}><Ico d="M3 11l9-7 9 7M5 10v10h14V10" /></TB>
          </div>
        )}
        <div className="tb-group">
          <TB tip={night ? 'Switch to day' : 'Switch to night'} on={night} onClick={onToggleNight}>
            {night ? <Ico d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /> : <Ico d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />}
          </TB>
          <TB tip={captions ? 'Hide what everyone is doing' : 'Show what everyone is doing'} on={captions} onClick={() => setCaptions((c) => !c)}><Ico d="M4 5h16v11H9l-5 4z" /></TB>
          <TB tip="Connected apps" onClick={onOpenConnectors}><Ico d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" /></TB>
          {mode === '3d' && !walk && <TB tip="Replay the intro" onClick={() => setIntroKey((k) => k + 1)}><Ico d="M4 4v6h6M20 12a8 8 0 0 1-14.9 4M4.6 10A8 8 0 0 1 20 8" /></TB>}
          <TB tip="How to move around" on={help} onClick={() => setHelp((h) => !h)}><Ico d="M9.1 9a3 3 0 1 1 4 2.8c-.7.3-1.1 1-1.1 1.7V14M12 17.5v.5M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" /></TB>
        </div>
        {mode === '3d' && (
          <button className={`tb-walk ${walk ? 'on' : ''}`} onClick={() => setWalk((w) => !w)} data-tip={walk ? 'Back to the overview · Esc' : 'Walk around as yourself'}>
            {walk ? <Ico d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" /> : <Ico d="M13 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM10 22l2-7 3 3v4M7 12l3-4 4 1 3 3M12 15l-2-5" />}
            <span>{walk ? 'Overview' : 'Walk'}</span>
          </button>
        )}
        {webgl && (
          <div className="tb-seg" role="radiogroup" aria-label="View">
            <button className={mode === '3d' ? 'on' : ''} onClick={() => { if (mode !== '3d') { setMode('3d'); setIntroKey((k) => k + 1); } }}>3D</button>
            <button className={mode === 'map' ? 'on' : ''} onClick={() => { setWalk(false); setMode('map'); }}>2D</button>
          </div>
        )}
      </div>
      {help && !walk && (
        <div className="coc-hud help-card">
          <div className="hc-head"><b>Getting around</b><button onClick={() => setHelp(false)} aria-label="Close">✕</button></div>
          <ul>
            <li><span>Click a person</span>See their screen and chat</li>
            <li><span>Drag · arrow keys</span>Move the map</li>
            <li><span>Scroll · + −</span>Zoom in and out</li>
            {mode === '3d' && <li><span>Walk</span>Explore as yourself, press E near someone to talk</li>}
          </ul>
        </div>
      )}
      {walk && mode === '3d' ? (
        <>
          <Minimap rooms={rooms} teams={teams} agents={agents} sims={sims} player={player} />
          <div className="coc-hud walk-keys"><kbd>WASD</kbd> walk · <kbd>⇧</kbd> run · drag look · <kbd>E</kbd> talk · <kbd>Esc</kbd> exit</div>
          {near && byId[near] && (
            <button className="coc-hud walk-prompt" onClick={() => openAgent(near)}>
              <kbd>E</kbd>
              <span className="wp-who">Talk to {byId[near].name}</span>
              <span className="wp-what">{caption(byId[near]) ?? `${byId[near].role} · free`}</span>
            </button>
          )}
        </>
      ) : (
        null
      )}

      {termAgent && (
        <AgentSheet
          agent={termAgent}
          team={teams[termAgent.team]}
          agents={agents}
          log={props.logs[termAgent.id] ?? []}
          tasks={props.tasks}
          missions={missions}
          conversation={props.conversations[termAgent.id] ?? []}
          canAsk={props.canAsk}
          onClose={() => setTermId(null)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

function shade(hex: string, f: number) {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f)));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

function RoomShell({ room, team, running, count, level, active }: { room: Room; team: Team; running: number; count: number; level: number; active: StationId[] }) {
  const { c } = room;
  const col = team.color;
  const pts = (arr: P[]) => arr.map((p) => `${(c.x + p.x).toFixed(1)},${(c.y + p.y).toFixed(1)}`).join(' ');
  const BASE = 16;
  void count;
  void level;
  // a doorway gap drawn on the back wall when the room's door faces the town hall through it
  const doorRel = { x: room.door.x - c.x, y: room.door.y - c.y };
  const tiles: JSX.Element[] = [];
  for (let k = -3; k <= 3; k++) {
    const a = iso(k / 4, -1);
    const b = iso(k / 4, 1);
    const d = iso(-1, k / 4);
    const e = iso(1, k / 4);
    tiles.push(<line key={`u${k}`} x1={c.x + a.x} y1={c.y + a.y} x2={c.x + b.x} y2={c.y + b.y} />);
    tiles.push(<line key={`v${k}`} x1={c.x + d.x} y1={c.y + d.y} x2={c.x + e.x} y2={c.y + e.y} />);
  }
  return (
    <g className={`room ${running ? 'hot' : ''}`}>
      <ellipse cx={c.x} cy={c.y + H * 0.55} rx={W * 1.05} ry={H * 0.75} fill="rgba(0,0,0,.18)" filter="url(#soft)" />
      {/* stone platform */}
      <polygon points={pts([{ x: -W, y: 0 }, { x: 0, y: H }, { x: 0, y: H + BASE }, { x: -W, y: BASE }])} fill="#9a958c" stroke="#4b463f" strokeWidth={2} />
      <polygon points={pts([{ x: 0, y: H }, { x: W, y: 0 }, { x: W, y: BASE }, { x: 0, y: H + BASE }])} fill="#7a756c" stroke="#4b463f" strokeWidth={2} />
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f} stroke="#5f5a52" strokeWidth={1.2}>
          <line x1={c.x - W + W * f} y1={c.y + H * f} x2={c.x - W + W * f} y2={c.y + H * f + BASE} />
          <line x1={c.x + W * f} y1={c.y + H - H * f} x2={c.x + W * f} y2={c.y + H - H * f + BASE} />
        </g>
      ))}
      {/* floor */}
      <polygon points={pts([{ x: 0, y: -H }, { x: W, y: 0 }, { x: 0, y: H }, { x: -W, y: 0 }])} fill={shade(col, 0.55)} stroke="#3b2a1a" strokeWidth={2.5} />
      <g stroke={shade(col, 0.35)} strokeWidth={1}>{tiles}</g>
      {/* rug */}
      <polygon points={pts([iso(-0.25, 0.05), iso(0.45, 0.05), iso(0.45, 0.6), iso(-0.25, 0.6)])} fill={shade(col, 0.2)} opacity={0.55} />
      {/* back walls */}
      <polygon points={pts([{ x: -W, y: 0 }, { x: 0, y: -H }, { x: 0, y: -H - WALL }, { x: -W, y: -WALL }])} fill={shade(col, -0.05)} stroke="#2b1d10" strokeWidth={2.5} />
      <polygon points={pts([{ x: 0, y: -H }, { x: W, y: 0 }, { x: W, y: -WALL }, { x: 0, y: -H - WALL }])} fill={shade(col, -0.28)} stroke="#2b1d10" strokeWidth={2.5} />
      {/* wall caps */}
      <polygon points={pts([{ x: -W, y: -WALL }, { x: 0, y: -H - WALL }, { x: 0, y: -H - WALL - 6 }, { x: -W, y: -WALL - 6 }])} fill="#e7d3a8" stroke="#2b1d10" strokeWidth={2} />
      <polygon points={pts([{ x: 0, y: -H - WALL }, { x: W, y: -WALL }, { x: W, y: -WALL - 6 }, { x: 0, y: -H - WALL - 6 }])} fill="#c9b07e" stroke="#2b1d10" strokeWidth={2} />
      {/* windows */}
      {[0.3, 0.68].map((f) => (
        <g key={f}>
          <polygon className="win" points={pts([{ x: -W + W * f - 12, y: -H * f + 6 - 30 }, { x: -W + W * f + 12, y: -H * f - 6 - 30 }, { x: -W + W * f + 12, y: -H * f - 6 - 14 }, { x: -W + W * f - 12, y: -H * f + 6 - 14 }])} />
          <polygon className="win" points={pts([{ x: W * f - 12, y: -H + H * f - 6 - 30 }, { x: W * f + 12, y: -H + H * f + 6 - 30 }, { x: W * f + 12, y: -H + H * f + 6 - 14 }, { x: W * f - 12, y: -H + H * f - 6 - 14 }])} />
        </g>
      ))}
      {/* stations: bookcase (files), whiteboard (planning), globe (web) */}
      <Bookcase c={c} on={active.includes('shelf')} />
      <Whiteboard c={c} color={col} on={active.includes('board')} />
      <Globe p={add(c, { x: 2, y: -42 })} on={active.includes('globe')} />
      <Plant p={add(c, iso(0.82, -0.82))} />
      <Plant p={add(c, iso(-0.82, 0.82))} />
      {room.doorOnBack && (
        <polygon
          points={pts([{ x: doorRel.x - 9, y: doorRel.y + 2 }, { x: doorRel.x + 9, y: doorRel.y + 2 }, { x: doorRel.x + 9, y: doorRel.y - 26 }, { x: doorRel.x, y: doorRel.y - 32 }, { x: doorRel.x - 9, y: doorRel.y - 26 }])}
          fill="#3a2614" stroke="#d4a373" strokeWidth={2}
        />
      )}
      {/* torch */}
      <g transform={`translate(${c.x + W - 8},${c.y - WALL - 2})`}>
        <rect x={-1.5} y={0} width={3} height={14} fill="#5b3a1e" />
        <ellipse className="flame" cx={0} cy={-3} rx={4} ry={6} fill="#fb923c" />
        <ellipse className="flame" cx={0} cy={-2} rx={2} ry={3.5} fill="#fde047" />
      </g>
    </g>
  );
}

function Desk({ p, color, on }: { p: P; color: string; on: boolean }) {
  const top = p.y - 9;
  const dw = 19;
  const dh = 9.5;
  return (
    <g className={`desk ${on ? 'on' : ''}`}>
      <polygon points={`${p.x - dw},${top} ${p.x},${top + dh} ${p.x},${top + dh + 9} ${p.x - dw},${top + 9}`} fill="#8a5a2b" stroke="#3b2412" strokeWidth={1} />
      <polygon points={`${p.x},${top + dh} ${p.x + dw},${top} ${p.x + dw},${top + 9} ${p.x},${top + dh + 9}`} fill="#6b4423" stroke="#3b2412" strokeWidth={1} />
      <polygon points={`${p.x},${top - dh} ${p.x + dw},${top} ${p.x},${top + dh} ${p.x - dw},${top}`} fill="#b07a45" stroke="#3b2412" strokeWidth={1} />
      <g transform={`translate(${p.x - 13},${top - 3})`}>
        <rect x={-1} y={-14} width={15} height={11} rx={1.5} fill="#1f2937" stroke="#0b0f17" strokeWidth={0.8} />
        <rect className="screen" x={0.5} y={-12.5} width={12} height={8} fill={on ? color : '#0f172a'} />
        {on && (
          <g className="code">
            <rect x={1.5} y={-11.5} width={6} height={1} fill="#fff" />
            <rect x={1.5} y={-9.5} width={9} height={1} fill="#fff" />
            <rect x={1.5} y={-7.5} width={4} height={1} fill="#fff" />
          </g>
        )}
        <rect x={5} y={-3} width={3} height={2.5} fill="#111827" />
      </g>
    </g>
  );
}

function Banner({ p, title, sub, color, level, hot }: { p: P; title: string; sub: string; color: string; level: number; hot: boolean }) {
  const w = Math.max(132, title.length * 9.5 + 64);
  return (
    <g className={`banner-coc ${hot ? 'hot' : ''}`} transform={`translate(${p.x},${p.y})`}>
      <rect x={-w / 2} y={-17} width={w} height={34} rx={9} fill="#3b2412" transform="translate(0,3)" />
      <rect x={-w / 2} y={-17} width={w} height={34} rx={9} fill="#a86b32" stroke="#3b2412" strokeWidth={2.5} />
      <rect x={-w / 2 + 4} y={-13} width={w - 8} height={10} rx={5} fill="rgba(255,255,255,.18)" />
      <g transform={`translate(${-w / 2 + 2},0)`}>
        <path d="M-2,-15 L16,-15 L16,6 L7,13 L-2,6Z" fill={color} stroke="#2b1d10" strokeWidth={2.2} />
        <text className="lvl" x={7} y={3} textAnchor="middle">{level}</text>
      </g>
      <text className="b-title" x={8} y={-1} textAnchor="middle">{title}</text>
      <text className="b-sub" x={8} y={11} textAnchor="middle">{sub}</text>
      {hot && <circle className="hot-dot" cx={w / 2 - 8} cy={-10} r={4} />}
    </g>
  );
}

function TownHall({ maya, mission }: { maya?: Agent; mission: Mission | null }) {
  const { x, y } = HALL;
  const PW = 160;
  const PH = 80;
  const bw = 60;
  const bh = 30;
  const ht = 50;
  const top = y - ht;
  const busy = maya?.status === 'working' || maya?.status === 'thinking' || Boolean(mission && !['done', 'failed', 'cancelled'].includes(mission.status));
  return (
    <g className={`townhall ${busy ? 'busy' : ''}`}>
      <ellipse cx={x} cy={y + 50} rx={180} ry={70} fill="rgba(0,0,0,.2)" filter="url(#soft)" />
      <polygon points={`${x - PW},${y} ${x},${y + PH} ${x},${y + PH + 18} ${x - PW},${y + 18}`} fill="#9a958c" stroke="#4b463f" strokeWidth={2} />
      <polygon points={`${x},${y + PH} ${x + PW},${y} ${x + PW},${y + 18} ${x},${y + PH + 18}`} fill="#7a756c" stroke="#4b463f" strokeWidth={2} />
      <polygon points={`${x},${y - PH} ${x + PW},${y} ${x},${y + PH} ${x - PW},${y}`} fill="#d6cfc2" stroke="#4b463f" strokeWidth={2.5} />
      <polygon points={`${x},${y - PH * 0.7} ${x + PW * 0.7},${y} ${x},${y + PH * 0.7} ${x - PW * 0.7},${y}`} fill="#e9dfc9" stroke="#b9ad95" strokeWidth={1.5} />
      {/* building */}
      <polygon points={`${x - bw},${y} ${x},${y + bh} ${x},${top + bh} ${x - bw},${top}`} fill="#c2843f" stroke="#3b2412" strokeWidth={2.5} />
      <polygon points={`${x},${y + bh} ${x + bw},${y} ${x + bw},${top} ${x},${top + bh}`} fill="#93602b" stroke="#3b2412" strokeWidth={2.5} />
      <polygon points={`${x + 14},${y + bh - 7} ${x + 30},${y + bh - 15} ${x + 30},${y + bh - 41} ${x + 22},${y + bh - 47} ${x + 14},${y + bh - 37}`} fill="#3a2614" stroke="#fbbf24" strokeWidth={2} />
      <polygon className="win" points={`${x - 42},${y - 4} ${x - 26},${y + 4} ${x - 26},${y - 12} ${x - 42},${y - 20}`} />
      {/* roof */}
      <polygon points={`${x - bw - 8},${top + 2} ${x},${top + bh + 6} ${x},${top - 46}`} fill="#dc2626" stroke="#3b0a0a" strokeWidth={2.5} />
      <polygon points={`${x},${top + bh + 6} ${x + bw + 8},${top + 2} ${x},${top - 46}`} fill="#991b1b" stroke="#3b0a0a" strokeWidth={2.5} />
      <line x1={x - bw - 8} y1={top + 2} x2={x} y2={top + bh + 6} stroke="#fbbf24" strokeWidth={3} />
      <line x1={x} y1={top + bh + 6} x2={x + bw + 8} y2={top + 2} stroke="#d97706" strokeWidth={3} />
      {/* elixir brain */}
      <g className="brain" transform={`translate(${x},${top - 86})`}>
        <circle r={46} fill="url(#glow)" />
        <ellipse className="ring r1" rx={34} ry={11} />
        <ellipse className="ring r2" rx={26} ry={30} />
        <g className="orb"><circle r={16} fill="url(#elixir)" stroke="#4a044e" strokeWidth={2} /></g>
        <line x1={0} y1={18} x2={0} y2={40} stroke="#f0abfc" strokeWidth={2} strokeDasharray="3 3" className="beam" />
      </g>
      {/* flags */}
      {[-1, 1].map((k) => (
        <g key={k} transform={`translate(${x + k * (PW - 26)},${y - 6})`}>
          <rect x={-1.5} y={-46} width={3} height={46} fill="#5b3a1e" />
          <path className="flag" d="M1.5,-46 L24,-40 L1.5,-32Z" fill="#c026d3" stroke="#3b0a3b" strokeWidth={1.2} />
        </g>
      ))}
    </g>
  );
}

function Tree({ p, k }: { p: P; k: number }) {
  const s = 0.85 + (k % 4) * 0.12;
  return (
    <g transform={`translate(${p.x},${p.y}) scale(${s})`} className="tree">
      <ellipse cx={0} cy={4} rx={22} ry={8} fill="rgba(0,0,0,.2)" />
      <rect x={-4} y={-18} width={8} height={22} rx={2} fill="#6b4423" stroke="#3b2412" strokeWidth={1.5} />
      <circle cx={0} cy={-34} r={22} fill="#2f7d1f" stroke="#1d4d13" strokeWidth={2} />
      <circle cx={-12} cy={-24} r={14} fill="#3a9427" stroke="#1d4d13" strokeWidth={2} />
      <circle cx={12} cy={-26} r={14} fill="#3a9427" stroke="#1d4d13" strokeWidth={2} />
      <circle cx={-5} cy={-42} r={8} fill="#5cb83a" />
    </g>
  );
}

function Rock({ p }: { p: P }) {
  return (
    <g transform={`translate(${p.x},${p.y})`}>
      <path d="M-16,4 L-12,-8 L-2,-13 L10,-10 L16,2 L8,7 L-8,8Z" fill="#a8a29e" stroke="#44403c" strokeWidth={2} />
      <path d="M-12,-8 L-2,-13 L10,-10 L2,-4Z" fill="#d6d3d1" />
    </g>
  );
}

function Bush({ p }: { p: P }) {
  return (
    <g transform={`translate(${p.x},${p.y})`}>
      <circle cx={-8} cy={0} r={9} fill="#3a9427" stroke="#1d4d13" strokeWidth={1.8} />
      <circle cx={6} cy={-2} r={11} fill="#4caf2f" stroke="#1d4d13" strokeWidth={1.8} />
      <circle cx={3} cy={-6} r={3} fill="#ef4444" />
      <circle cx={-9} cy={-4} r={2.5} fill="#fde047" />
    </g>
  );
}

function Plant({ p }: { p: P }) {
  return (
    <g transform={`translate(${p.x},${p.y})`}>
      <path d="M-5,-2 L5,-2 L4,6 L-4,6Z" fill="#b45309" stroke="#3b2412" strokeWidth={1} />
      <circle cx={0} cy={-8} r={6} fill="#22a344" stroke="#14532d" strokeWidth={1.2} />
      <circle cx={-4} cy={-4} r={4} fill="#16a34a" />
      <circle cx={4} cy={-5} r={4} fill="#16a34a" />
    </g>
  );
}

/** Against the left back wall; its base runs along the wall/floor line y = -(x + W) / 2. */
function Bookcase({ c, on }: { c: P; on: boolean }) {
  const x0 = -84;
  const x1 = -52;
  const yb = (x: number) => -(x + W) / 2;
  const h = 34;
  const q = (x: number, up: number) => `${c.x + x + 3},${c.y + yb(x) + 2 - up}`;
  const books = ['#ef4444', '#3b82f6', '#eab308', '#22c55e', '#a855f7', '#f97316'];
  return (
    <g className={`station shelf ${on ? 'on' : ''}`}>
      <polygon points={`${q(x0, 0)} ${q(x1, 0)} ${q(x1, h)} ${q(x0, h)}`} fill="#7c4a1e" stroke="#2b1d10" strokeWidth={1.8} />
      {[8, 19, 30].map((up) => <polyline key={up} points={`${q(x0, up)} ${q(x1, up)}`} stroke="#3b2412" strokeWidth={1.4} fill="none" />)}
      {[3, 14, 25].map((up, row) => books.slice(row, row + 4).map((col, k) => {
        const bx = x0 + 3 + k * 7;
        return <polygon key={`${up}-${k}`} points={`${q(bx, up)} ${q(bx + 5, up)} ${q(bx + 5, up + 5 + (k % 2))} ${q(bx, up + 5 + (k % 2))}`} fill={col} />;
      }))}
      {on && <circle className="st-glow" cx={c.x - 66} cy={c.y - 44} r={20} />}
    </g>
  );
}

/** Against the right back wall; base line y = -H + x / 2. */
function Whiteboard({ c, color, on }: { c: P; color: string; on: boolean }) {
  const x0 = 48;
  const x1 = 84;
  const yb = (x: number) => -H + x / 2;
  const q = (x: number, up: number) => `${c.x + x - 3},${c.y + yb(x) + 2 - up}`;
  return (
    <g className={`station board ${on ? 'on' : ''}`}>
      <polygon points={`${q(x0, 10)} ${q(x1, 10)} ${q(x1, 32)} ${q(x0, 32)}`} fill="#f8fafc" stroke="#2b1d10" strokeWidth={1.8} />
      <polyline className="scribble s1" points={`${q(x0 + 5, 25)} ${q(x0 + 14, 27)} ${q(x0 + 22, 24)} ${q(x0 + 30, 27)}`} stroke={color} strokeWidth={1.6} fill="none" />
      <polyline className="scribble s2" points={`${q(x0 + 5, 18)} ${q(x0 + 18, 19)} ${q(x0 + 26, 17)}`} stroke="#334155" strokeWidth={1.4} fill="none" />
      <polyline className="scribble s3" points={`${q(x0 + 6, 13)} ${q(x0 + 12, 15)} ${q(x0 + 20, 13)}`} stroke="#ef4444" strokeWidth={1.4} fill="none" />
      <polyline points={`${q(x0 + 4, 4)} ${q(x0 + 4, 10)}`} stroke="#5b3a1e" strokeWidth={2} />
      <polyline points={`${q(x1 - 4, 4)} ${q(x1 - 4, 10)}`} stroke="#5b3a1e" strokeWidth={2} />
      {on && <circle className="st-glow" cx={c.x + 66} cy={c.y - 52} r={20} />}
    </g>
  );
}

function Globe({ p, on }: { p: P; on: boolean }) {
  return (
    <g className={`station globe ${on ? 'on' : ''}`} transform={`translate(${p.x},${p.y})`}>
      <ellipse cx={0} cy={2} rx={8} ry={3} fill="rgba(0,0,0,.25)" />
      <rect x={-1.2} y={-8} width={2.4} height={9} fill="#5b3a1e" />
      <path d="M-6,1 L6,1 L4,-1 L-4,-1Z" fill="#5b3a1e" />
      <circle cx={0} cy={-15} r={8} fill="#38bdf8" stroke="#0c4a6e" strokeWidth={1.4} />
      <g className="globe-land">
        <path d="M-5,-18 Q-2,-21 1,-18 Q2,-15 -1,-14 Q-4,-13 -5,-18Z" fill="#22c55e" />
        <path d="M2,-12 Q5,-13 5,-10 Q3,-8 1,-10Z" fill="#22c55e" />
      </g>
      <ellipse cx={0} cy={-15} rx={9.5} ry={10} fill="none" stroke="#b45309" strokeWidth={1.2} />
      {on && <circle className="st-glow" cx={0} cy={-15} r={16} />}
    </g>
  );
}

/** A connected app, drawn as a little tower; agents walk here to use it. */
function Tower({ p, conn, active, onClick }: { p: P; conn: Connector; active: boolean; onClick: () => void }) {
  const st = conn.status.state;
  return (
    <g className={`tower ${active ? 'on' : ''} ${st}`} transform={`translate(${p.x},${p.y})`} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <ellipse cx={0} cy={6} rx={30} ry={11} fill="rgba(0,0,0,.2)" />
      <polygon points="-24,0 0,12 24,0 0,-12" fill="#a8a29e" stroke="#44403c" strokeWidth={1.8} />
      <polygon points="-24,0 0,12 0,18 -24,6" fill="#78716c" stroke="#44403c" strokeWidth={1.5} />
      <polygon points="0,12 24,0 24,6 0,18" fill="#57534e" stroke="#44403c" strokeWidth={1.5} />
      <polygon points="-13,-2 0,5 0,-34 -13,-41" fill="#d6d3d1" stroke="#292524" strokeWidth={1.8} />
      <polygon points="0,5 13,-2 13,-41 0,-34" fill="#a8a29e" stroke="#292524" strokeWidth={1.8} />
      <polygon points="-17,-40 0,-31 17,-40 0,-66" fill={conn.color} stroke="#1f2937" strokeWidth={1.8} />
      <polygon points="0,-31 17,-40 0,-66" fill="rgba(0,0,0,.22)" />
      <circle cx={-6} cy={-20} r={8} fill="#fff" stroke="#292524" strokeWidth={1.5} />
      <text x={-6} y={-16.5} textAnchor="middle" fontSize={10}>{conn.icon}</text>
      {active && <circle className="tower-beam" cx={0} cy={-66} r={10} style={{ fill: conn.color }} />}
      <g transform="translate(0,28)">
        <rect x={-conn.name.length * 2.6 - 10} y={-7} width={conn.name.length * 5.2 + 20} height={14} rx={7} className="tower-label" />
        <circle cx={-conn.name.length * 2.6 - 3} cy={0} r={2.6} className={`tower-dot ${st}`} />
        <text x={3} y={3.2} textAnchor="middle">{conn.name.length > 22 ? `${conn.name.slice(0, 21)}…` : conn.name}</text>
      </g>
    </g>
  );
}

/** A small map in walk mode: cabins, everyone, and you with the way you face. */
function Minimap({ rooms, teams, agents, sims, player }: { rooms: Record<string, Room>; teams: Record<TeamId, Team>; agents: Agent[]; sims: { current: Record<string, Sim> }; player: { current: PlayerState } }) {
  const p = player.current;
  const px = p.x;
  const py = p.z / 2;
  const go = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * VW;
    const y = ((e.clientY - r.top) / r.height) * VH;
    player.current.target = [x, y * 2];
  };
  return (
    <svg className="coc-hud minimap" viewBox={`0 0 ${VW} ${VH}`} onClick={go}>
      <ellipse cx={HALL.x} cy={HALL.y} rx={772} ry={500} className="mm-ring" />
      <ellipse cx={HALL.x} cy={HALL.y} rx={PLAZA.rx} ry={PLAZA.ry} className="mm-plaza" />
      <circle cx={HALL.x} cy={HALL.y} r={60} className="mm-hq" />
      {Object.values(rooms).map((r) => (
        <polygon key={r.id} points={`${r.c.x},${r.c.y - H} ${r.c.x + W},${r.c.y} ${r.c.x},${r.c.y + H} ${r.c.x - W},${r.c.y}`} style={{ fill: teams[r.id]?.color }} className="mm-room" />
      ))}
      {agents.map((a) => {
        const s = sims.current[a.id];
        if (!s) return null;
        const busy = a.status === 'working' || a.status === 'thinking';
        return <circle key={a.id} cx={s.x} cy={s.y} r={busy ? 16 : 12} className={`mm-agent ${busy ? 'busy' : ''}`} />;
      })}
      <g transform={`translate(${px},${py}) rotate(${(-p.heading * 180) / Math.PI + 180})`}>
        <path d="M0,-34 L22,20 L0,8 L-22,20Z" className="mm-you" />
      </g>
    </svg>
  );
}

/** A toolbar button: icon only, with a tooltip that names it (and its key). */
function TB({ tip, k, on, onClick, children }: { tip: string; k?: string; on?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`tb-btn ${on ? 'on' : ''}`} onClick={onClick} aria-label={tip} aria-pressed={on} data-tip={k ? `${tip} · ${k}` : tip}>
      {children}
    </button>
  );
}

function Ico({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
