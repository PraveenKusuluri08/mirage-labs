import * as THREE from 'three';
import type { FloorCtx } from './Interiors';
import { PLATE, SEATS, SEAT_Z, DESK_Z, FLOOR_H, SLAB } from './layout3d';
import {
  Armchair, B, Bookshelf, Bush, Cyl, DeskLamp, G, FiddleLeaf, FloorLamp, Monitor, Mug, OfficeChair, RB, RoundTable, Rug, SmallPlant, SnakePlant,
  Sph, TextPanel, WaterCooler, mat,
} from './kit';

const OAK = '#d4b083';
const OAK_DARK = '#b8915f';
const WALL_Z = PLATE.z0 + 0.03;
const PART_X = 3.2;

function wrapLines(text: string, width: number, max: number) {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) {
      out.push(line);
      line = w;
      if (out.length === max) return out;
    } else line = `${line} ${w}`.trim();
  }
  if (line && out.length < max) out.push(line);
  return out;
}

function Door({ z, y }: { z: number; y: number }) {
  return (
    <group position={[PLATE.x0 + 0.04, y, z]}>
      <B p={[0, 1.15, 0]} s={[0.06, 2.3, 1.12]} c="#8b6340" r={0.6} />
      <B p={[0.03, 1.1, 0]} s={[0.05, 2.18, 0.96]} c={OAK_DARK} r={0.55} />
      {[0.55, 1.65].map((h) => <B key={h} p={[0.06, h, 0]} s={[0.01, 0.75, 0.7]} c="#a98252" r={0.6} />)}
      <Cyl p={[0.1, 1.05, 0.36]} s={[0.04, 0.04, 0.04]} c="#1c1917" m={0.6} r={0.3} lo />
      <B p={[0.12, 1.05, 0.31]} s={[0.025, 0.025, 0.12]} c="#1c1917" m={0.6} r={0.3} />
    </group>
  );
}

function FloatingShelves({ y }: { y: number }) {
  const x = PLATE.x0 + 0.16;
  return (
    <group>
      {[1.45, 1.95].map((h, i) => (
        <group key={h}>
          <B p={[x, y + h, 1.3]} s={[0.26, 0.04, 1.3]} c={OAK} r={0.6} cast />
          <SmallPlant p={[x, y + h + 0.02, 0.85 + i * 0.25]} s={1.2} kind={i} />
          <SmallPlant p={[x, y + h + 0.02, 1.5 - i * 0.3]} s={0.9} kind={i + 1} />
          {[0, 1, 2].map((k) => <B key={k} p={[x, y + h + 0.13, 1.75 + k * 0.05]} s={[0.18, 0.22, 0.04]} c={['#e7e5e4', '#94a3b8', '#d6b98c'][k]} />)}
        </group>
      ))}
    </group>
  );
}

