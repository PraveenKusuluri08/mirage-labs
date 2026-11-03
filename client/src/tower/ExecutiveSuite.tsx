import type { FloorCtx } from './Interiors';
import { DESK_Z, PLATE, SEATS, SEAT_Z } from './layout3d';
import {
  Armchair, B, Bush, CoffeeTable, Cyl, FiddleLeaf, Frame, G, HangingPlant, OfficeChair, Palmette, RB, Rug, SmallPlant, SnakePlant, Sofa, Sph,
  StatusScreen, TextPanel, WorkDesk, mat,
} from './kit';

const WALNUT = '#4a2f1d';
const WALNUT_DARK = '#2e1d12';
const GOLD = '#d4a017';

function Trophy({ p, s = 1 }: { p: [number, number, number]; s?: number }) {
  const gold = mat(GOLD, 0.25, 0.9);
  return (
    <group position={p} scale={s}>
      <B p={[0, 0.04, 0]} s={[0.16, 0.08, 0.16]} c="#1c1917" />
      <Cyl p={[0, 0.14, 0]} s={[0.03, 0.12, 0.03]} material={gold} lo />
      <mesh position={[0, 0.28, 0]} scale={[0.14, 0.18, 0.14]} rotation={[Math.PI, 0, 0]} geometry={G.cone} material={gold} />
    </group>
  );
}

function Plaque({ p }: { p: [number, number, number] }) {
  return (
    <group position={p} rotation={[0, -Math.PI / 2, 0]}>
      <B p={[0, 0, 0]} s={[0.42, 0.52, 0.03]} c={WALNUT} r={0.4} />
      <B p={[0, 0.02, 0.018]} s={[0.32, 0.36, 0.005]} material={mat(GOLD, 0.3, 0.9)} />
    </group>
  );
}

