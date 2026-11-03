import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Agent, Mission, Team, TeamId } from '../types';
import { ELEV, FLOORS, FLOORS_COUNT, FLOOR_H, PLATE, SLAB, TOWER_H, floorY, type FloorDef } from './layout3d';
import { B, G, TextPanel, glow, mat, useCanvasTexture } from './kit';
import { concreteTex, marbleTex, tileTex, woodTex } from './textures';
import { Interiors } from './Interiors';

export { TextPanel } from './kit';

const W = PLATE.x1 - PLATE.x0;
const D = PLATE.z1 - PLATE.z0;
const CX = (PLATE.x0 + PLATE.x1) / 2;
const CZ = (PLATE.z0 + PLATE.z1) / 2;
const WALL_H = FLOOR_H - SLAB;

function floorMaterial(kind: FloorDef['kind']) {
  switch (kind) {
    case 'cafe': return { map: woodTex('#e2c49c', 'wood-cafe'), rough: 0.55 };
    case 'manager': return { map: woodTex('#d4a373', 'wood-mgr'), rough: 0.5 };
    case 'leadership': return { map: marbleTex(), rough: 0.4 };
    case 'servers': return { map: tileTex(), rough: 0.6 };
    default: return { map: concreteTex(), rough: 0.32 };
  }
}

const WALL: Record<FloorDef['kind'], string> = {
  lobby: '#eceae5', quality: '#eceae6', execution: '#eceae6', servers: '#1b2029', design: '#eceae6',
  research: '#eceae6', cafe: '#fdf2f4', manager: '#f2ece3', leadership: '#3b2a20',
};