function LDesk({ y, active, color }: { y: number; active: boolean; color: string }) {
  const sx = SEATS.maya.x;
  return (
    <group position={[sx, y, 0]}>
      {/* main top + return */}
      <RB p={[0, 0.74, DESK_Z]} s={[2.4, 0.06, 0.8]} c={OAK} r={0.5} rad={0.02} cast />
      <RB p={[-1.5, 0.74, DESK_Z - 0.75]} s={[0.6, 0.06, 2.3]} c={OAK} r={0.5} rad={0.02} cast />
      <B p={[1.17, 0.36, DESK_Z]} s={[0.05, 0.72, 0.76]} c={OAK_DARK} r={0.6} />
      <B p={[0, 0.45, DESK_Z + 0.37]} s={[2.3, 0.5, 0.03]} c={OAK_DARK} r={0.6} />
      <RB p={[-1.5, 0.36, DESK_Z - 1.4]} s={[0.56, 0.7, 0.9]} c={OAK_DARK} r={0.6} rad={0.02} />
      {[0.18, 0.4, 0.6].map((h) => <B key={h} p={[-1.21, h, DESK_Z - 1.4]} s={[0.01, 0.005, 0.8]} c="#7c5a35" />)}
      {[0.6, 0.3].map((h) => <B key={`k${h}`} p={[-1.2, h, DESK_Z - 1.4]} s={[0.015, 0.02, 0.18]} c="#1c1917" />)}
      {/* dual monitors + webcam */}
      <Monitor p={[-0.36, 0.77, DESK_Z + 0.16]} active={active} color={color} rot={0.16} w={0.66} />
      <Monitor p={[0.36, 0.77, DESK_Z + 0.16]} active={active} color={color} rot={-0.16} w={0.66} />
      <RB p={[-0.36, 1.37, DESK_Z + 0.16]} s={[0.1, 0.05, 0.05]} c="#111827" rad={0.02} rot={[0, 0.16, 0]} />
      <Sph p={[-0.36, 1.37, DESK_Z + 0.135]} s={[0.025, 0.025, 0.01]} c="#3b82f6" lo />
      <B p={[0, 0.785, DESK_Z - 0.2]} s={[0.5, 0.02, 0.15]} c="#f8fafc" r={0.5} />
      <B p={[0.38, 0.782, DESK_Z - 0.2]} s={[0.07, 0.015, 0.1]} c="#f8fafc" r={0.5} />
      <Mug p={[0.85, 0.77, DESK_Z - 0.1]} c="#ffffff" />
      <B p={[-0.85, 0.78, DESK_Z - 0.15]} s={[0.36, 0.015, 0.26]} c="#fafaf9" r={0.9} rot={[0, 0.2, 0]} />
      <B p={[-0.8, 0.79, DESK_Z - 0.15]} s={[0.02, 0.01, 0.22]} c="#1f2937" rot={[0, 0.5, 0]} />
      <DeskLamp p={[-1.5, 0.77, DESK_Z - 1.6]} rot={Math.PI / 2} />
      <SmallPlant p={[-1.5, 0.77, DESK_Z - 0.4]} s={1.3} kind={0} />
      <OfficeChair p={[0, 0, SEAT_Z]} c="#e7dcc8" frame="#d6d3d1" />
    </group>
  );
}

function Partition({ y }: { y: number }) {
  const z0 = PLATE.z0;
  const z1 = 0.6;
  const h = FLOOR_H - SLAB;
  const frame = '#1c1917';
  const posts = 5;
  return (
    <group>
      <mesh position={[PART_X, y + h / 2, (z0 + z1) / 2]} rotation={[0, Math.PI / 2, 0]} scale={[z1 - z0, h, 1]}>
        <planeGeometry />
        <meshPhysicalMaterial color="#cfe3ea" transparent opacity={0.24} roughness={0.05} metalness={0.1} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {Array.from({ length: posts }, (_, i) => <B key={i} p={[PART_X, y + h / 2, z0 + ((z1 - z0) * i) / (posts - 1)]} s={[0.05, h, 0.05]} c={frame} m={0.5} r={0.35} />)}
      {[0.03, 1.05, h - 0.03].map((hh) => <B key={hh} p={[PART_X, y + hh, (z0 + z1) / 2]} s={[0.05, 0.05, z1 - z0]} c={frame} m={0.5} r={0.35} />)}
    </group>
  );
}

function outcomeLines(mission: FloorCtx['activeMission']) {
  const report = mission?.finalReport ?? '';
  const file = report.includes('DOCUMENT.md') ? 'File: DOCUMENT.md' : report ? 'Result is in the side panel' : '';
  const excerpt = report
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').replace(/\*\*/g, '').replace(/^[-*] /, '').trim())
    .filter((line) => line && !line.startsWith('---') && !line.startsWith('Saved as') && !line.startsWith('_'))
    .slice(0, 3);
  return [file, ...excerpt].filter(Boolean);
}