export function ExecutiveSuite({ y, ceil, agents, teams, active, night }: FloorCtx) {
  const lead = agents.filter((a) => a.team === 'leadership');
  const done = agents.reduce((n, a) => n + a.tasksDone.length, 0);
  const cost = agents.reduce((n, a) => n + a.costUsd, 0);
  return (
    <group>
      {/* executive desks */}
      {lead.map((a) => {
        const s = SEATS[a.id];
        if (!s) return null;
        return (
          <group key={a.id}>
            <Rug p={[s.x, y, -1.4]} w={2.9} d={2.5} c={GOLD} rad={0.08} />
            <Rug p={[s.x, y + 0.004, -1.4]} w={2.7} d={2.3} c="#2a2522" rad={0.06} />
            <WorkDesk x={s.x} y={y} z={DESK_Z} seatZ={SEAT_Z} active={active(a.id)} color={teams.leadership.color} w={1.9} top={WALNUT} base={WALNUT_DARK} chair="#1f1f1f" chairFrame="#57534e" monitors={2} />
            <B p={[s.x, y + 0.82, DESK_Z + 0.395]} s={[0.5, 0.12, 0.02]} material={mat(GOLD, 0.3, 0.85)} />
          </group>
        );
      })}
      {/* credenza with awards along the panoramic window */}
      <RB p={[-2.7, y + 0.36, PLATE.z0 + 0.35]} s={[10.2, 0.72, 0.5]} c={WALNUT} r={0.4} rad={0.03} cast />
      <B p={[-2.7, y + 0.73, PLATE.z0 + 0.35]} s={[10.3, 0.03, 0.55]} c="#e7e5e4" r={0.15} />
      {[-7.2, -4.5, -0.6, 1.9].map((x, i) => <Trophy key={x} p={[x, y + 0.745, PLATE.z0 + 0.35]} s={1 + (i % 2) * 0.3} />)}
      {[-6.0, -1.8, 0.6].map((x, i) => <SmallPlant key={x} p={[x, y + 0.745, PLATE.z0 + 0.35]} s={1.4} kind={i} />)}
      <Sph p={[-3.2, y + 0.92, PLATE.z0 + 0.35]} s={[0.3, 0.34, 0.3]} c="#e7e5e4" r={0.2} />
      {/* art on the side wall */}
      <Frame p={[PLATE.x0 + 0.05, y + 1.75, -1.6]} rot={[0, Math.PI / 2, 0]} w={1.5} h={1.1} c={GOLD} art={['#1e3a8a', '#eab308', '#be123c']} />
      <Frame p={[PLATE.x0 + 0.05, y + 1.75, 0.6]} rot={[0, Math.PI / 2, 0]} w={1.1} h={1.1} c={GOLD} art={['#0f766e', '#f8fafc']} />
      {/* boardroom */}
      <group position={[5.1, y, -1.7]}>
        <Rug p={[0, 0, 0]} w={2.9} d={4.0} c="#3a3330" rad={0.1} />
        <RB p={[0, 0.74, 0]} s={[1.3, 0.07, 3.2]} c="#1c1917" r={0.12} m={0.2} rad={0.03} cast />
        {[-1.1, 1.1].map((z) => <RB key={z} p={[0, 0.36, z]} s={[0.5, 0.7, 0.12]} c={WALNUT} r={0.5} rad={0.02} />)}
        {[-1.15, -0.4, 0.35, 1.1].flatMap((z) => [-1, 1].map((sx) => (
          <OfficeChair key={`${z}${sx}`} p={[sx * 0.95, 0, z]} rot={-sx * Math.PI / 2} c="#1f1f1f" frame="#57534e" />
        )))}
        <OfficeChair p={[0, 0, -1.95]} rot={0} c="#1f1f1f" frame="#57534e" />
        {[-0.8, 0, 0.8].map((z) => <B key={z} p={[0.3 * (z > 0 ? 1 : -1), 0.785, z]} s={[0.24, 0.01, 0.3]} c="#fafaf9" />)}
        <SmallPlant p={[0, 0.775, 0.1]} s={1.2} kind={1} />
      </group>
      <StatusScreen p={[PLATE.x1 - 0.06, y + 1.75, -1.7]} rot={[0, -Math.PI / 2, 0]} size={[2.6, 1.5]} title="COMPANY KPIs" value={`${done} delivered`} caption={`${agents.length} agents · $${cost.toFixed(2)} spent`} series={[3, 4, 4, 6, 5, 7, 8, 9, 11, 12 + done]} accent={GOLD} />
      {[-3.4, -2.7].map((z) => <Plaque key={z} p={[PLATE.x1 - 0.05, y + 1.55, z - 0.5]} />)}
      <TextPanel position={[PLATE.x0 + 0.05, y + 2.7, -0.5]} rotation={[0, Math.PI / 2, 0]} size={[2.6, 0.36]} lines={['EXECUTIVE SUITE']} bg={WALNUT_DARK} fg={GOLD} glow={night} />
      {/* lounge */}
      <Rug p={[-2.6, y, 3.3]} w={4.6} d={1.8} c="#3a3330" />
      <Sofa p={[-2.6, y, 3.1]} c="#6b4423" w={2.4} />
      <CoffeeTable p={[-2.6, y, 3.95]} r={0.36} c="#1c1917" />
      <Armchair p={[-0.3, y, 3.3]} rot={-0.6} c="#6b4423" />
      {/* plants */}
      <FiddleLeaf p={[-8.4, y, -2.9]} s={1.3} pot="#1c1917" />
      <FiddleLeaf p={[3.0, y, -3.4]} s={1.2} pot="#1c1917" />
      <Palmette p={[8.2, y, -3.5]} s={1.2} pot="#1c1917" />
      <SnakePlant p={[-8.4, y, 2.0]} s={1.2} pot="#1c1917" />
      <Bush p={[2.0, y, 3.6]} pot="#1c1917" />
      <Bush p={[5.2, y, 3.6]} s={0.9} pot="#1c1917" />
      <HangingPlant p={[-4.2, ceil, 0.2]} />
      <HangingPlant p={[-0.8, ceil, 0.2]} drop={0.6} />
    </group>
  );
}
