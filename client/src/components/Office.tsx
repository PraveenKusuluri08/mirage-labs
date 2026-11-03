import { useCallback, useEffect, useRef, useState } from 'react';
import type { Agent, Message, Mission, Team, TeamId } from '../types';
import { COFFEE_SPOT, COOLER_SPOT, DESKS, VIEW, toolIcon } from '../layout';
import { Character, type Pose } from './Character';

interface Actor {
  x: number;
  y: number;
  pose: Pose;
  facing: 1 | -1;
  dur: number;
  carry: boolean;
  say?: string;
}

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SPEED = 170; // px per second
const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const KIND_ICON: Record<Message['kind'], string> = {
  talk: '🗣️',
  question: '❓',
  request: '🙋', assignment: '📋', handoff: '📦', report: '📊', chat: '💬', review: '🖼️', approval: '✅',
  debate: '💬', proposal: '💡', hire: '🙋', note: '📝',
};
const SMALL_TALK = [
  ['☕ Coffee break later?', '😄 Always!'],
  ['🌵 Did you see that tumbleweed?', '😂 Third one today!'],
  ['🌅 The sunset here is unreal', '🤩 Best office ever'],
  ['🧠 Any tips for the next task?', '💡 Keep it simple!'],
];
const pickOne = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

const CARS = [
  { lane: 0, color: '#ef4444', type: 'sedan', dur: 15, delay: -3 },
  { lane: 0, color: '#3b82f6', type: 'jeep', dur: 19, delay: -11 },
  { lane: 0, color: '#a855f7', type: 'bus', dur: 27, delay: -20 },
  { lane: 1, color: '#f59e0b', type: 'truck', dur: 23, delay: -6 },
  { lane: 1, color: '#10b981', type: 'sedan', dur: 17, delay: -13 },
  { lane: 1, color: '#f8fafc', type: 'jeep', dur: 21, delay: -1 },
] as const;

const STARS = Array.from({ length: 46 }, (_, i) => ({
  x: (i * 283) % VIEW.w,
  y: 12 + ((i * 97) % 200),
  r: 0.7 + ((i * 7) % 10) / 9,
  d: (i % 5) * 0.7,
}));

function initialActors(): Record<string, Actor> {
  return Object.fromEntries(
    Object.entries(DESKS).map(([id, d]) => [id, { x: d.x, y: d.y, pose: 'seated' as Pose, facing: 1 as const, dur: 0, carry: false }]),
  );
}