export function ManagerOffice({ y, ceil, activeMission, teams, active, night }: FloorCtx) {
  const missionLines = activeMission
    ? [
        ...wrapLines(activeMission.prompt, 42, 2),
        `Status: ${activeMission.status.replaceAll('_', ' ')} · ${activeMission.plan?.assignments.map((a) => teams[a.team]?.name.split(' ')[0]).filter(Boolean).join(' → ') || 'Maya'}`,
        ...outcomeLines(activeMission),
      ]
    : ['No mission yet', 'Send a task from the command bar'];
  return (
    <group>
      <Rug p={[-2.6, y, -1.6]} w={4.2} d={2.6} c="#ece4d6" rad={0.15} />
      <LDesk y={y} active={active('maya')} color={teams.management.color} />
      {/* tall bookshelf + cabinet */}
      <Bookshelf p={[-6.2, y, PLATE.z0 + 0.22]} w={2.0} h={2.7} d={0.4} c={OAK} seed={11} binders />
      <group position={[-8.05, y, PLATE.z0 + 0.22]}>
        <RB p={[0, 1.35, 0]} s={[1.1, 2.7, 0.42]} c={OAK} r={0.6} rad={0.02} cast />
        <B p={[0, 1.35, 0.215]} s={[0.01, 2.6, 0.01]} c="#9a7448" />
        {[0.9, 1.8].map((h) => <B key={h} p={[0, h, 0.215]} s={[1.05, 0.01, 0.01]} c="#9a7448" />)}
        {[-0.08, 0.08].map((x) => <B key={x} p={[x, 1.35, 0.23]} s={[0.02, 0.22, 0.02]} c="#1c1917" m={0.6} r={0.3} />)}
      </group>
      <SnakePlant p={[-4.75, y, -3.55]} s={1.1} />
      <TextPanel position={[-0.9, y + 1.85, WALL_Z + 0.03]} size={[3.4, 1.8]} title="MISSION BOARD" accent={teams.management.color} lines={missionLines} bg="#1e1b2e" fg="#f5f3ff" frame="#1c1917" />
      <Door z={-1.7} y={y} />
      <FloatingShelves y={y} />
      {/* reading corner */}
      <mesh position={[-7.0, y + 0.012, 2.6]} scale={[2.6, 0.024, 2.0]}>
        <cylinderGeometry args={[0.5, 0.5, 1, 32]} />
        <meshStandardMaterial color="#e8dfd0" roughness={1} />
      </mesh>
      <Armchair p={[-7.4, y, 2.5]} rot={0.7} c="#a8a29e" throwC="#94a38a" />
      <RB p={[-6.3, y + 0.22, 3.1]} s={[0.62, 0.36, 0.5]} c="#a8a29e" r={0.95} rad={0.08} cast />
      <RB p={[-6.3, y + 0.42, 3.1]} s={[0.5, 0.04, 0.3]} c="#6b8e5a" r={1} rad={0.01} rot={[0, 0.3, 0]} />
      <group position={[-8.25, y, 1.6]}>
        <Cyl p={[0, 0.58, 0]} s={[0.55, 0.035, 0.55]} c={OAK} r={0.5} />
        <Cyl p={[0, 0.29, 0]} s={[0.04, 0.58, 0.04]} c="#a16207" lo />
        <Sph p={[0.05, 0.68, 0]} s={[0.16, 0.13, 0.16]} c="#f5f5f4" r={0.3} />
        <Cyl p={[0.05, 0.76, 0]} s={[0.04, 0.03, 0.04]} c="#f5f5f4" lo />
        <B p={[-0.13, 0.62, 0.05]} s={[0.16, 0.04, 0.22]} c="#be123c" />
      </group>
      <FloorLamp p={[-8.4, y, 3.2]} on={night} />
      <FiddleLeaf p={[0.4, y, 3.2]} s={1.45} />
      <Bush p={[-3.6, y, 3.5]} s={0.8} />
      <Partition y={y} />
      {/* waiting area outside the glass */}
      <RoundTable p={[5.4, y, -2.0]} r={0.55} chairs={3} start={Math.PI / 3} top={OAK} chair="#e7dcc8" />
      <SmallPlant p={[5.4, y + 0.75, -2.0]} kind={1} />
      <WaterCooler p={[4.0, y, -3.5]} />
      <FiddleLeaf p={[8.3, y, -3.4]} s={1.2} />
      <Bush p={[5.6, y, 3.6]} />
      <Bush p={[3.6, y, 3.7]} s={0.8} />
      <mesh position={[-4.2, ceil - 0.02, 0.5]} rotation={[Math.PI / 2, 0, 0]} scale={[0.5, 0.5, 1]} geometry={G.circle} material={mat('#ffffff', 1, 0, { e: '#fff3dc', ei: 1 })} />
    </group>
  );
}
