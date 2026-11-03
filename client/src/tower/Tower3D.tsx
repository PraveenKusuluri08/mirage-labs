import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Agent, Message, Mission, Team, TeamId } from '../types';
import { toolIcon } from '../layout';
import { Building, ElevatorCab } from './Building';
import { Scenery3D } from './Scenery3D';
import { ContactShadow, Person, type PersonState } from './Person';
import { AISLE_Z, CAFE_SPOTS, ELEV, FLOORS, LOBBY_SPOTS, PERSON_SCALE, SEATS, SEAT_Z, TOWER_H, at, floorY, type FloorKind } from './layout3d';
import './tower.css';

interface Props {
  agents: Agent[];
  teams: Record<TeamId, Team>;
  messages: Message[];
  activeMission: Mission | null;
  selectedId: string | null;
  night: boolean;
  onToggleNight: () => void;
  onSelect: (id: string | null) => void;
}

interface Waypoint { p: THREE.Vector3; ride?: boolean }

interface Actor {
  pos: THREE.Vector3;
  rotY: number;
  path: Waypoint[];
  resolve: (() => void) | null;
  person: MutableRefObject<PersonState>;
  riding: boolean;
  say?: string;
  walkLabel?: string;
  dest: THREE.Vector3 | null;
  /** Set while they are using a lobby seat. `work` looks like a laptop, `rest` is just sitting. */
  lounge?: 'work' | 'rest';
}

function inkOn(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  const y = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
  return y > 165 ? '#1c1917' : '#ffffff';
}

function Mark({ name, color, ink }: { name: FloorKind | 'follow' | 'tower'; color?: string; ink?: string }) {
  const fg = ink ?? (color ? inkOn(color) : 'currentColor');
  return (
    <span className={`fmark ${color ? '' : 'plain'}`} style={color ? { background: color, color: fg } : { color: fg }}>
      <Icon name={name} />
    </span>
  );
}