export function Office({ agents, teams, messages, activeMission, selectedId, night, onToggleNight, onSelect }: Props) {
  const [actors, setActors] = useState<Record<string, Actor>>(initialActors);
  const actorsRef = useRef(actors);
  actorsRef.current = actors;
  const queues = useRef<Record<string, Promise<void>>>({});
  const depth = useRef<Record<string, number>>({});
  const seen = useRef<Set<string> | null>(null);
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const chatted = useRef<Record<string, number>>({});

  const patch = useCallback((id: string, p: Partial<Actor>) => {
    setActors((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...p } } : prev));
  }, []);

  const moveTo = useCallback(async (id: string, x: number, y: number, pose: Pose, fixedDur?: number) => {
    const cur = actorsRef.current[id];
    const dist = Math.hypot(x - cur.x, y - cur.y);
    const dur = fixedDur ?? Math.max(0.3, dist / SPEED);
    patch(id, { x, y, pose, dur, facing: x >= cur.x ? 1 : -1 });
    await sleep(dur * 1000 + 40);
  }, [patch]);

  const flash = useCallback(async (id: string, text: string, ms = 2600) => {
    patch(id, { say: text });
    await sleep(ms);
    patch(id, { say: undefined });
  }, [patch]);

  /** Walk to a spot, say something (optionally get a reply), then walk back and sit down. */
  const walkTrip = useCallback(async (
    id: string,
    dest: { x: number; y: number },
    label: string,
    carry: boolean,
    reply?: { to: string; text: string },
    linger = 2000,
  ) => {
    const home = DESKS[id];
    const exit = { x: home.x + (dest.x >= home.x ? 64 : -64), y: home.y };
    await moveTo(id, exit.x, exit.y, 'walking', 0.4);
    patch(id, { carry });
    await moveTo(id, dest.x, dest.y, 'walking');
    patch(id, { pose: 'standing', say: label, facing: reply && DESKS[reply.to] ? (DESKS[reply.to].x >= dest.x ? 1 : -1) : actorsRef.current[id].facing });
    if (reply) {
      await sleep(900);
      patch(reply.to, { say: reply.text });
      await sleep(Math.max(1000, linger - 900));
      patch(reply.to, { say: undefined });
    } else {
      await sleep(linger);
    }
    patch(id, { say: undefined, carry: false });
    await moveTo(id, exit.x, exit.y, 'walking');
    await moveTo(id, home.x, home.y, 'walking', 0.4);
    patch(id, { pose: 'seated', dur: 0 });
  }, [moveTo, patch]);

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
    const target = DESKS[to];
    const side = DESKS[from].x <= target.x ? -1 : 1;
    return { x: target.x + side * 66, y: target.y + 6 };
  };

  // Turn hand-offs and chats into walks and conversations between desks.
  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(messages.map((m) => m.id));
      return;
    }
    for (const m of messages) {
      if (seen.current.has(m.id)) continue;
      seen.current.add(m.id);
      const label = `${KIND_ICON[m.kind]} ${clipText(m.summary, 70)}`;
      if (m.from === 'ceo') {
        const text = m.kind === 'approval' ? 'The CEO approved it.' : m.to === 'maya' ? `New request: ${clipText(m.summary, 90)}` : `Note from the CEO: ${clipText(m.summary, 90)}`;
        if (DESKS[m.to]) enqueue(m.to, () => flash(m.to, text, 4200));
      } else if (m.to === 'ceo') {
        const text = m.kind === 'review' ? 'The design is ready for you to look at.' : `Finished. ${clipText(m.summary, 90)}`;
        if (DESKS[m.from]) enqueue(m.from, () => flash(m.from, text, 4200));
      } else if (DESKS[m.from] && DESKS[m.to]) {
        const from = m.from;
        const spoken = m.kind === 'chat' || m.kind === 'debate' || m.kind === 'hire' || m.kind === 'assignment' || m.kind === 'handoff' || m.kind === 'request';
        const reply = spoken ? undefined : { to: m.to, text: m.kind === 'report' ? 'Thanks. I will say what that means.' : 'Okay.' };
        const linger = m.kind === 'chat' ? 3400 : 2200;
        if ((depth.current[from] ?? 0) > 2) enqueue(from, () => flash(from, label, linger));
        else enqueue(from, () => walkTrip(from, visitSpot(from, m.to), label, m.kind !== 'request' && m.kind !== 'chat', reply, linger));
      }
    }
  }, [messages, enqueue, flash, walkTrip]);

  // Idle staff wander for coffee, water or a quick chat with a colleague.
  useEffect(() => {
    const timer = setInterval(() => {
      if (agentsRef.current.some((a) => a.status !== 'idle')) return;
      const idle = agentsRef.current.filter(
        (a) => a.id !== 'samira' && (depth.current[a.id] ?? 0) === 0 && actorsRef.current[a.id]?.pose === 'seated',
      );
      if (!idle.length || Math.random() < 0.35) return;
      const a = pickOne(idle);
      const roll = Math.random();
      if (roll < 0.35 && idle.length > 1) {
        const friend = pickOne(idle.filter((x) => x.id !== a.id));
        const remembered = Date.now() - (chatted.current[a.id] ?? 0) > 90_000
          ? [...messagesRef.current].reverse().find((m) => m.kind === 'chat' && m.from !== 'ceo' && m.to !== 'ceo' && (m.from === a.id || m.to === a.id))
          : undefined;
        if (remembered) {
          chatted.current[a.id] = Date.now();
          const listenerId = remembered.from === a.id ? remembered.to : remembered.from;
          const listener = idle.find((x) => x.id === listenerId) ?? friend;
          enqueue(a.id, () => walkTrip(a.id, visitSpot(a.id, listener.id), `💬 ${clipText(remembered.summary, 80)}`, false, undefined, 3200));
        } else {
          const [line, answer] = pickOne(SMALL_TALK);
          enqueue(a.id, () => walkTrip(a.id, visitSpot(a.id, friend.id), line, false, { to: friend.id, text: answer }, 2400));
        }
      } else {
        const coffee = roll < 0.75;
        const spot = coffee ? COFFEE_SPOT : COOLER_SPOT;
        enqueue(a.id, () => walkTrip(a.id, { x: spot.x + (Math.random() * 30 - 15), y: spot.y }, coffee ? '☕ Coffee break' : '💧 Hydrating', false, undefined, 2400));
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [enqueue, walkTrip]);

  const boardLines = activeMission
    ? [...wrap(activeMission.prompt, 28, 2), activeMission.finalReport?.includes('DOCUMENT.md') ? 'Done · DOCUMENT.md' : activeMission.status.replaceAll('_', ' ')]
    : ['No mission yet.', 'Give the manager a task', 'from the command bar ↓'];
  const flow = activeMission?.plan?.assignments.map((a) => teams[a.team]?.name.split(' ')[0]).join(' → ');

  const bubbleFor = (a: Agent, act: Actor) => {
    if (act.say) return act.say;
    const atDesk = act.pose === 'seated' && act.x === DESKS[a.id].x;
    if (!atDesk) return undefined;
    if (a.status === 'working') return `${toolIcon(a.activityTool)} ${a.activity || 'Working…'}`;
    if (a.status === 'thinking') return `💭 ${a.activity || 'Thinking…'}`;
    if (a.status === 'queued') return '⏳ Waiting for a free slot';
    if (a.id === selectedId) return a.lastError ? '⚠️ Last task failed' : '😌 Free for work';
    return undefined;
  };

  return (
    <svg className={`office ${night ? 'night' : ''}`} viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} preserveAspectRatio="xMidYMid meet" onClick={() => onSelect(null)}>
      <Scenery night={night} />

      <Zone x={105} y={385} w={375} h={288} color={teams.research.color} label="RESEARCH LAB" />
      <Zone x={820} y={385} w={375} h={288} color={teams.execution.color} label="EXECUTION FLOOR" />
      <Zone x={495} y={412} w={310} h={142} color={teams.design.color} label="DESIGN STUDIO" />
      <Zone x={495} y={598} w={310} h={138} color={teams.quality.color} label="QUALITY · DOCS" />
      <Zone x={495} y={742} w={500} h={80} color={teams.assistant.color} label="PERSONAL ASSISTANTS" />
      <text x={180} y={760} className="zone-label small" fill={teams.reception?.color ?? '#d6b98c'}>LOBBY</text>
      <ellipse cx={650} cy={352} rx={135} ry={44} fill={teams.management.color} opacity={0.16} />
      <text x={650} y={402} className="zone-label" fill={teams.management.color}>MANAGER'S CORNER</text>
      <ellipse cx={201} cy={352} rx={150} ry={40} fill={teams.leadership.color} opacity={0.14} />
      <text x={201} y={382} className="zone-label small" fill={teams.leadership.color}>EXECUTIVE SUITE</text>
      <ellipse cx={1160} cy={352} rx={72} ry={38} fill={teams.infra.color} opacity={0.16} />
      <text x={1160} y={382} className="zone-label small" fill={teams.infra.color}>DATA CENTER</text>
      <ServerRack x={1102} y={273} color={teams.infra.color} />
      <ServerRack x={1196} y={273} color={teams.infra.color} />

      <Whiteboard lines={boardLines} flow={flow} status={activeMission?.status} />
      <CoffeeBar />
      <WaterCooler />

      {agents.map((a) => {
        const d = DESKS[a.id];
        if (!d) return null;
        const selected = a.id === selectedId;
        return (
          <g key={`desk-${a.id}`} className="desk" onClick={(e) => { e.stopPropagation(); onSelect(a.id); }}>
            {selected && <ellipse cx={d.x} cy={d.y + 20} rx={78} ry={30} className="select-ring" />}
            <rect x={d.x - 17} y={d.y - 50} width={34} height={46} rx={9} fill="#3f3f46" />
            <rect x={d.x - 14} y={d.y - 47} width={28} height={40} rx={7} fill="#52525b" />
            <path d={`M${d.x - 52},${d.y - 2} L${d.x + 52},${d.y - 2} L${d.x + 56},${d.y + 10} L${d.x - 56},${d.y + 10}Z`} fill="#c08552" />
            <rect x={d.x - 56} y={d.y + 10} width={112} height={26} fill="#8c5a32" />
            <rect x={d.x - 56} y={d.y + 10} width={112} height={3} fill="#6f4423" />
            <Laptop x={d.x - 34} y={d.y} active={a.status === 'working' || a.status === 'thinking'} color={teams[a.team].color} />
            <g transform={`translate(${d.x + 38},${d.y + 1})`}>
              <rect x={-4} y={-9} width={8} height={9} rx={1.5} fill="#f8fafc" />
              <path d="M4,-7 Q8,-6 4,-3" stroke="#f8fafc" strokeWidth={1.5} fill="none" />
            </g>
            <rect x={d.x - 34} y={d.y + 16} width={68} height={15} rx={3} fill="#fef3c7" />
            <circle cx={d.x - 26} cy={d.y + 23.5} r={3.4} className={`status-dot ${a.status}`} />
            <text x={d.x + 3} y={d.y + 27} className="nameplate">{a.name}</text>
          </g>
        );
      })}

      {agents.map((a) => {
        const act = actors[a.id];
        if (!act) return null;
        const atDesk = act.pose === 'seated' && act.x === DESKS[a.id].x;
        return (
          <g
            key={a.id}
            className={`actor ${a.id === selectedId ? 'selected' : ''}`}
            style={{ transform: `translate(${act.x}px, ${act.y}px)`, transitionDuration: `${act.dur}s` }}
            onClick={(e) => { e.stopPropagation(); onSelect(a.id); }}
          >
            <rect x={-22} y={act.pose === 'seated' ? -50 : -76} width={44} height={act.pose === 'seated' ? 52 : 78} fill="transparent" />
            <g style={{ transform: `scaleX(${act.facing})` }}>
              <Character look={a.look} pose={act.pose} typing={atDesk && a.status === 'working'} thinking={atDesk && a.status === 'thinking'} carrying={act.carry} />
            </g>
          </g>
        );
      })}

      <Road />
      <Cars />
      <Tumbleweed />

      {night && <NightLights agents={agents} teams={teams} />}
      {night && <Cars lightsOnly />}

      <g className="celestial" onClick={(e) => { e.stopPropagation(); onToggleNight(); }}>
        <title>{night ? 'Switch to day' : 'Switch to night'}</title>
        {night ? (
          <g>
            <circle cx={1160} cy={78} r={60} fill="rgba(226,232,240,.12)" />
            <circle cx={1160} cy={78} r={32} fill="#e2e8f0" />
            <circle cx={1150} cy={70} r={6} fill="#cbd5e1" />
            <circle cx={1170} cy={88} r={4.5} fill="#cbd5e1" />
            <circle cx={1166} cy={64} r={3} fill="#cbd5e1" />
          </g>
        ) : (
          <g>
            <circle cx={1160} cy={78} r={95} fill="url(#sunGlow)" className="sun-glow" />
            <g className="sun-rays">
              {Array.from({ length: 12 }, (_, i) => (
                <line key={i} x1={1160} y1={78 - 46} x2={1160} y2={78 - 58} stroke="#fde047" strokeWidth={3} strokeLinecap="round" transform={`rotate(${i * 30} 1160 78)`} />
              ))}
            </g>
            <circle cx={1160} cy={78} r={38} fill="#fde047" />
          </g>
        )}
        <circle cx={1160} cy={78} r={60} fill="transparent" />
      </g>

      {/* speech bubbles drawn last so night mode never dims them */}
      {agents.map((a) => {
        const act = actors[a.id];
        if (!act) return null;
        const bubble = bubbleFor(a, act);
        if (!bubble) return null;
        return (
          <g key={`b-${a.id}`} className="actor-bubble" style={{ transform: `translate(${act.x}px, ${act.y}px)`, transitionDuration: `${act.dur}s` }}>
            <Bubble text={bubble} y={act.pose === 'seated' ? -54 : -82} highlight={a.id === selectedId || Boolean(act.say)} />
          </g>
        );
      })}
    </svg>
  );
}

function wrap(text: string, width: number, maxLines: number) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = (line + ' ' + w).trim();
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) lines[maxLines - 1] = clipText(lines[maxLines - 1], width - 1) + '…';
  return lines.map((l) => clipText(l, width + 2));
}

