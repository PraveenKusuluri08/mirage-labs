import type { Agent, Mission, Team, TeamId } from '../types';
import { DESK_Z, FLOOR_H, PLATE, SEATS, SEAT_Z, floorY } from './layout3d';
import {
  Armchair, B, Bookshelf, Bush, CoffeeTable, Cyl, FiddleLeaf, FloorLamp, Frame, HangingPlant, Mug, OfficeChair, Palmette, Printer, RB, RoundTable, Rug,
  SmallPlant, SnakePlant, Sofa, Sph, StatusScreen, Stool, TextPanel, WaterCooler, Whiteboard, WorkDesk, glow, mat,
} from './kit';
import { DataCenter } from './DataCenter';
import { ManagerOffice } from './ManagerOffice';
import { ExecutiveSuite } from './ExecutiveSuite';

export interface InteriorProps {
  maxFloor: number;
  agents: Agent[];
  teams: Record<TeamId, Team>;
  activeMission: Mission | null;
  night: boolean;
}

export interface FloorCtx extends InteriorProps {
  y: number;
  ceil: number;
  busy: (team: TeamId) => boolean;
  active: (id: string) => boolean;
}

const WALL_Z = PLATE.z0 + 0.03;

function Lobby({ y, ceil, agents }: FloorCtx) {
  const busyCount = agents.filter((a) => a.status === 'working' || a.status === 'thinking').length;
  const done = agents.reduce((n, a) => n + a.tasksDone.length, 0);
  return (
    <group>
      {/* reception */}
      <B p={[0, y + 1.6, WALL_Z + 0.02]} s={[5.2, 2.6, 0.06]} c="#c69c6d" r={0.6} />
      {Array.from({ length: 13 }, (_, i) => <B key={i} p={[-2.4 + i * 0.4, y + 1.6, WALL_Z + 0.07]} s={[0.12, 2.6, 0.04]} c="#b08254" r={0.6} />)}
      <TextPanel position={[0, y + 2.25, WALL_Z + 0.1]} size={[2.6, 0.42]} lines={['MIRAGE LABS']} bg="#1c1917" fg="#fde68a" />
      <RB p={[0, y + 0.55, -1.0]} s={[3.6, 1.1, 0.8]} c="#f8fafc" r={0.4} rad={0.08} cast />
      <RB p={[0, y + 1.13, -1.0]} s={[3.8, 0.06, 0.95]} c="#d6b98c" r={0.4} rad={0.03} />
      <B p={[0, y + 0.3, -0.59]} s={[3.4, 0.04, 0.01]} material={glow('#fbbf24')} />
      <OfficeChair p={[0, y, -1.55]} c="#f5f5f4" />
      <SmallPlant p={[1.4, y + 1.16, -1.0]} s={1.4} kind={1} />
      <Mug p={[-1.2, y + 1.16, -1.1]} />
      <StatusScreen p={[5.2, y + 1.75, WALL_Z + 0.02]} size={[2.4, 1.4]} title="MIRAGE LABS · LIVE" value={`${busyCount} working`} caption={`${agents.length} agents · ${done} tasks done`} series={[2, 3, 2, 4, 5, 4, 6, 7, 6, Math.max(8, busyCount + 6)]} accent="#f59e0b" />
      {/* lounge */}
      <Rug p={[-6, y, -1.8]} w={3.6} d={2.6} c="#e7dfd3" />
      <Sofa p={[-6, y, -2.9]} c="#cbd5e1" w={2.4} />
      <CoffeeTable p={[-6, y, -1.6]} r={0.5} />
      <Armchair p={[-7.9, y, -1.6]} rot={Math.PI / 2} c="#d6c2a1" />
      <SmallPlant p={[-6, y + 0.42, -1.6]} kind={2} />
      {/* security gates */}
      {[0.6, 2.6].map((z) => <RB key={z} p={[5.6, y + 0.5, z]} s={[0.9, 1.0, 0.18]} c="#e2e8f0" r={0.3} m={0.3} rad={0.04} />)}
      {/* plants */}
      <FiddleLeaf p={[-8.4, y, -3.5]} s={1.2} />
      <FiddleLeaf p={[3.2, y, -3.4]} s={1.15} />
      <SnakePlant p={[-2.3, y, -0.5]} s={1.2} />
      <SnakePlant p={[2.3, y, -0.5]} s={1.2} />
      <Bush p={[-2.6, y, 3.6]} s={1.1} />
      <Bush p={[1.6, y, 3.6]} />
      <Palmette p={[4.4, y, 3.6]} s={1.2} />
      <HangingPlant p={[-4, ceil, 0.3]} />
      <HangingPlant p={[3.6, ceil, -1.4]} />
      {/* front waiting lounge */}
      <Rug p={[1.4, y, 3.35]} w={4.4} d={1.6} c="#d6c7b0" />
      <Sofa p={[0.2, y, 3.15]} c="#94a3b8" w={2.0} />
      <Armchair p={[2.6, y, 3.3]} rot={-0.4} c="#d6c2a1" />
      <CoffeeTable p={[1.5, y, 3.9]} r={0.32} />
      <Frame p={[-6.6, y + 1.85, PLATE.z0 + 0.05]} w={2.4} h={1.0} c="#1f2937" art={['#f59e0b', '#0ea5e9', '#14b8a6', '#f43f5e']} />
      <Bookshelf p={[7.2, y, PLATE.z0 + 0.22]} w={1.4} h={1.6} seed={14} />
    </group>
  );
}