function Icon({ name }: { name: FloorKind | 'follow' | 'tower' }) {
  const common = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true as const };
  const stroke = { stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const paths: Record<string, ReactNode> = {
    follow: (
      <>
        <circle cx="12" cy="12" r="3.2" fill="currentColor" />
        <path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2" {...stroke} />
      </>
    ),
    tower: (
      <>
        <rect x="3" y="3" width="8" height="18" rx="1.4" fill="currentColor" />
        <rect x="13" y="8" width="8" height="13" rx="1.4" fill="currentColor" />
      </>
    ),
    lobby: (
      <>
        <path d="M5 21V5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V21" {...stroke} />
        <path d="M5 21h14" {...stroke} />
        <circle cx="15.2" cy="12.5" r="1.15" fill="currentColor" />
      </>
    ),
    quality: <path d="M4.5 12.5 9.2 17.2 19.5 6.5" {...stroke} />,
    execution: (
      <>
        <path d="M9 6 4 12l5 6" {...stroke} />
        <path d="M15 6l5 6-5 6" {...stroke} />
      </>
    ),
    servers: (
      <>
        <rect x="3.5" y="3.5" width="17" height="5" rx="1.3" {...stroke} />
        <rect x="3.5" y="10.5" width="17" height="5" rx="1.3" {...stroke} />
        <rect x="3.5" y="17.5" width="17" height="3.2" rx="1.2" fill="currentColor" />
        <circle cx="7" cy="6" r="0.9" fill="currentColor" />
        <circle cx="7" cy="13" r="0.9" fill="currentColor" />
      </>
    ),
    design: <path d="M14.2 3.8 20.2 9.8 9.5 20.5H3.5v-6L14.2 3.8z" fill="currentColor" />,
    research: (
      <>
        <circle cx="10.2" cy="10.2" r="6" {...stroke} />
        <path d="M14.8 14.8 20.5 20.5" {...stroke} />
      </>
    ),
    cafe: (
      <>
        <path d="M5 8h11v6.2a4.2 4.2 0 0 1-4.2 4.2h-2.6A4.2 4.2 0 0 1 5 14.2V8z" fill="currentColor" />
        <path d="M16 9.2h2.1a2.6 2.6 0 0 1 0 5.2H16" {...stroke} />
      </>
    ),
    manager: (
      <>
        <rect x="3" y="8" width="18" height="12" rx="2" fill="currentColor" />
        <path d="M9 8V6.2A2.2 2.2 0 0 1 11.2 4h1.6A2.2 2.2 0 0 1 15 6.2V8" {...stroke} />
      </>
    ),
    leadership: <path d="M12 2.8 14.7 8.6l6.3.7-4.7 4.3 1.4 6.2L12 16.7 6.3 19.8l1.4-6.2L3 9.3l6.3-.7L12 2.8z" fill="currentColor" />,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

const WALK = 2.6;
const RIDE = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pickOne = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

const KIND_ICON: Record<Message['kind'], string> = {
  talk: '🗣️',
  question: '❓',
  request: '🙋', assignment: '📋', handoff: '📦', report: '📊', chat: '💬', review: '🖼️', approval: '✅',
  debate: '💬', proposal: '💡', hire: '🙋', note: '📝',
};

/** What the walker says while carrying a real hand-off, and what the other person answers. */
function carried(kind: Message['kind'], summary: string, toName: string) {
  const what = clip(summary, 52);
  if (kind === 'assignment') return `Bringing this to ${toName}: ${what}`;
  if (kind === 'handoff') return `Passing this to ${toName}: ${what}`;
  if (kind === 'report') return `Taking the result to ${toName}`;
  if (kind === 'request') return `Asking ${toName}: ${what}`;
  if (kind === 'chat') return what;
  return `Talking to ${toName}: ${what}`;
}
function answerFor(kind: Message['kind'], summary: string) {
  const what = clip(summary, 48);
  if (kind === 'assignment') return `I'll start on that. ${what}`;
  if (kind === 'handoff') return 'Got it. I will use this.';
  if (kind === 'report') return 'Thanks. I will say what that means.';
  if (kind === 'request') return 'I will look into that.';
  if (kind === 'chat') return 'Noted.';
  return 'Okay.';
}
const SMALL_TALK = [
  ['☕ Coffee later?', '😄 Always!'],
  ['🌵 Great view from up here', '🤩 Best office ever'],
  ['🧠 Any tips for the next task?', '💡 Keep it simple!'],
  ['🚗 Traffic was crazy today', '😂 Took the elevator, not the road'],
];

const seatPos = (id: string) => at(SEATS[id].floor, SEATS[id].x, SEATS[id].z ?? SEAT_Z);

interface End { floor: number; x: number; z: number; /** side step needed to get around a desk (0 for open spots) */ dx: number }

/** Path from one spot to another: step out beside the desk, walk the front aisle, ride the elevator between floors. */
function route(from: End, to: End): Waypoint[] {
  const pts: Waypoint[] = [];
  const cross = to.floor !== from.floor;
  const ox = from.x + (cross || to.x >= from.x ? 1 : -1) * from.dx;
  if (from.dx) pts.push({ p: at(from.floor, ox, from.z) });
  pts.push({ p: at(from.floor, ox, AISLE_Z) });
  if (cross) {
    pts.push({ p: at(from.floor, ELEV.doorX, AISLE_Z) });
    pts.push({ p: at(from.floor, ELEV.x, ELEV.z) });
    pts.push({ p: at(to.floor, ELEV.x, ELEV.z), ride: true });
    pts.push({ p: at(to.floor, ELEV.doorX, AISLE_Z) });
  }
  const ix = to.x + (cross || from.x >= to.x ? 1 : -1) * to.dx;
  pts.push({ p: at(to.floor, ix, AISLE_Z) });
  pts.push({ p: at(to.floor, ix, to.z) });
  if (to.dx) pts.push({ p: at(to.floor, to.x, to.z) });
  return pts;
}

const homeEnd = (id: string): End => ({ floor: SEATS[id].floor, x: SEATS[id].x, z: SEATS[id].z ?? SEAT_Z, dx: SEATS[id].reach });

function bubbleFor(a: Agent, actor: Actor | undefined) {
  if (!actor) return undefined;
  if (actor.say) return actor.say;
  if (actor.person.current.pose !== 'seated') return actor.walkLabel;
  if (a.status === 'working') return `${toolIcon(a.activityTool)} ${a.activity || 'Working…'}`;
  if (a.status === 'thinking') return `💭 ${a.activity || 'Thinking…'}`;
  if (a.status === 'queued') return '⏳ Waiting for a free slot';
  return undefined;
}

function ActorView({
  agent, actor, color, selected, showLabels, onSelect, maxY,
}: { agent: Agent; actor: Actor; color: string; selected: boolean; showLabels: boolean; onSelect: (id: string) => void; tick: number; maxY: number | null }) {
  const group = useRef<THREE.Group>(null!);
  const cab = useRef<THREE.Group>(null!);
  const beacon = useRef<THREE.Mesh>(null!);
  const ring = useRef<THREE.Mesh>(null!);

  useFrame((_, dt) => {
    const a = actor;
    const next = a.path[0];
    if (next) {
      const speed = next.ride ? RIDE : WALK;
      const dir = next.p.clone().sub(a.pos);
      const dist = dir.length();
      const step = speed * Math.min(dt, 0.05);
      a.riding = Boolean(next.ride);
      if (!next.ride && Math.hypot(dir.x, dir.z) > 0.01) a.rotY = Math.atan2(dir.x, dir.z);
      if (dist <= step) {
        a.pos.copy(next.p);
        a.path.shift();
        if (!a.path.length) {
          a.riding = false;
          const r = a.resolve;
          a.resolve = null;
          r?.();
        }
      } else {
        a.pos.addScaledVector(dir, step / dist);
      }
      if (a.person.current.pose !== 'seated') a.person.current.pose = a.riding ? 'riding' : 'walking';
    }
    group.current.position.copy(a.pos);
    const cur = group.current.rotation.y;
    let diff = a.rotY - cur;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    group.current.rotation.y = cur + diff * Math.min(1, dt * 10);
    cab.current.visible = a.riding;
    const busy = agent.status === 'working' || agent.status === 'thinking' || agent.status === 'queued';
    beacon.current.visible = busy;
    beacon.current.rotation.y += dt * 2.5;
    beacon.current.position.y = 2.6 + Math.sin(performance.now() / 300) * 0.06;
    ring.current.visible = selected;
    group.current.visible = maxY == null || a.pos.y <= maxY;
  });

  const bubble = bubbleFor(agent, actor);
  const onVisibleFloor = maxY == null || Math.abs(actor.pos.y - (maxY - 1)) < 1.2;
  const moving = actor.person.current.pose === 'walking' || actor.person.current.pose === 'riding';
  const live = agent.status === 'working' || agent.status === 'thinking';
  const showBubble = onVisibleFloor && Boolean(bubble) && (showLabels || selected || Boolean(actor.say) || moving || live);
  const beaconColor = agent.status === 'working' ? '#f97316' : agent.status === 'thinking' ? '#a855f7' : '#eab308';

  return (
    <>
    <TripGuide actor={actor} color={color} maxY={maxY} />
    <group
      ref={group}
      onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }}
      onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => (document.body.style.cursor = '')}
    >
      <group ref={cab} visible={false}>
        <ElevatorCab />
      </group>
      <ContactShadow r={0.62} opacity={0.3} />
      <group scale={PERSON_SCALE}>
        <Person look={agent.look} state={actor.person} />
      </group>
      <mesh ref={beacon} position={[0, 2.6, 0]}>
        <octahedronGeometry args={[0.13]} />
        <meshStandardMaterial color={beaconColor} emissive={beaconColor} emissiveIntensity={2} toneMapped={false} />
      </mesh>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <ringGeometry args={[0.72, 0.88, 40]} />
        <meshBasicMaterial color="#fbbf24" toneMapped={false} />
      </mesh>
      {onVisibleFloor && (showLabels || selected || moving || live) && (
        <Html position={[0, -0.1, 0.75]} center distanceFactor={11} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <div className={`tag3d ${selected ? 'sel' : ''}`} style={{ borderColor: color }}>{agent.name}</div>
        </Html>
      )}
      {showBubble && (
        <Html position={[0, 3.0, 0]} center distanceFactor={11} zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
          <div className={`bubble3d ${selected || actor.say ? 'hl' : ''}`}>{clip(bubble!, selected ? 46 : 30)}</div>
        </Html>
      )}
    </group>
    </>
  );
}