function Bubble({ text, y, highlight }: { text: string; y: number; highlight: boolean }) {
  const t = clipText(text, highlight ? 40 : 28);
  const w = Math.max(40, t.length * 6.1 + 18);
  return (
    <g className={`bubble ${highlight ? 'hl' : ''}`} transform={`translate(0, ${y})`}>
      <rect x={-w / 2} y={-22} width={w} height={21} rx={9} />
      <path d="M-5,-1.5 L0,6 L5,-1.5Z" />
      <text x={0} y={-8}>{t}</text>
    </g>
  );
}

function Zone({ x, y, w, h, color, label }: { x: number; y: number; w: number; h: number; color: string; label: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={26} fill={color} opacity={0.13} />
      <rect x={x + 8} y={y + 8} width={w - 16} height={h - 16} rx={20} fill="none" stroke={color} strokeOpacity={0.3} strokeDasharray="6 6" />
      <text x={x + w / 2} y={y + h - 6} className="zone-label" fill={color}>{label}</text>
    </g>
  );
}

function Laptop({ x, y, active, color }: { x: number; y: number; active: boolean; color: string }) {
  return (
    <g>
      <path d={`M${x - 14},${y + 6} L${x + 14},${y + 6} L${x + 11},${y + 1} L${x - 11},${y + 1}Z`} fill="#9ca3af" />
      <rect x={x - 12} y={y - 18} width={24} height={19} rx={2} fill="#6b7280" />
      <circle cx={x} cy={y - 9} r={3} fill={active ? color : '#9ca3af'} className={active ? 'laptop-glow' : ''} />
      {active && <rect x={x - 13} y={y - 19} width={26} height={21} rx={3} fill="none" stroke={color} strokeOpacity={0.6} className="laptop-glow" />}
    </g>
  );
}