function QualityDocs({ y, ceil, teams, busy }: FloorCtx) {
  const qa = busy('quality');
  return (
    <group>
      <Rug p={[-5, y, -1.35]} w={2.8} d={2.4} c="#f9a8d4" />
      <Rug p={[0, y, -1.35]} w={2.8} d={2.4} c="#86efac" />
      <Bookshelf p={[-7.3, y, PLATE.z0 + 0.22]} w={1.9} h={2.1} seed={4} />
      <Bookshelf p={[-5.2, y, PLATE.z0 + 0.22]} w={1.9} h={2.1} seed={9} binders />
      <Whiteboard p={[0, y + 1.75, WALL_Z]} w={2.2} h={1.1} seed={3} />
      <TextPanel position={[4.2, y + 2.0, WALL_Z]} size={[2.8, 1.15]} title="QA · TEST RESULTS" accent={teams.quality.color} lines={qa ? ['● Running checks…', 'Reviewing deliverable'] : ['✓ All checks green', 'Waiting for work']} bg="#ffffff" fg="#0f172a" frame="#1f2937" />
      {/* test bench */}
      <RB p={[4.2, y + 0.74, -3.3]} s={[2.8, 0.05, 0.75]} c="#f8fafc" r={0.4} rad={0.02} cast />
      {[-1.3, 1.3].map((x) => <B key={x} p={[4.2 + x, y + 0.36, -3.3]} s={[0.05, 0.72, 0.7]} c="#94a3b8" m={0.5} r={0.4} />)}
      {[-0.9, -0.5, -0.1].map((x, i) => <RB key={x} p={[4.2 + x, y + 0.79, -3.3]} s={[0.16, 0.02, 0.3]} c="#111827" r={0.3} rad={0.008} rot={[0, 0, 0]} material={i === 1 && qa ? glow('#22c55e') : undefined} />)}
      <RB p={[4.6, y + 0.9, -3.45]} s={[0.5, 0.34, 0.03]} c="#111827" r={0.3} rad={0.01} rot={[-0.2, 0, 0]} />
      <RB p={[5.2, y + 0.8, -3.25]} s={[0.4, 0.06, 0.3]} c="#64748b" r={0.3} rad={0.01} />
      <Sph p={[5.4, y + 0.86, -3.3]} s={[0.04, 0.04, 0.04]} material={glow(qa ? '#f59e0b' : '#22c55e')} lo />
      <Stool p={[3.9, y, -2.6]} c="#e5e7eb" />
      <Printer p={[6.3, y, -0.6]} rot={-Math.PI / 2} />
      <WaterCooler p={[6.7, y, -3.4]} />
      <RoundTable p={[3.4, y, 3.3]} r={0.55} chairs={3} start={Math.PI} />
      <FiddleLeaf p={[-8.3, y, 2.9]} s={1.1} />
      <SnakePlant p={[2.2, y, -3.55]} />
      <Bush p={[-2.6, y, 3.6]} s={0.9} />
      <HangingPlant p={[-2.5, ceil, 0.2]} />
      <HangingPlant p={[5.5, ceil, 3.4]} drop={0.6} />
    </group>
  );
}