/** A glowing path on the floor from a walking person to where they're headed, plus a pulsing target ring. */
function TripGuide({ actor, color, maxY }: { actor: Actor; color: string; maxY: number | null }) {
  const path = useRef<THREE.Mesh>(null!);
  const target = useRef<THREE.Mesh>(null!);
  useFrame(() => {
    const d = actor.dest;
    const active = Boolean(d) && actor.person.current.pose !== 'seated' && actor.person.current.pose !== 'standing';
    const destVisible = Boolean(d) && (maxY == null || d!.y <= maxY);
    target.current.visible = active && destVisible;
    path.current.visible = false;
    if (!active || !d) return;
    target.current.position.set(d.x, d.y + 0.04, d.z);
    const s = 1 + Math.sin(performance.now() / 200) * 0.15;
    target.current.scale.set(s, s, s);
    if (Math.abs(d.y - actor.pos.y) < 0.3 && destVisible) {
      const dx = d.x - actor.pos.x;
      const dz = d.z - actor.pos.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.3) {
        path.current.visible = true;
        path.current.position.set((d.x + actor.pos.x) / 2, d.y + 0.035, (d.z + actor.pos.z) / 2);
        path.current.rotation.set(-Math.PI / 2, 0, -Math.atan2(dz, dx));
        path.current.scale.set(len, 1, 1);
      }
    }
  });
  return (
    <>
      <mesh ref={path} visible={false}>
        <planeGeometry args={[1, 0.14]} />
        <meshBasicMaterial color={color} transparent opacity={0.75} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh ref={target} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.35, 0.55, 32]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} toneMapped={false} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}