function Whiteboard({ lines, flow, status }: { lines: string[]; flow?: string; status?: string }) {
  return (
    <g>
      <line x1={344} y1={345} x2={337} y2={372} stroke="#57534e" strokeWidth={3} />
      <line x1={480} y1={345} x2={487} y2={372} stroke="#57534e" strokeWidth={3} />
      <rect x={330} y={262} width={164} height={86} rx={5} fill="#f8fafc" stroke="#a8a29e" strokeWidth={3} />
      <text x={412} y={278} className="wb-title">MISSION BOARD{status ? ` · ${status.replace('_', ' ')}` : ''}</text>
      {lines.map((l, i) => (
        <text key={i} x={338} y={296 + i * 13} className="wb-line">{l}</text>
      ))}
      {flow && <text x={338} y={340} className="wb-flow">{clipText(flow, 34)}</text>}
    </g>
  );
}

function CoffeeBar() {
  return (
    <g>
      <rect x={845} y={300} width={110} height={44} rx={4} fill="#78350f" />
      <rect x={841} y={296} width={118} height={8} rx={3} fill="#a16207" />
      <rect x={855} y={276} width={22} height={21} rx={3} fill="#27272a" />
      <rect x={860} y={284} width={8} height={6} fill="#f97316" className="laptop-glow" />
      {[893, 907, 921].map((x) => <rect key={x} x={x} y={288} width={8} height={9} rx={1.5} fill="#fafaf9" />)}
      <text x={900} y={328} className="sign">☕ OASIS CAFÉ</text>
    </g>
  );
}