function Execution({ y, ceil, agents, teams, busy }: FloorCtx) {
  const ex = busy('execution');
  const team = agents.filter((a) => a.team === 'execution');
  const done = team.reduce((n, a) => n + a.tasksDone.length, 0);
  const series = [1, 2, 2, 3, 3, 5, 4, 6, 7, 8 + done];
  return (
    <group>
      <Rug p={[-2.5, y, -1.35]} w={8.8} d={2.4} c="#fdba74" />
      <Whiteboard p={[-2.5, y + 1.8, WALL_Z]} w={3.6} h={1.25} columns={['TO DO', 'DOING', 'DONE']} seed={7} />
      <StatusScreen p={[4.0, y + 1.85, WALL_Z]} size={[2.6, 1.55]} value={`${done} tasks`} caption={ex ? 'Sprint in progress' : 'Ready to build'} series={series} accent={teams.execution.color} />
      <RoundTable p={[3.8, y, -1.4]} r={0.6} chairs={4} start={Math.PI / 4} />
      <SmallPlant p={[3.8, y + 0.75, -1.4]} kind={0} />
      <Printer p={[6.3, y, -0.6]} rot={-Math.PI / 2} />
      <WaterCooler p={[6.7, y, -3.4]} />
      <FiddleLeaf p={[-8.3, y, -3.4]} s={1.15} />
      <SnakePlant p={[1.9, y, -3.55]} />
      <Bush p={[-8.3, y, 2.8]} />
      <Sofa p={[0.4, y, 3.3]} c="#e2e8f0" w={2.2} />
      <Bush p={[-1.5, y, 3.6]} s={0.8} />
      <Palmette p={[3.4, y, 3.5]} />
      <HangingPlant p={[-4, ceil, 0.1]} />
      <HangingPlant p={[1.6, ceil, 0.1]} drop={0.6} />
    </group>
  );
}

function Design({ y, ceil, teams, activeMission }: FloorCtx) {
  const bp = activeMission?.blueprint;
  return (
    <group>
      <Rug p={[-3.5, y, -1.35]} w={5.8} d={2.4} c="#5eead4" />
      <Whiteboard p={[-3.5, y + 1.8, WALL_Z]} w={2.8} h={1.2} seed={12} />
      <TextPanel
        position={[3.6, y + 1.9, WALL_Z]}
        size={[4.0, 1.75]}
        title={bp ? `BLUEPRINT v${bp.version}` : 'BLUEPRINT WALL'}
        accent={teams.design.color}
        lines={bp ? [bp.title, `${bp.kind.replace('_', ' ')} · ${bp.pages.length} pages · ${bp.architecture.length} parts`] : ['No blueprint yet', 'Websites & AI agents get planned here']}
        bg="#0b2a3a"
        fg="#e0f2fe"
        frame="#1f2937"
      />
      {/* drafting table */}
      <group position={[1.4, y, -1.1]}>
        <mesh position={[0, 0.98, 0]} rotation={[-0.55, 0, 0]} scale={[1.5, 0.04, 1.0]} castShadow>
          <boxGeometry />
          <meshStandardMaterial color="#f8fafc" roughness={0.5} />
        </mesh>
        <mesh position={[0, 1.005, 0.01]} rotation={[-0.55, 0, 0]} scale={[1.2, 0.01, 0.75]}>
          <boxGeometry />
          <meshStandardMaterial color="#bae6fd" roughness={0.6} />
        </mesh>
        {[-0.6, 0.6].map((x) => <B key={x} p={[x, 0.45, 0]} s={[0.05, 0.9, 0.6]} c="#475569" m={0.5} r={0.4} />)}
        <Stool p={[0, 0, -0.85]} c="#14b8a6" />
      </group>
      <Bookshelf p={[6.4, y, PLATE.z0 + 0.22]} w={1.5} h={1.7} seed={6} />
      <Palmette p={[-8.3, y, -3.3]} s={1.2} />
      <FiddleLeaf p={[-8.3, y, 2.9]} />
      <SnakePlant p={[0.6, y, -3.5]} />
      {/* bean bags */}
      <Sph p={[2.6, y + 0.22, 3.4]} s={[0.8, 0.45, 0.8]} c="#f472b6" r={0.9} cast />
      <Sph p={[3.8, y + 0.22, 3.6]} s={[0.8, 0.45, 0.8]} c="#fbbf24" r={0.9} cast />
      <Bush p={[5, y, 3.6]} s={0.9} />
      <Bush p={[-2.4, y, 3.6]} s={0.8} />
      <HangingPlant p={[-0.6, ceil, 0.1]} />
      <HangingPlant p={[4.8, ceil, -1.6]} drop={0.6} />
    </group>
  );
}