interface CamGoal { pos: THREE.Vector3; target: THREE.Vector3 }

function CameraRig({ goal, controls, aspect, onResize }: {
  goal: MutableRefObject<CamGoal | null>; controls: MutableRefObject<OrbitControlsImpl | null>; aspect: MutableRefObject<number>; onResize: () => void;
}) {
  const { camera, size } = useThree();
  aspect.current = size.width / Math.max(1, size.height);
  useEffect(onResize, [size.width, size.height, onResize]);
  useFrame((_, dt) => {
    const g = goal.current;
    const c = controls.current;
    if (!g || !c) return;
    const k = 1 - Math.exp(-dt * 3.2);
    camera.position.lerp(g.pos, k);
    c.target.lerp(g.target, k);
    c.update();
    if (camera.position.distanceTo(g.pos) < 0.05 && c.target.distanceTo(g.target) < 0.05) goal.current = null;
  });
  return null;
}

const FOV = 42;
const TAN = Math.tan(((FOV / 2) * Math.PI) / 180);
/** Camera distance so a box of the given half-width / half-height fits the viewport. */
const fit = (halfW: number, halfH: number, aspect: number) => Math.max(halfH / TAN, halfW / (TAN * aspect));
/** From the front-right corner, only a little above the middle, so the tower has a real side and front. */
const TOWER_DIR = new THREE.Vector3(1.15, 0.32, 0.78).normalize();
/** Just outside the glass of one floor, looking in, not straight down. */
const FLOOR_DIR = new THREE.Vector3(0.7, 0.18, 1).normalize();
const towerView = (aspect: number): CamGoal => {
  const target = new THREE.Vector3(0.4, TOWER_H / 2 + 0.4, 0.2);
  return { pos: target.clone().addScaledVector(TOWER_DIR, fit(16, 18.5, aspect)), target };
};
const floorView = (i: number, aspect: number): CamGoal => {
  const target = new THREE.Vector3(-0.4, floorY(i) + 1.35, 0);
  return { pos: target.clone().addScaledVector(FLOOR_DIR, fit(8.2, 2.6, aspect)), target };
};