function ServerRack({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g pointerEvents="none">
      <rect x={x} y={y} width={22} height={54} rx={3} fill="#1f2937" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <rect x={x + 3} y={y + 4 + i * 10} width={16} height={7} rx={1} fill="#374151" />
          <circle cx={x + 15} cy={y + 7.5 + i * 10} r={1.3} fill={color} className="laptop-glow" style={{ animationDelay: `${i * 0.3}s` }} />
        </g>
      ))}
    </g>
  );
}

function WaterCooler() {
  return (
    <g>
      <rect x={1063} y={300} width={24} height={42} rx={3} fill="#e5e7eb" />
      <rect x={1065} y={274} width={20} height={28} rx={8} fill="#7dd3fc" opacity={0.85} />
      <rect x={1069} y={316} width={5} height={4} fill="#3b82f6" />
    </g>
  );
}

function Cactus({ x, y, scale = 1, potted }: { x: number; y: number; scale?: number; potted?: boolean }) {
  return (
    <g transform={`translate(${x},${y}) scale(${scale})`}>
      <rect x={-8} y={-70} width={16} height={70} rx={8} fill="#4d7c0f" />
      <path d="M-8,-35 L-20,-35 Q-26,-35 -26,-42 L-26,-58" stroke="#4d7c0f" strokeWidth={11} fill="none" strokeLinecap="round" />
      <path d="M8,-25 L18,-25 Q24,-25 24,-32 L24,-50" stroke="#4d7c0f" strokeWidth={11} fill="none" strokeLinecap="round" />
      <line x1={-2} y1={-64} x2={-2} y2={-4} stroke="#65a30d" strokeWidth={2} />
      {potted && <path d="M-16,-4 L16,-4 L12,16 L-12,16Z" fill="#c2410c" />}
    </g>
  );
}