function Research({ y, ceil, teams, busy, night }: FloorCtx) {
  const rs = busy('research');
  return (
    <group>
      <Rug p={[-2, y, -1.35]} w={11.6} d={2.4} c="#7dd3fc" />
      <Bookshelf p={[-7.4, y, PLATE.z0 + 0.22]} w={2.2} h={2.4} seed={2} />
      <Bookshelf p={[-5.0, y, PLATE.z0 + 0.22]} w={2.2} h={2.4} seed={5} />
      <Whiteboard p={[-1.4, y + 1.8, WALL_Z]} w={2.8} h={1.25} seed={21} />
      <TextPanel position={[2.4, y + 1.95, WALL_Z]} size={[2.6, 1.1]} title="FINDINGS" accent={teams.research.color} lines={rs ? ['Searching sources…', 'Cross-checking facts'] : ['Library is quiet', 'Ask for deep research']} bg="#ffffff" fg="#0f172a" frame="#1f2937" />
      <Bookshelf p={[5.0, y, PLATE.z0 + 0.22]} w={1.8} h={2.0} seed={8} />
      {/* reading nook */}
      <Armchair p={[5.0, y, -1.6]} rot={-0.6} c="#93c5fd" />
      <FloorLamp p={[5.9, y, -2.4]} on={night} />
      <FiddleLeaf p={[6.8, y, -3.4]} s={1.1} />
      <SnakePlant p={[3.6, y, -3.5]} />
      <Bush p={[-8.3, y, 2.9]} />
      <RoundTable p={[3.6, y, 3.3]} r={0.55} chairs={3} start={Math.PI} />
      <Bush p={[-1.5, y, 3.6]} s={0.8} />
      <HangingPlant p={[-5, ceil, 0.1]} />
      <HangingPlant p={[0.5, ceil, 0.1]} drop={0.6} />
    </group>
  );
}