export default function Tower3D({ agents, teams, messages, activeMission, selectedId, night, onToggleNight, onSelect }: Props) {
  const actors = useRef<Record<string, Actor>>({});
  for (const a of agents) {
    if (!actors.current[a.id] && SEATS[a.id]) {
      actors.current[a.id] = {
        pos: seatPos(a.id),
        rotY: 0,
        path: [],
        resolve: null,
        riding: false,
        dest: null,
        person: { current: { pose: 'seated', typing: false, thinking: false, carry: false } },
      };
    }
  }
  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  const [focus, setFocus] = useState<number | null>(null);
  const goal = useRef<CamGoal | null>(null);
  const controls = useRef<OrbitControlsImpl | null>(null);
  const aspect = useRef(1.6);
  const queues = useRef<Record<string, Promise<void>>>({});
  const depth = useRef<Record<string, number>>({});
  const seen = useRef<Set<string> | null>(null);
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const chatted = useRef<Record<string, number>>({});

  // keep typing / thinking flags in sync with agent status
  for (const a of agents) {
    const act = actors.current[a.id];
    if (!act) continue;
    const seated = act.person.current.pose === 'seated';
    const inLobby = act.lounge && Math.abs(act.pos.y - floorY(0)) < 0.8 && seated;
    act.person.current.typing = inLobby ? act.lounge === 'work' : seated && a.status === 'working';
    act.person.current.thinking = inLobby ? false : seated && a.status === 'thinking';
  }

  const userMoved = useRef(false);
  const goTo = useCallback((i: number | null) => {
    userMoved.current = false;
    setFocus(i);
    goal.current = i == null ? towerView(aspect.current) : floorView(i, aspect.current);
  }, []);

  const [follow, setFollow] = useState(true);
  const followRef = useRef(follow);
  followRef.current = follow;
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const lastSwitch = useRef(0);
  const pendingFloor = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followTo = useCallback((i: number) => {
    if (!followRef.current) return;
    if (pendingFloor.current) clearTimeout(pendingFloor.current);
    const wait = Math.max(0, 2500 - (Date.now() - lastSwitch.current));
    pendingFloor.current = setTimeout(() => {
      pendingFloor.current = null;
      if (!followRef.current || focusRef.current === i) return;
      lastSwitch.current = Date.now();
      goTo(i);
    }, wait);
  }, [goTo]);
  const manual = useCallback((i: number | null) => {
    setFollow(false);
    goTo(i);
  }, [goTo]);

  const refit = useCallback(() => {
    if (!userMoved.current) goal.current = focusRef.current == null ? towerView(aspect.current) : floorView(focusRef.current, aspect.current);
  }, []);

  useEffect(() => {
    if (selectedId && SEATS[selectedId]) manual(SEATS[selectedId].floor);
  }, [selectedId, manual]);

  const travel = useCallback((id: string, path: Waypoint[]) => new Promise<void>((resolve) => {
    const a = actors.current[id];
    a.path = path;
    a.resolve = resolve;
  }), []);

  const say = useCallback((id: string, text?: string) => {
    const a = actors.current[id];
    if (a) {
      a.say = text;
      bump();
    }
  }, [bump]);

  const trip = useCallback(async (
    id: string,
    dest: { floor: number; x: number; z: number; face?: number; sit?: boolean },
    label: string,
    carry: boolean,
    reply?: { to: string; text: string },
    linger = 2000,
    walkLabel?: string,
    follow = false,
  ) => {
    const a = actors.current[id];
    const home = SEATS[id];
    if (follow) followTo(home.floor);
    a.person.current.pose = 'walking';
    a.person.current.carry = carry;
    a.walkLabel = walkLabel;
    a.dest = at(dest.floor, dest.x, dest.z);
    bump();
    const destEnd: End = { floor: dest.floor, x: dest.x, z: dest.z, dx: 0 };
    const out = route(homeEnd(id), destEnd);
    if (follow && dest.floor !== home.floor) {
      const remainingAtRide = out.length - out.findIndex((w) => w.ride);
      void travel(id, out);
      const waitRide = () => new Promise<void>((r) => {
        const check = () => (a.path.length <= remainingAtRide ? r() : setTimeout(check, 100));
        check();
      });
      await waitRide();
      followTo(dest.floor);
      await new Promise<void>((r) => {
        const check = () => (!a.path.length ? r() : setTimeout(check, 100));
        check();
      });
    } else {
      await travel(id, out);
    }
    a.walkLabel = undefined;
    a.dest = null;
    a.person.current.pose = dest.sit ? 'seated' : 'standing';
    if (typeof dest.face === 'number') a.rotY = dest.face;
    else if (reply && SEATS[reply.to]) a.rotY = Math.atan2(SEATS[reply.to].x - a.pos.x, SEAT_Z - a.pos.z);
    say(id, label);
    if (reply) {
      await sleep(900);
      say(reply.to, reply.text);
      await sleep(Math.max(1000, linger - 900));
      say(reply.to, undefined);
    } else {
      await sleep(linger);
    }
    say(id, undefined);
    a.person.current.carry = false;
    a.person.current.pose = 'walking';
    const back = route(destEnd, homeEnd(id));
    await travel(id, back);
    a.rotY = 0;
    a.person.current.pose = 'seated';
    bump();
  }, [travel, say, bump, followTo]);

  const flash = useCallback(async (id: string, text: string, ms = 2600) => {
    say(id, text);
    await sleep(ms);
    say(id, undefined);
  }, [say]);

  const enqueue = useCallback((id: string, job: () => Promise<void>) => {
    depth.current[id] = (depth.current[id] ?? 0) + 1;
    const run = async () => {
      try {
        await job();
      } finally {
        depth.current[id]--;
      }
    };
    queues.current[id] = (queues.current[id] ?? Promise.resolve()).then(run, run);
  }, []);

  const visitSpot = (from: string, to: string) => {
    const t = SEATS[to];
    const f = SEATS[from];
  const tz = t.z ?? SEAT_Z;
  const side = f.floor === t.floor && f.x < t.x ? -1 : 1;
  return { floor: t.floor, x: t.x + side * (t.reach + 0.15), z: tz + 0.3 };
  };

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(messages.map((m) => m.id));
      return;
    }
    for (const m of messages) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      const label = `${KIND_ICON[m.kind]} ${clip(m.summary, 70)}`;
      if (m.from === 'ceo') {
        const text = m.kind === 'approval' ? 'The CEO approved it.' : m.to === 'maya' ? `New request: ${clip(m.summary, 90)}` : `Note from the CEO: ${clip(m.summary, 90)}`;
        if (SEATS[m.to]) enqueue(m.to, () => flash(m.to, text, 4200));
      } else if (m.to === 'ceo') {
        const text = m.kind === 'review' ? 'The design is ready for you to look at.' : `Finished. ${clip(m.summary, 90)}`;
        if (SEATS[m.from]) enqueue(m.from, () => flash(m.from, text, 4200));
      } else if (SEATS[m.from] && SEATS[m.to]) {
        const from = m.from;
        const toName = agentsRef.current.find((x) => x.id === m.to)?.name ?? m.to;
        const spoken = m.kind === 'chat' || m.kind === 'debate' || m.kind === 'hire' || m.kind === 'assignment' || m.kind === 'handoff' || m.kind === 'request';
        const reply = spoken ? undefined : { to: m.to, text: answerFor(m.kind, m.summary) };
        const linger = m.kind === 'chat' ? 3400 : 2200;
        if ((depth.current[from] ?? 0) > 2) enqueue(from, () => flash(from, label, linger));
        else enqueue(from, () => trip(from, visitSpot(from, m.to), label, m.kind !== 'request' && m.kind !== 'chat', reply, linger, carried(m.kind, m.summary, toName), true));
      }
    }
  }, [messages, enqueue, flash, trip]);

  // Free people sit in the lobby. A few still visit the café or a colleague.
  useEffect(() => {
    const taken = new Set<number>();
    const send = () => {
      const idle = agentsRef.current.filter((a) => {
        if (a.status !== 'idle' || a.id === 'samira') return false;
        if ((depth.current[a.id] ?? 0) !== 0) return false;
        const act = actors.current[a.id];
        return act?.person.current.pose === 'seated' && !act.lounge;
      });
      const lounging = agentsRef.current.filter((a) => actors.current[a.id]?.lounge).length;
      if (!idle.length || lounging >= 4) return;
      const a = pickOne(idle);
      const free = LOBBY_SPOTS.map((_, i) => i).filter((i) => !taken.has(i));
      if (free.length && (lounging < 2 || Math.random() < 0.72)) {
        const i = pickOne(free);
        taken.add(i);
        const spot = LOBBY_SPOTS[i];
        const work = Math.random() < 0.6;
        const line = work
          ? pickOne(['Working from the lobby', 'Catching up on notes', 'Reading with a coffee'])
          : pickOne(['Taking a quiet break', 'Sitting by the window', 'Relaxing downstairs']);
        enqueue(a.id, async () => {
          const act = actors.current[a.id];
          act.lounge = work ? 'work' : 'rest';
          try {
            await trip(a.id, { floor: spot.floor, x: spot.x, z: spot.z, face: spot.face, sit: true }, line, false, undefined, 14000 + Math.random() * 8000, 'Heading to the lobby');
          } finally {
            act.lounge = undefined;
            taken.delete(i);
          }
        });
        return;
      }
      const friends = idle.filter((x) => x.id !== a.id && SEATS[x.id].floor === SEATS[a.id].floor);
      if (friends.length && Math.random() < 0.45) {
        const f = pickOne(friends);
        const remembered = Date.now() - (chatted.current[a.id] ?? 0) > 90_000
          ? [...messagesRef.current].reverse().find((m) => m.kind === 'chat' && m.from !== 'ceo' && m.to !== 'ceo' && (m.from === a.id || m.to === a.id))
          : undefined;
        if (remembered) {
          chatted.current[a.id] = Date.now();
          const listener = friends.find((x) => x.id === (remembered.from === a.id ? remembered.to : remembered.from)) ?? f;
          enqueue(a.id, () => trip(a.id, visitSpot(a.id, listener.id), `💬 ${clip(remembered.summary, 80)}`, false, undefined, 3200, clip(remembered.summary, 52)));
        } else {
          const [line, answer] = pickOne(SMALL_TALK);
          enqueue(a.id, () => trip(a.id, visitSpot(a.id, f.id), line, false, { to: f.id, text: answer }, 2400, `💬 → ${f.name}`));
        }
      } else {
        const spot = pickOne(CAFE_SPOTS);
        enqueue(a.id, () => trip(a.id, spot, pickOne(['Coffee break', 'Snack time', 'Enjoying the view']), false, undefined, 2600, 'Heading to the café'));
      }
    };
    const first = setTimeout(send, 1200);
    const timer = setInterval(send, 7000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [enqueue, trip]);

  const prevStatus = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const a of agents) {
      const was = prevStatus.current[a.id];
      prevStatus.current[a.id] = a.status;
      if (was && was !== a.status && (a.status === 'working' || a.status === 'thinking') && SEATS[a.id]) followTo(SEATS[a.id].floor);
    }
  }, [agents, followTo]);

  const busyByFloor = useMemo(() => {
    const out: Record<number, number> = {};
    for (const a of agents) {
      if (SEATS[a.id] && (a.status === 'working' || a.status === 'thinking')) out[SEATS[a.id].floor] = (out[SEATS[a.id].floor] ?? 0) + 1;
    }
    return out;
  }, [agents]);

  return (
    <div className="tower">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [48, 22, 36], fov: FOV, near: 0.4, far: 1500 }}
        onCreated={({ gl }) => { gl.toneMappingExposure = 1.08; }}
        onPointerMissed={() => onSelect(null)}
      >
        <Scenery3D night={night} onToggleNight={onToggleNight} />
        <Building maxFloor={FLOORS.length} focus={focus} agents={agents} teams={teams} activeMission={activeMission} night={night} />
        {agents.map((a) => {
          const actor = actors.current[a.id];
          if (!actor) return null;
          return (
            <ActorView
              key={a.id}
              agent={a}
              actor={actor}
              color={teams[a.team].color}
              selected={a.id === selectedId}
              showLabels={focus != null && Math.abs(actor.pos.y - floorY(focus)) < 1.2}
              onSelect={onSelect}
              tick={tick}
              maxY={null}
            />
          );
        })}
        <OrbitControls
          ref={controls as never}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          minDistance={4}
          maxDistance={220}
          minPolarAngle={0.15}
          maxPolarAngle={Math.PI / 2 - 0.02}
          onStart={() => {
            goal.current = null;
            userMoved.current = true;
            setFollow(false);
          }}
        />
        <CameraRig goal={goal} controls={controls} aspect={aspect} onResize={refit} />
      </Canvas>

      <div className="floor-nav">
        <button className={`follow ${follow ? 'on' : ''}`} onClick={() => setFollow((f) => !f)} title="Camera flies to wherever work is happening">
          <Mark name="follow" />
          {follow ? 'Following the action' : 'Follow the action'}
        </button>
        <button className={focus == null ? 'on' : ''} onClick={() => manual(null)}>
          <Mark name="tower" ink="#e2e8f0" />
          <span className="fn">Whole tower</span>
        </button>
        {[...FLOORS].reverse().map((f) => (
          <button key={f.index} className={focus === f.index ? 'on' : ''} onClick={() => manual(f.index)}>
            <Mark name={f.kind} color={f.color} />
            <span className="fl">{f.label}</span>
            <span className="fn">{f.name}</span>
            {busyByFloor[f.index] ? <span className="fb">{busyByFloor[f.index]}</span> : null}
          </button>
        ))}
      </div>
      <div className="tower-hint">Drag to look around the building · scroll to zoom · click a person · click the {night ? 'moon' : 'sun'} for {night ? 'day' : 'night'}</div>
    </div>
  );
}