function Scenery({ night }: { night: boolean }) {
  return (
    <g pointerEvents="none">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.65" stopColor="#bae6fd" />
          <stop offset="1" stopColor="#fde68a" />
        </linearGradient>
        <linearGradient id="skyNight" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#020617" />
          <stop offset="0.6" stopColor="#1e1b4b" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
        <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#efe2cc" />
          <stop offset="1" stopColor="#e2cba6" />
        </linearGradient>
        <radialGradient id="sunGlow">
          <stop offset="0" stopColor="#fef08a" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fef08a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="lampGlow">
          <stop offset="0" stopColor="#fde68a" stopOpacity="0.75" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="beam" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fef9c3" stopOpacity="0.8" />
          <stop offset="1" stopColor="#fef9c3" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x={-1500} y={-1500} width={VIEW.w + 3000} height={1500} fill={night ? '#020617' : '#38bdf8'} />
      <rect x={-1500} y={0} width={VIEW.w + 3000} height={280} fill={night ? 'url(#skyNight)' : 'url(#sky)'} />
      <rect x={-1500} y={240} width={VIEW.w + 3000} height={1600} fill="#e9b672" />

      {!night && (
        <>
          <g className="cloud c1"><Cloud x={140} y={70} /></g>
          <g className="cloud c2"><Cloud x={560} y={45} s={0.7} /></g>
          <g className="birds">
            <path d="M300,110 q6,-6 12,0 q6,-6 12,0" stroke="#334155" strokeWidth={1.6} fill="none" />
            <path d="M330,96 q5,-5 10,0 q5,-5 10,0" stroke="#334155" strokeWidth={1.4} fill="none" />
          </g>
        </>
      )}

      <path d="M-200,215 L70,215 L90,172 L210,172 L232,215 L420,222 L470,186 L560,186 L590,222 L1500,214 L1500,280 L-200,280Z" fill="#d6865a" opacity={0.75} />
      <path d="M800,222 L840,180 L940,180 L975,222Z" fill="#c26d43" opacity={0.75} />
      <path d="M-200,240 Q160,205 340,236 T700,230 T1300,232 L1500,240 L1500,290 L-200,290Z" fill="#f3c98b" />
      <path d="M-200,262 Q220,236 470,258 T900,252 T1300,256 L1500,262 L1500,300 L-200,300Z" fill="#e9b672" />

      {/* distant highway */}
      <rect x={-200} y={249} width={1700} height={8} fill="#a8a29e" />
      <line x1={-200} y1={253} x2={1500} y2={253} stroke="#fef3c7" strokeWidth={0.8} strokeDasharray="8 8" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i} className={`far-car ${i % 2 ? 'rev' : ''}`} style={{ animationDelay: `${-i * 7}s`, animationDuration: `${26 + i * 5}s` }}>
          <rect x={0} y={i % 2 ? 249 : 252} width={9} height={4} rx={1.5} fill={['#ef4444', '#f8fafc', '#3b82f6', '#facc15'][i]} />
          {night && <circle cx={i % 2 ? 0 : 9} cy={i % 2 ? 251 : 254} r={1.6} fill="#fef08a" />}
        </g>
      ))}

      <Cactus x={46} y={262} scale={0.75} />
      <Cactus x={1260} y={258} scale={0.62} />
      <Cactus x={760} y={236} scale={0.3} />

      {/* open-air office deck */}
      <path d="M70,268 L1230,268 L1300,740 L1390,1300 L-90,1300 L0,740Z" fill="#e2cba6" />
      <path d="M70,268 L1230,268 L1300,740 L0,740Z" fill="url(#floor)" />
      <path d="M70,268 L1230,268 L1233,276 L67,276Z" fill="#c7a77a" />
      {Array.from({ length: 13 }, (_, i) => {
        const t = i / 12;
        return <line key={`v${i}`} x1={70 + t * 1160} y1={276} x2={t * 1300} y2={740} stroke="#d8c09a" strokeWidth={1} />;
      })}
      {[330, 400, 480, 570, 670].map((y) => (
        <line key={`h${y}`} x1={0} y1={y} x2={1300} y2={y} stroke="#d8c09a" strokeWidth={1} />
      ))}
      <Cactus x={40} y={705} scale={0.6} potted />
      <Cactus x={1262} y={705} scale={0.6} potted />
    </g>
  );
}