/** Small floor plaque near the front-left corner, e.g. "9F · LEADERSHIP". */
function FloorLabel({ def, y }: { def: FloorDef; y: number }) {
  const text = `${def.label} · ${def.name.toUpperCase()}`;
  const tex = useCanvasTexture(`fl${text}${def.color}`, 512, 96, (ctx) => {
    ctx.clearRect(0, 0, 512, 96);
    ctx.fillStyle = 'rgba(15,23,42,0.82)';
    ctx.beginPath();
    ctx.roundRect(4, 8, 504, 80, 40);
    ctx.fill();
    ctx.fillStyle = def.color;
    ctx.beginPath();
    ctx.arc(46, 48, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 38px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 74, 50);
  });
  return (
    <mesh position={[PLATE.x0 + 2.3, y + 0.02, PLATE.z1 - 0.45]} rotation={[-Math.PI / 2, 0, 0]} scale={[3.6, 0.675, 1]} geometry={G.plane}>
      <meshBasicMaterial map={tex} transparent toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

function FloorShell({ def, night, top }: { def: FloorDef; night: boolean; top: boolean }) {
  const y0 = def.index * FLOOR_H;
  const y = y0 + SLAB;
  const fm = floorMaterial(def.kind);
  const dark = def.kind === 'servers' || def.kind === 'leadership';
  const glassBack = def.kind === 'leadership';
  const wallMat = mat(WALL[def.kind], 0.9);
  return (
    <group>
      <mesh position={[CX, y0 + SLAB / 2, CZ]} scale={[W + 0.3, SLAB, D + 0.3]} geometry={G.box} material={mat('#f1f5f9', 0.7)} receiveShadow castShadow />
      <mesh position={[CX, y + 0.002, CZ]} rotation={[-Math.PI / 2, 0, 0]} scale={[W, D, 1]} geometry={G.plane} receiveShadow>
        <meshStandardMaterial map={fm.map} roughness={fm.rough} metalness={def.kind === 'leadership' ? 0.15 : 0} />
      </mesh>
      {/* back wall of each office; the front and sides are the glass curtain wall */}
      {!glassBack && <mesh position={[CX, y + WALL_H / 2, PLATE.z0 + 0.01]} scale={[W, WALL_H, 1]} geometry={G.plane} material={wallMat} receiveShadow />}
      {glassBack && (
        <group>
          <mesh position={[CX, y + WALL_H / 2, PLATE.z0 + 0.02]} scale={[W, WALL_H, 1]} geometry={G.plane} material={mat(night ? '#0f1b33' : '#bcd9ea', 0.05, 0.1, { opacity: night ? 0.55 : 0.25 })} />
          {Array.from({ length: 7 }, (_, i) => <B key={i} p={[PLATE.x0 + (i * W) / 6, y + WALL_H / 2, PLATE.z0 + 0.04]} s={[0.06, WALL_H, 0.06]} c="#1c1917" m={0.6} r={0.3} />)}
          <B p={[CX, y + 0.05, PLATE.z0 + 0.06]} s={[W, 0.1, 0.1]} c="#1c1917" m={0.6} r={0.3} />
        </group>
      )}
      {/* sides stay open behind the glass curtain wall, so the tower reads as a real building from the corner */}
      {!glassBack && <B p={[CX, y + 0.05, PLATE.z0 + 0.02]} s={[W, 0.1, 0.02]} c={dark ? '#1f2937' : '#e7e5e4'} />}
      {/* ceiling light panels */}
      {!top && [-5.5, 0, 5].flatMap((x) => [-1.8, 1.4].map((z) => (
        <mesh key={`${x}${z}`} position={[x, y0 + FLOOR_H - 0.006, z]} rotation={[Math.PI / 2, 0, 0]} scale={[2.4, 0.5, 1]} geometry={G.plane}
          material={def.kind === 'servers' ? glow('#bfe9ff') : mat('#ffffff', 1, 0, { e: '#fff8e8', ei: night ? 1.6 : 0.6 })} />
      )))}
      <FloorLabel def={def} y={y} />
    </group>
  );
}

/** One point light per floor, always mounted (only intensities change) so shaders never recompile. */
function FloorLights({ night, focus, maxFloor }: { night: boolean; focus: number | null; maxFloor: number }) {
  return (
    <group>
      {FLOORS.map((f) => {
        const on = f.index <= maxFloor;
        const server = f.kind === 'servers';
        const base = night ? 16 : focus === f.index ? 5 : 4;
        return (
          <pointLight
            key={f.index}
            position={[0, floorY(f.index) + FLOOR_H - 0.7, 0.8]}
            intensity={on ? (server ? base * 0.8 : base) : 0}
            distance={18}
            decay={1.4}
            color={server ? '#7dd3fc' : f.kind === 'leadership' || f.kind === 'manager' ? '#ffe0b8' : '#fff2dc'}
          />
        );
      })}
    </group>
  );
}

function Facade({ night, h, focus }: { night: boolean; h: number; focus: number | null }) {
  const glass = (opacity: number) => mat(night ? '#16324f' : '#d5ebf5', 0.04, 0.55, { opacity, side: THREE.DoubleSide });
  const frame = mat('#243044', 0.28, 0.82);
  const floors = Math.ceil(h / FLOOR_H);
  const paneH = FLOOR_H - 0.28;
  return (
    <group>
      {Array.from({ length: floors }, (_, i) => {
        const open = focus === i;
        const y = i * FLOOR_H + FLOOR_H / 2;
        return (
          <mesh key={`pane${i}`} position={[CX, y, PLATE.z1 + 0.15]} scale={[W + 0.3, paneH, 1]} geometry={G.plane} material={glass(open ? 0.04 : night ? 0.34 : 0.16)} />
        );
      })}
      <mesh position={[CX, h / 2, PLATE.z0 - 0.15]} scale={[W + 0.3, h, 1]} geometry={G.plane} material={glass(night ? 0.42 : 0.28)} />
      {[PLATE.x0 - 0.15, PLATE.x1 + 0.15].map((x) => (
        <mesh key={x} position={[x, h / 2, CZ]} rotation={[0, Math.PI / 2, 0]} scale={[D + 0.3, h, 1]} geometry={G.plane} material={glass(night ? 0.3 : 0.2)} />
      ))}
      {Array.from({ length: floors + 1 }, (_, i) => i * FLOOR_H).filter((yy) => yy <= h + 0.01).map((yy) => (
        <group key={yy}>
          <mesh position={[CX, yy + SLAB / 2, PLATE.z1 + 0.18]} scale={[W + 0.4, SLAB + 0.06, 0.05]} geometry={G.box} material={frame} />
          {[PLATE.x0 - 0.18, PLATE.x1 + 0.18].map((x) => (
            <mesh key={x} position={[x, yy + SLAB / 2, CZ]} scale={[0.05, SLAB + 0.06, D + 0.4]} geometry={G.box} material={frame} />
          ))}
        </group>
      ))}
      {[PLATE.x0 - 0.17, PLATE.x1 + 0.17].flatMap((x) => [PLATE.z0 - 0.17, PLATE.z1 + 0.17].map((z) => (
        <mesh key={`c${x}${z}`} position={[x, h / 2, z]} scale={[0.16, h, 0.16]} geometry={G.box} material={frame} castShadow />
      )))}
    </group>
  );
}

function Elevator({ night, h, maxFloor }: { night: boolean; h: number; maxFloor: number }) {
  return (
    <group>
      <mesh position={[ELEV.x, h / 2, ELEV.z]} scale={[1.5, h, 1.5]} geometry={G.box} material={mat(night ? '#334155' : '#dbe4ee', 0.05, 0.1, { opacity: 0.16, side: THREE.DoubleSide })} />
      {[-0.75, 0.75].flatMap((dx) => [-0.75, 0.75].map((dz) => (
        <B key={`${dx}${dz}`} p={[ELEV.x + dx, h / 2, ELEV.z + dz]} s={[0.05, h, 0.05]} c="#cbd5e1" m={0.8} r={0.2} />
      )))}
      {Array.from({ length: Math.min(maxFloor, FLOORS_COUNT - 1) + 1 }, (_, i) => (
        <TextPanel key={i} position={[ELEV.x - 0.78, floorY(i) + 2.35, ELEV.z]} rotation={[0, -Math.PI / 2, 0]} size={[0.4, 0.26]} lines={[`${i + 1}`]} bg="#111827" fg="#fbbf24" />
      ))}
    </group>
  );
}

export function ElevatorCab() {
  return (
    <group>
      <B p={[0, 0.03, 0]} s={[1.3, 0.06, 1.3]} c="#94a3b8" m={0.6} r={0.3} />
      <B p={[0, 2.5, 0]} s={[1.3, 0.06, 1.3]} c="#94a3b8" m={0.6} r={0.3} />
      <mesh position={[0, 2.465, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.8, 0.8, 1]} geometry={G.plane} material={glow('#fff7d6')} />
      {[-0.63, 0.63].flatMap((dx) => [-0.63, 0.63].map((dz) => (
        <B key={`${dx}${dz}`} p={[dx, 1.25, dz]} s={[0.04, 2.5, 0.04]} c="#e2e8f0" m={0.8} r={0.2} />
      )))}
    </group>
  );
}

function Roof({ night }: { night: boolean }) {
  const y = TOWER_H;
  const beacon = useRef<THREE.MeshStandardMaterial>(null!);
  useFrame(({ clock }) => {
    beacon.current.emissiveIntensity = Math.sin(clock.elapsedTime * 3) > 0.6 ? 4 : 0.2;
  });
  const frame = mat('#1f2937', 0.35, 0.7);
  return (
    <group>
      <B p={[0, y + SLAB / 2, 0.2]} s={[W + 0.5, SLAB * 1.4, D + 0.5]} c="#e2e8f0" cast />
      <mesh position={[0, y + 0.7, PLATE.z1 + 0.2]} scale={[W + 0.4, 0.9, 1]} geometry={G.plane} material={mat('#9cc3d6', 0.05, 0.2, { opacity: 0.3, side: THREE.DoubleSide })} />
      <B p={[0, y + 1.15, PLATE.z1 + 0.2]} s={[W + 0.4, 0.05, 0.08]} c="#1f2937" m={0.7} r={0.3} />
      <B p={[0, y + 0.55, PLATE.z0 - 0.2]} s={[W + 0.4, 0.7, 0.12]} c="#cbd5e1" />
      {[-1.2, -6.8].map((x) => <mesh key={x} position={[x, y + 1.4, 3.4]} scale={[0.08, 2.2, 0.08]} geometry={G.box} material={frame} />)}
      <TextPanel position={[-4, y + 2.2, 3.5]} size={[7.4, 1.25]} lines={['MIRAGE LABS']} bg={night ? '#0b1026' : '#111827'} fg={night ? '#7dd3fc' : '#fde68a'} />
      <mesh position={[4.2, y + SLAB + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[5.2, 5.2, 1]} geometry={G.circle} material={mat('#334155', 0.8)} receiveShadow />
      <TextPanel position={[4.2, y + SLAB + 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} size={[2, 2]} lines={['H']} bg="#334155" fg="#fbbf24" glow={false} />
      {[-7, -5, -3].map((x) => (
        <mesh key={x} position={[x, y + 0.7, -2.2]} rotation={[-0.5, 0, 0]} scale={[1.7, 0.06, 1.3]} geometry={G.box} material={mat('#1e3a8a', 0.25, 0.6)} castShadow />
      ))}
      <B p={[0.5, y + 0.6, -2.5]} s={[1.2, 0.8, 1]} c="#e5e7eb" cast />
      <B p={[7.5, y + 2.5, -2.5]} s={[0.1, 5, 0.1]} c="#94a3b8" m={0.8} />
      <mesh position={[7.5, y + 5.1, -2.5]} scale={[0.3, 0.3, 0.3]} geometry={G.sphere}>
        <meshStandardMaterial ref={beacon} color="#ef4444" emissive="#ef4444" />
      </mesh>
    </group>
  );
}

interface BuildingProps {
  maxFloor: number;
  focus: number | null;
  agents: Agent[];
  teams: Record<TeamId, Team>;
  activeMission: Mission | null;
  night: boolean;
}

export function Building(props: BuildingProps) {
  const { maxFloor, night, focus } = props;
  const whole = maxFloor >= FLOORS_COUNT;
  const h = whole ? TOWER_H : floorY(maxFloor) + 0.12;
  return (
    <group>
      {FLOORS.map((f) => (
        <group key={f.index} visible={f.index <= maxFloor}>
          <FloorShell def={f} night={night} top={!whole && f.index === maxFloor} />
        </group>
      ))}
      <FloorLights night={night} focus={focus} maxFloor={maxFloor} />
      <Interiors {...props} />
      <Elevator night={night} h={whole ? TOWER_H : floorY(maxFloor) + 2.6} maxFloor={maxFloor} />
      {whole && <Roof night={night} />}
      <Facade night={night} h={h} focus={whole ? focus : null} />
      {focus !== 0 && (
        <group>
          <B p={[0, 3.1, PLATE.z1 + 1.4]} s={[5, 0.12, 2.6]} c="#1f2937" m={0.6} r={0.3} cast />
          {[-2.3, 2.3].map((x) => <B key={x} p={[x, 1.55, PLATE.z1 + 2.55]} s={[0.08, 3.1, 0.08]} c="#1f2937" m={0.6} r={0.3} />)}
        </group>
      )}
    </group>
  );
}