function Cafe({ y, ceil, night }: FloorCtx) {
  return (
    <group>
      {/* back bar */}
      <B p={[-4, y + 1.3, WALL_Z + 0.03]} s={[5.4, 2.4, 0.04]} c="#e7d3b8" r={0.7} />
      {[1.45, 1.95].map((h) => <B key={h} p={[-4, y + h, PLATE.z0 + 0.18]} s={[4.4, 0.04, 0.3]} c="#a16207" r={0.6} />)}
      {Array.from({ length: 10 }, (_, i) => <Cyl key={i} p={[-6 + i * 0.42, y + 1.53, PLATE.z0 + 0.18]} s={[0.12, 0.12, 0.12]} c={i % 3 ? '#f8fafc' : '#14b8a6'} lo />)}
      {[-5.6, -4.6, -3.4, -2.4].map((x, i) => <SmallPlant key={x} p={[x, y + 1.97, PLATE.z0 + 0.18]} kind={i} />)}
      <TextPanel position={[-4, y + 2.6, WALL_Z + 0.06]} size={[2.6, 0.5]} lines={['☕ SKY CAFÉ']} bg="#1c1917" fg="#fde68a" />
      <TextPanel position={[5.4, y + 2.6, WALL_Z + 0.06]} size={[3.4, 0.42]} lines={['PERSONAL ASSISTANTS']} bg="#1c1917" fg="#fda4af" />
      {/* counter */}
      <RB p={[-4, y + 0.53, -2.75]} s={[5, 1.06, 0.8]} c="#c69c6d" r={0.6} rad={0.04} cast />
      <RB p={[-4, y + 1.08, -2.75]} s={[5.2, 0.05, 0.92]} c="#f8fafc" r={0.25} rad={0.02} />
      <B p={[-4, y + 0.08, -2.3]} s={[4.8, 0.04, 0.01]} material={glow('#fbbf24')} />
      {/* espresso machine & cake dome */}
      <group position={[-5.8, y + 1.1, -2.85]}>
        <RB p={[0, 0.22, 0]} s={[0.7, 0.44, 0.45]} c="#d1d5db" m={0.7} r={0.25} rad={0.04} />
        <B p={[0, 0.46, 0]} s={[0.6, 0.04, 0.38]} c="#111827" />
        {[-0.18, 0.18].map((x) => <Cyl key={x} p={[x, 0.08, 0.26]} s={[0.06, 0.08, 0.06]} c="#111827" lo />)}
        <Sph p={[0.25, 0.32, 0.23]} s={[0.04, 0.04, 0.04]} material={glow('#22c55e')} lo />
      </group>
      <Cyl p={[-4.8, y + 1.24, -2.8]} s={[0.12, 0.28, 0.12]} c="#1f2937" />
      <group position={[-2.4, y + 1.1, -2.75]}>
        <Cyl p={[0, 0.02, 0]} s={[0.55, 0.03, 0.55]} c="#e7e5e4" />
        <Cyl p={[0, 0.1, 0]} s={[0.36, 0.14, 0.36]} c="#f9a8d4" />
        <Sph p={[0, 0.12, 0]} s={[0.52, 0.5, 0.52]} material={mat('#e0f2fe', 0.05, 0, { opacity: 0.35 })} />
      </group>
      <Mug p={[-3.6, y + 1.1, -2.6]} c="#14b8a6" />
      <Mug p={[-3.3, y + 1.1, -2.65]} />
      {[-6.1, -1.9].map((x) => <Stool key={x} p={[x, y, -1.95]} />)}
      {/* pendant lights over the counter */}
      {[-5.5, -4, -2.5].map((x) => (
        <group key={x} position={[x, ceil, -2.75]}>
          <Cyl p={[0, -0.4, 0]} s={[0.01, 0.8, 0.01]} c="#1f2937" lo />
          <Sph p={[0, -0.86, 0]} s={[0.24, 0.24, 0.24]} material={night ? glow('#ffd59a') : mat('#fef3c7', 0.4, 0, { e: '#ffd59a', ei: 0.6 })} />
        </group>
      ))}
      {/* tables */}
      <RoundTable p={[-0.4, y, -0.8]} r={0.45} chairs={2} start={Math.PI / 2} top="#e7c08e" chair="#f8fafc" />
      <SmallPlant p={[-0.4, y + 0.75, -0.8]} kind={0} />
      {/* lounge */}
      <Rug p={[-0.7, y, 3.4]} w={5.6} d={1.8} c="#ccfbf1" />
      <Sofa p={[-2.4, y, 3.15]} c="#0d9488" w={2.2} />
      <Sofa p={[1.0, y, 3.15]} c="#f59e0b" w={2.2} />
      <CoffeeTable p={[-0.7, y, 3.9]} r={0.38} />
      <Armchair p={[4.4, y, 3.3]} rot={-0.5} c="#e7e5e4" />
      {/* plants everywhere */}
      <Palmette p={[-8.3, y, -3.4]} s={1.3} />
      <FiddleLeaf p={[-8.3, y, 0.3]} s={1.1} />
      <FiddleLeaf p={[6.6, y, -3.3]} s={1.2} />
      <SnakePlant p={[0.2, y, -3.5]} s={1.1} />
      <Bush p={[2.4, y, -3.4]} />
      <Bush p={[5.6, y, 3.7]} s={0.9} />
      <Bush p={[-4.2, y, 3.5]} s={0.8} />
      {[[-6.4, 0.2], [-1.6, 0.2], [2.5, 0.2], [5.4, -1.8]].map(([x, z], i) => <HangingPlant key={i} p={[x, ceil, z]} drop={0.5 + (i % 2) * 0.25} />)}
    </group>
  );
}

const FLOOR_VIEWS: Partial<Record<number, (c: FloorCtx) => JSX.Element>> = {
  0: Lobby, 1: QualityDocs, 2: Execution, 3: DataCenter, 4: Design, 5: Research, 6: Cafe, 7: ManagerOffice, 8: ExecutiveSuite,
};

export function Interiors(props: InteriorProps) {
  const { agents, teams, maxFloor } = props;
  const busy = (team: TeamId) => agents.some((a) => a.team === team && (a.status === 'working' || a.status === 'thinking'));
  const active = (id: string) => agents.some((a) => a.id === id && (a.status === 'working' || a.status === 'thinking'));
  return (
    <group>
      {Object.entries(FLOOR_VIEWS).map(([k, View]) => {
        const i = Number(k);
        const y = floorY(i);
        const Floor = View!;
        return (
          <group key={k} visible={i <= maxFloor}>
            <Floor {...props} y={y} ceil={(i + 1) * FLOOR_H} busy={busy} active={active} />
          </group>
        );
      })}
      {agents.map((a) => {
        const seat = SEATS[a.id];
        if (!seat || seat.desk !== 'std') return null;
        return (
          <group key={a.id} visible={seat.floor <= maxFloor}>
            <WorkDesk x={seat.x} y={floorY(seat.floor)} z={DESK_Z} seatZ={SEAT_Z} active={active(a.id)} color={teams[a.team].color} />
          </group>
        );
      })}
    </group>
  );
}