function Road() {
  return (
    <g pointerEvents="none">
      <rect x={-1500} y={740} width={VIEW.w + 3000} height={12} fill="#d6c3a1" />
      {Array.from({ length: 30 }, (_, i) => <line key={i} x1={i * 48} y1={740} x2={i * 48} y2={752} stroke="#bfa984" />)}
      <rect x={-1500} y={752} width={VIEW.w + 3000} height={84} fill="#3f3f46" />
      <rect x={-1500} y={755} width={VIEW.w + 3000} height={2} fill="#e5e7eb" opacity={0.7} />
      <rect x={-1500} y={831} width={VIEW.w + 3000} height={2} fill="#e5e7eb" opacity={0.7} />
      <line x1={-1500} y1={794} x2={VIEW.w + 1500} y2={794} stroke="#facc15" strokeWidth={3} strokeDasharray="26 20" />
      <g transform="translate(1140,748)">
        <rect x={-1.5} y={-34} width={3} height={34} fill="#57534e" />
        <rect x={-48} y={-50} width={96} height={18} rx={3} fill="#15803d" />
        <text x={0} y={-37} className="road-sign">MIRAGE LABS ↑</text>
      </g>
    </g>
  );
}

function CarShape({ type, color }: { type: string; color: string }) {
  const wheels = type === 'bus' ? [-44, 40] : type === 'truck' ? [-38, 8, 38] : [-20, 22];
  return (
    <g>
      {type === 'sedan' && (
        <>
          <path d="M-34,-8 L-34,-16 Q-30,-20 -20,-21 L-10,-31 Q-6,-34 4,-34 L14,-34 Q20,-33 24,-24 L32,-21 Q36,-19 36,-12 L36,-8Z" fill={color} />
          <path d="M-8,-29 L-2,-31.5 L4,-31.5 L4,-22 L-14,-22Z M8,-31.5 L13,-31.5 Q17,-30 20,-22 L8,-22Z" fill="#bae6fd" />
        </>
      )}
      {type === 'jeep' && (
        <>
          <path d="M-32,-8 L-32,-34 L14,-34 L22,-22 L34,-20 L34,-8Z" fill={color} />
          <path d="M-27,-30 L-6,-30 L-6,-22 L-27,-22Z M-2,-30 L12,-30 L17,-22 L-2,-22Z" fill="#bae6fd" />
          <rect x={-38} y={-26} width={6} height={12} rx={2} fill="#27272a" />
        </>
      )}
      {type === 'truck' && (
        <>
          <rect x={-56} y={-42} width={66} height={34} rx={2} fill="#f8fafc" />
          <text x={-23} y={-21} className="truck-text">CACTUS CO.</text>
          <path d="M12,-8 L12,-34 L32,-34 L44,-20 L48,-18 L48,-8Z" fill={color} />
          <path d="M17,-30 L30,-30 L39,-21 L17,-21Z" fill="#bae6fd" />
        </>
      )}
      {type === 'bus' && (
        <>
          <rect x={-62} y={-44} width={124} height={36} rx={6} fill={color} />
          {[-52, -34, -16, 2, 20, 38].map((x) => <rect key={x} x={x} y={-38} width={14} height={11} rx={2} fill="#bae6fd" />)}
          <rect x={-62} y={-22} width={124} height={3} fill="#fde68a" />
        </>
      )}
      {wheels.map((x) => (
        <g key={x} transform={`translate(${x},-6)`}>
          <circle r={7} fill="#18181b" />
          <g className="wheel"><circle r={3.2} fill="#a1a1aa" /><line x1={-3} y1={0} x2={3} y2={0} stroke="#52525b" strokeWidth={1.2} /></g>
        </g>
      ))}
      <rect x={type === 'bus' ? 59 : type === 'truck' ? 45 : 32} y={-17} width={4} height={4} rx={1} fill="#fde047" />
      <rect x={type === 'bus' ? -63 : type === 'truck' ? -57 : -35} y={-16} width={3} height={4} fill="#dc2626" />
    </g>
  );
}

