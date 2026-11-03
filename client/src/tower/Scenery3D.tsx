import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Sky, Stars } from '@react-three/drei';
import * as THREE from 'three';

const ROAD_Z = 24;
const SAND = '#e7c28d';

function Cactus({ p, s = 1 }: { p: [number, number, number]; s?: number }) {
  return (
    <group position={p} scale={s}>
      <mesh position={[0, 1.6, 0]} castShadow>
        <cylinderGeometry args={[0.32, 0.36, 3.2, 10]} />
        <meshStandardMaterial color="#4d7c0f" roughness={0.9} />
      </mesh>
      <mesh position={[-0.6, 1.9, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.2, 0.2, 0.8, 8]} />
        <meshStandardMaterial color="#4d7c0f" roughness={0.9} />
      </mesh>
      <mesh position={[-0.95, 2.4, 0]} castShadow>
        <cylinderGeometry args={[0.2, 0.2, 1.1, 8]} />
        <meshStandardMaterial color="#4d7c0f" roughness={0.9} />
      </mesh>
      <mesh position={[0.55, 1.4, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.18, 0.18, 0.7, 8]} />
        <meshStandardMaterial color="#4d7c0f" roughness={0.9} />
      </mesh>
      <mesh position={[0.85, 1.85, 0]} castShadow>
        <cylinderGeometry args={[0.18, 0.18, 0.9, 8]} />
        <meshStandardMaterial color="#4d7c0f" roughness={0.9} />
      </mesh>
    </group>
  );
}