function Cars({ lightsOnly }: { lightsOnly?: boolean }) {
  return (
    <g pointerEvents="none">
      {CARS.map((c, i) => {
        const front = c.type === 'bus' ? 63 : c.type === 'truck' ? 49 : 36;
        return (
          <g key={i} className={c.lane === 0 ? 'drive-r' : 'drive-l'} style={{ animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }}>
            <g transform={c.lane === 0 ? 'translate(0,786)' : 'translate(0,826) scale(-1,1)'}>
              {lightsOnly ? (
                <path d={`M${front},-15 L${front + 90},-34 L${front + 90},6Z`} fill="url(#beam)" />
              ) : (
                <CarShape type={c.type} color={c.color} />
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}

function NightLights({ agents, teams }: { agents: Agent[]; teams: Record<TeamId, Team> }) {
  return (
    <g pointerEvents="none">
      <rect x={-1500} y={-1500} width={VIEW.w + 3000} height={4000} fill="#0a1033" opacity={0.48} />
      {STARS.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" className="star" style={{ animationDelay: `${s.d}s` }} />
      ))}
      <path d="M70,270 Q360,292 650,270 Q940,292 1230,270" stroke="#44403c" strokeWidth={1.2} fill="none" />
      {Array.from({ length: 24 }, (_, i) => {
        const t = (i + 0.5) / 24;
        const x = 70 + t * 1160;
        const local = (t * 2) % 1;
        const y = 270 + 4 * 22 * local * (1 - local);
        return <circle key={i} cx={x} cy={y + 3} r={3} fill={['#fde68a', '#fca5a5', '#86efac', '#93c5fd'][i % 4]} className="bulb" style={{ animationDelay: `${(i % 4) * 0.4}s` }} />;
      })}
      {agents.map((a) => {
        const d = DESKS[a.id];
        if (!d) return null;
        const busy = a.status === 'working' || a.status === 'thinking';
        return (
          <g key={a.id}>
            <ellipse cx={d.x} cy={d.y - 6} rx={busy ? 80 : 58} ry={busy ? 48 : 34} fill="url(#lampGlow)" opacity={busy ? 0.75 : 0.35} />
            {busy && <circle cx={d.x - 34} cy={d.y - 9} r={5} fill={teams[a.team].color} className="laptop-glow" />}
          </g>
        );
      })}
      <ellipse cx={900} cy={318} rx={80} ry={30} fill="url(#lampGlow)" opacity={0.6} />
      <text x={900} y={328} className="sign glow">☕ OASIS CAFÉ</text>
      <ellipse cx={412} cy={305} rx={95} ry={50} fill="url(#lampGlow)" opacity={0.35} />
      <g transform="translate(1140,748)">
        <ellipse cx={0} cy={-40} rx={60} ry={20} fill="url(#lampGlow)" opacity={0.5} />
      </g>
    </g>
  );
}

function Cloud({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x},${y}) scale(${s})`} fill="#fff" opacity={0.85}>
      <ellipse cx={0} cy={0} rx={46} ry={16} />
      <ellipse cx={-22} cy={-8} rx={24} ry={16} />
      <ellipse cx={18} cy={-12} rx={28} ry={20} />
    </g>
  );
}

function Tumbleweed() {
  return (
    <g className="tumbleweed" pointerEvents="none">
      <g className="tw-spin">
        <circle r={13} fill="none" stroke="#a16207" strokeWidth={2} />
        <path d="M-10,-6 Q0,10 10,-6 M-8,8 Q0,-12 9,7 M-12,1 Q0,4 12,1" stroke="#a16207" strokeWidth={1.6} fill="none" />
      </g>
    </g>
  );
}