function Palm({ p }: { p: [number, number, number] }) {
  return (
    <group position={p}>
      <mesh position={[0, 2.5, 0]} rotation={[0, 0, 0.08]} castShadow>
        <cylinderGeometry args={[0.16, 0.26, 5, 8]} />
        <meshStandardMaterial color="#8b5a2b" roughness={0.9} />
      </mesh>
      {Array.from({ length: 7 }, (_, i) => (
        <mesh key={i} position={[0.2, 5, 0]} rotation={[0.9, (i / 7) * Math.PI * 2, 0]} castShadow>
          <coneGeometry args={[0.35, 2.6, 4]} />
          <meshStandardMaterial color="#3f7d20" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

type CarType = 'sedan' | 'jeep' | 'truck' | 'bus';

function CarModel({ type, color, night }: { type: CarType; color: string; night: boolean }) {
  const len = type === 'bus' ? 7 : type === 'truck' ? 5.4 : 3.6;
  const height = type === 'bus' ? 2.2 : type === 'truck' ? 1.5 : 0.8;
  const wheels = type === 'bus' || type === 'truck' ? [-len / 2 + 0.9, len / 2 - 0.9] : [-1.1, 1.1];
  return (
    <group>
      <mesh position={[0, 0.35 + height / 2, 0]} castShadow>
        <boxGeometry args={[len, height, 1.8]} />
        <meshStandardMaterial color={color} metalness={0.4} roughness={0.35} />
      </mesh>
      {type === 'bus' && (
        <mesh position={[0, 0.35 + height * 0.7, 0]}>
          <boxGeometry args={[len - 0.6, 0.6, 1.82]} />
          <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.1} emissive={night ? '#fde68a' : '#000'} emissiveIntensity={night ? 0.5 : 0} />
        </mesh>
      )}
      {(type === 'sedan' || type === 'jeep') && (
        <mesh position={[type === 'jeep' ? -0.2 : -0.1, 0.35 + height + 0.32, 0]} castShadow>
          <boxGeometry args={[type === 'jeep' ? 2.2 : 1.9, 0.64, 1.6]} />
          <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.1} />
        </mesh>
      )}
      {type === 'truck' && (
        <mesh position={[len / 2 - 0.8, 0.35 + height + 0.4, 0]} castShadow>
          <boxGeometry args={[1.5, 0.8, 1.7]} />
          <meshStandardMaterial color="#e5e7eb" />
        </mesh>
      )}
      {wheels.flatMap((x) => [-0.9, 0.9].map((z) => (
        <mesh key={`${x}${z}`} position={[x, 0.36, z]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.36, 0.36, 0.25, 14]} />
          <meshStandardMaterial color="#111" />
        </mesh>
      )))}
      {[-0.55, 0.55].map((z) => (
        <group key={z}>
          <mesh position={[len / 2 + 0.01, 0.75, z]}>
            <boxGeometry args={[0.04, 0.2, 0.32]} />
            <meshStandardMaterial color="#fff8c4" emissive="#fff3a0" emissiveIntensity={night ? 4 : 0.3} toneMapped={false} />
          </mesh>
          <mesh position={[-len / 2 - 0.01, 0.75, z]}>
            <boxGeometry args={[0.04, 0.2, 0.3]} />
            <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={night ? 3 : 0.4} toneMapped={false} />
          </mesh>
        </group>
      ))}
      {night && (
        <mesh position={[len / 2 + 3, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[6, 2.6]} />
          <meshBasicMaterial color="#fff3a0" transparent opacity={0.18} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

const CARS: { type: CarType; color: string; lane: 0 | 1; speed: number; offset: number }[] = [
  { type: 'sedan', color: '#ef4444', lane: 0, speed: 14, offset: 0 },
  { type: 'bus', color: '#a855f7', lane: 0, speed: 9, offset: 120 },
  { type: 'jeep', color: '#3b82f6', lane: 0, speed: 12, offset: 230 },
  { type: 'truck', color: '#f59e0b', lane: 1, speed: 10, offset: 40 },
  { type: 'sedan', color: '#10b981', lane: 1, speed: 15, offset: 170 },
  { type: 'jeep', color: '#f8fafc', lane: 1, speed: 13, offset: 290 },
];
const SPAN = 360;

function Traffic({ night }: { night: boolean }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    CARS.forEach((c, i) => {
      const g = refs.current[i];
      if (!g) return;
      const d = ((c.offset + t * c.speed) % SPAN) - SPAN / 2;
      g.position.x = c.lane === 0 ? d : -d;
    });
  });
  return (
    <group>
      {CARS.map((c, i) => (
        <group key={i} ref={(el) => (refs.current[i] = el)} position={[0, 0, ROAD_Z + (c.lane === 0 ? 1.9 : -1.9)]} rotation={[0, c.lane === 0 ? 0 : Math.PI, 0]}>
          <CarModel type={c.type} color={c.color} night={night} />
        </group>
      ))}
    </group>
  );
}

function useRoadTexture() {
  return useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#3a3a3c';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, 30, 140, 4);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 2, 256, 3);
    ctx.fillRect(0, 59, 256, 3);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(60, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
}

export function Scenery3D({ night, onToggleNight }: { night: boolean; onToggleNight: () => void }) {
  const road = useRoadTexture();
  const dunes = useMemo(
    () => Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      const r = 130 + (i % 3) * 40;
      return { x: Math.cos(a) * r, z: Math.sin(a) * r - 20, sx: 40 + (i % 4) * 14, sy: 6 + (i % 3) * 4, sz: 28 + (i % 5) * 6, c: ['#e9b672', '#f3c98b', '#dca462'][i % 3] };
    }),
    [],
  );
  const cacti = useMemo(
    () => Array.from({ length: 22 }, (_, i) => ({
      x: ((i * 37) % 140) - 70 + (i % 2 ? 16 : -16),
      z: i % 3 === 0 ? 38 + (i % 5) * 6 : -16 - (i % 7) * 8,
      s: 0.7 + (i % 4) * 0.2,
    })),
    [],
  );
  const celestial: [number, number, number] = [70, 55, -120];

  return (
    <group>
      {night ? (
        <>
          <color attach="background" args={['#0b1026']} />
          <fog attach="fog" args={['#0b1026', 120, 420]} />
          <Stars radius={260} depth={60} count={2500} factor={5} fade speed={0.6} />
          <hemisphereLight args={['#1e3a8a', '#3b2a1a', 0.35]} />
          <directionalLight position={[60, 80, 40]} intensity={0.35} color="#a5b4fc" />
        </>
      ) : (
        <>
          <Sky distance={1200} sunPosition={[70, 40, -60]} turbidity={6} rayleigh={1.2} mieCoefficient={0.004} />
          <fog attach="fog" args={['#f3d9b1', 160, 520]} />
          <hemisphereLight args={['#bae6fd', '#e9c48a', 0.7]} />
          <directionalLight
            position={[40, 60, 45]}
            intensity={2.3}
            color="#fff4d6"
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-35}
            shadow-camera-right={35}
            shadow-camera-top={40}
            shadow-camera-bottom={-10}
            shadow-camera-far={200}
            shadow-bias={-0.0004}
          />
        </>
      )}
      <ambientLight intensity={night ? 0.12 : 0.25} />

      {/* click the sun or the moon to switch day and night */}
      <mesh
        position={celestial}
        onClick={(e) => { e.stopPropagation(); onToggleNight(); }}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <sphereGeometry args={[night ? 6 : 8, 24, 16]} />
        <meshBasicMaterial color={night ? '#e2e8f0' : '#fde047'} toneMapped={false} />
      </mesh>
      {!night && (
        <mesh position={celestial}>
          <sphereGeometry args={[13, 24, 16]} />
          <meshBasicMaterial color="#fef08a" transparent opacity={0.25} toneMapped={false} />
        </mesh>
      )}

      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[900, 900]} />
        <meshStandardMaterial color={SAND} roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 12]} receiveShadow>
        <planeGeometry args={[44, 18]} />
        <meshStandardMaterial color="#d6c4a8" roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-24, 0.025, 6]} receiveShadow>
        <planeGeometry args={[18, 22]} />
        <meshStandardMaterial color="#57534e" roughness={0.9} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <group key={i} position={[-27 + i * 4.5, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <CarModel type={i === 1 ? 'jeep' : 'sedan'} color={['#0ea5e9', '#f97316', '#e5e7eb'][i]} night={false} />
        </group>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, ROAD_Z]} receiveShadow>
        <planeGeometry args={[900, 8]} />
        <meshStandardMaterial map={road} roughness={0.95} />
      </mesh>
      <Traffic night={night} />

      {[-12, 12].map((x) => <Palm key={x} p={[x, 0, 9]} />)}
      {[-18, 18].map((x) => <Palm key={x} p={[x, 0, 16]} />)}
      {cacti.map((c, i) => <Cactus key={i} p={[c.x, 0, c.z]} s={c.s} />)}

      {dunes.map((d, i) => (
        <mesh key={i} position={[d.x, -1, d.z]} scale={[d.sx, d.sy, d.sz]}>
          <sphereGeometry args={[1, 20, 12]} />
          <meshStandardMaterial color={d.c} roughness={1} />
        </mesh>
      ))}
      {[[-90, -170, 22, 26], [-30, -200, 34, 32], [60, -185, 26, 22], [140, -150, 20, 18]].map(([x, z, r, h], i) => (
        <mesh key={`m${i}`} position={[x, h / 2 - 1, z]}>
          <cylinderGeometry args={[r * 0.8, r, h, 9]} />
          <meshStandardMaterial color={i % 2 ? '#c26d43' : '#d6865a'} roughness={1} />
        </mesh>
      ))}
    </group>
  );
}
