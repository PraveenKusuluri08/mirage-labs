import { useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Look } from '../types';
import { G, geo, mat } from './kit';

export type Pose3 = 'seated' | 'walking' | 'standing' | 'riding';

export interface PersonState {
  pose: Pose3;
  typing: boolean;
  thinking: boolean;
  carry: boolean;
}

type V3 = [number, number, number];

const skinCache = new Map<string, THREE.MeshPhysicalMaterial>();
/** Glossy soft-toy material shared per colour. */
function gloss(color: string) {
  let m = skinCache.get(color);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.25, sheen: 0.3, sheenColor: new THREE.Color('#ffffff') });
    skinCache.set(color, m);
  }
  return m;
}

const GEO = {
  body: new THREE.CapsuleGeometry(0.27, 0.22, 8, 20),
  limb: new THREE.CapsuleGeometry(0.075, 0.2, 4, 10),
  leg: new THREE.CapsuleGeometry(0.09, 0.13, 4, 10),
  head: new THREE.SphereGeometry(0.34, 28, 20),
  smile: new THREE.TorusGeometry(0.065, 0.014, 6, 16, Math.PI),
  ring: new THREE.TorusGeometry(0.06, 0.012, 6, 18),
  band: new THREE.TorusGeometry(0.355, 0.024, 6, 24, Math.PI),
  hood: new THREE.SphereGeometry(0.37, 24, 16, Math.PI / 2 + 1.0, Math.PI * 2 - 2.0, 0, Math.PI * 0.78),
  capDome: new THREE.SphereGeometry(0.35, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.2),
};
const HEAD_R = 0.34;

function M({ p, s = [1, 1, 1], r, g, m, cast }: { p: V3; s?: V3; r?: V3; g: THREE.BufferGeometry; m: THREE.Material; cast?: boolean }) {
  return <mesh position={p} scale={s} rotation={r} geometry={g} material={m} castShadow={cast} />;
}

function Hair({ look }: { look: Look }) {
  const h = gloss(look.hair);
  const cap = <M p={[0, 0.16, -0.09]} s={[0.67, 0.44, 0.58]} g={G.sphere} m={h} />;
  switch (look.hairStyle) {
    case 'bun':
      return <group>{cap}<M p={[0, 0.36, -0.12]} s={[0.24, 0.22, 0.24]} g={G.sphere} m={h} /></group>;
    case 'ponytail':
      return (
        <group>
          {cap}
          <M p={[0, 0.2, -0.33]} s={[0.12, 0.12, 0.12]} g={G.sphere} m={h} />
          <M p={[0, 0.02, -0.38]} s={[0.16, 0.36, 0.16]} r={[0.35, 0, 0]} g={G.sphere} m={h} />
        </group>
      );
    case 'long':
      return (
        <group>
          {cap}
          <M p={[0, -0.02, -0.17]} s={[0.72, 0.62, 0.42]} g={G.sphere} m={h} />
        </group>
      );
    case 'curly':
      return (
        <group>
          {[[-0.16, 0.24, 0.02], [0.16, 0.24, 0.02], [0, 0.3, 0.06], [-0.1, 0.27, -0.14], [0.1, 0.27, -0.14], [0, 0.2, -0.24], [-0.24, 0.12, -0.08], [0.24, 0.12, -0.08]].map((p, i) => (
            <M key={i} p={p as V3} s={[0.2, 0.2, 0.2]} g={G.sphereLo} m={h} />
          ))}
        </group>
      );
    case 'afro':
      return <M p={[0, 0.2, -0.08]} s={[0.84, 0.66, 0.8]} g={G.sphere} m={h} />;
    case 'spiky':
      return (
        <group>
          {cap}
          {[-0.12, 0, 0.12].map((x, i) => (
            <M key={i} p={[x, 0.37, -0.02]} r={[-0.2, 0, -x * 2.4]} s={[0.1, 0.16, 0.1]} g={G.cone} m={h} />
          ))}
        </group>
      );
    case 'hijab': {
      const c = gloss(look.hijab ?? '#9f1239');
      return (
        <group>
          <mesh position={[0, 0.02, -0.02]} geometry={GEO.hood} material={c} />
          <M p={[0, -0.27, -0.02]} s={[0.56, 0.2, 0.5]} g={G.sphere} m={c} />
        </group>
      );
    }
    case 'short':
    default:
      return cap;
  }
}

function Accessory({ look }: { look: Look }) {
  switch (look.accessory) {
    case 'glasses':
      return (
        <group position={[0, 0.04, 0.33]}>
          {[-0.12, 0.12].map((x) => <M key={x} p={[x, 0, 0]} g={GEO.ring} m={mat('#111827', 0.4)} />)}
          <M p={[0, 0, 0]} s={[0.09, 0.014, 0.014]} g={G.box} m={mat('#111827', 0.4)} />
        </group>
      );
    case 'cap':
      return (
        <group>
          <M p={[0, 0.06, 0]} g={GEO.capDome} m={gloss('#15803d')} />
          <M p={[0, 0.13, 0.3]} s={[0.36, 0.03, 0.22]} r={[0.15, 0, 0]} g={G.cylLo} m={gloss('#166534')} />
        </group>
      );
    case 'headphones':
      return (
        <group>
          <M p={[0, 0.02, 0]} g={GEO.band} m={mat('#111827', 0.4)} />
          {[-0.34, 0.34].map((x) => <M key={x} p={[x, 0.02, 0]} r={[0, 0, Math.PI / 2]} s={[0.17, 0.08, 0.17]} g={G.cyl} m={gloss('#ef4444')} />)}
        </group>
      );
    case 'beard':
      return <M p={[0, -0.2, 0.2]} s={[0.36, 0.2, 0.22]} g={G.sphereLo} m={gloss(look.hair)} />;
    default:
      return null;
  }
}

/** A cute rounded character with feet at the origin, facing +z. Pose and animation come from `state` every frame. */
export function Person({ look, state }: { look: Look; state: MutableRefObject<PersonState> }) {
  const root = useRef<THREE.Group>(null!);
  const upper = useRef<THREE.Group>(null!);
  const legL = useRef<THREE.Group>(null!);
  const legR = useRef<THREE.Group>(null!);
  const armL = useRef<THREE.Group>(null!);
  const armR = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group>(null!);
  const paper = useRef<THREE.Mesh>(null!);
  const phase = useRef(Math.random() * 10);
  const blink = useRef<THREE.Group>(null!);

  useFrame((_, dt) => {
    const s = state.current;
    phase.current += dt;
    const t = phase.current;
    const seated = s.pose === 'seated';
    const walking = s.pose === 'walking';
    const step = Math.sin(t * 10);
    root.current.position.y = seated ? 0.15 : walking ? Math.abs(step) * 0.05 : 0;
    root.current.rotation.z = walking ? step * 0.05 : 0;

    const swing = walking ? step * 0.65 : 0;
    legL.current.rotation.x = seated ? -Math.PI / 2 : swing;
    legR.current.rotation.x = seated ? -Math.PI / 2 : -swing;

    if (seated) {
      const type = s.typing ? Math.sin(t * 20) * 0.14 : 0;
      armL.current.rotation.x = -1.25 + type;
      armR.current.rotation.x = -1.25 - type;
    } else if (s.carry) {
      armL.current.rotation.x = -1.1;
      armR.current.rotation.x = -1.1;
    } else {
      armL.current.rotation.x = -swing * 0.8;
      armR.current.rotation.x = swing * 0.8;
    }
    const wave = !seated && !walking && !s.carry ? Math.sin(t * 2) * 0.05 : 0;
    armL.current.rotation.z = -0.22 - wave;
    armR.current.rotation.z = 0.22 + wave;
    upper.current.rotation.x = seated && s.typing ? 0.1 : 0;
    head.current.rotation.z = s.thinking ? Math.sin(t * 1.6) * 0.18 : 0;
    head.current.rotation.x = s.typing ? 0.12 : s.thinking ? -0.12 : 0;
    upper.current.scale.y = 1 + Math.sin(t * 2.2) * 0.015;
    blink.current.scale.y = (t % 4.2) < 0.12 ? 0.15 : 1;
    paper.current.visible = s.carry && !seated;
  });

  const body = gloss(look.shirt);
  const feet = gloss(look.pants);
  const white = mat('#ffffff', 0.25);
  const black = mat('#111827', 0.3);
  const eyeZ = Math.sqrt(HEAD_R ** 2 - 0.12 ** 2 - 0.04 ** 2) - 0.02;

  return (
    <group ref={root}>
      {[legL, legR].map((ref, i) => (
        <group key={i} ref={ref} position={[i ? 0.12 : -0.12, 0.34, 0]}>
          <M p={[0, -0.16, 0]} g={GEO.leg} m={body} cast />
          <M p={[0, -0.29, 0.04]} s={[0.2, 0.1, 0.26]} g={G.sphereLo} m={feet} />
        </group>
      ))}
      <group ref={upper} position={[0, 0.3, 0]}>
        <M p={[0, 0.32, 0]} g={GEO.body} m={body} cast />
        {look.accessory === 'blazer' && (
          <group position={[0, 0.5, 0.255]}>
            <M p={[0, 0.02, 0]} s={[0.16, 0.14, 0.03]} r={[0, 0, Math.PI / 4]} g={G.box} m={white} />
            <M p={[0, -0.08, 0.012]} s={[0.05, 0.16, 0.02]} g={G.box} m={mat('#1f2937', 0.5)} />
          </group>
        )}
        {[armL, armR].map((ref, i) => (
          <group key={i} ref={ref} position={[i ? 0.28 : -0.28, 0.48, 0]}>
            <M p={[0, -0.15, 0]} g={GEO.limb} m={body} cast />
            <M p={[0, -0.3, 0]} s={[0.17, 0.17, 0.17]} g={G.sphereLo} m={body} />
          </group>
        ))}
        <mesh ref={paper} position={[0, 0.36, 0.4]} rotation={[-0.5, 0, 0]} scale={[0.3, 0.38, 0.02]} geometry={G.box} material={white} />
        <group ref={head} position={[0, 0.9, 0]}>
          <mesh geometry={GEO.head} material={body} castShadow />
          <group ref={blink} position={[0, 0.04, 0]}>
            {[-0.12, 0.12].map((x) => (
              <group key={x} position={[x, 0, eyeZ]}>
                <M p={[0, 0, 0]} s={[0.15, 0.19, 0.08]} g={G.sphereLo} m={white} />
                <M p={[0, -0.01, 0.03]} s={[0.085, 0.11, 0.04]} g={G.sphereLo} m={black} />
                <M p={[0.015, 0.02, 0.05]} s={[0.025, 0.025, 0.01]} g={G.sphereLo} m={white} />
              </group>
            ))}
          </group>
          <M p={[0, -0.09, HEAD_R - 0.035]} r={[0.3, 0, Math.PI]} g={GEO.smile} m={black} />
          {[-0.2, 0.2].map((x) => <M key={x} p={[x, -0.06, 0.25]} s={[0.08, 0.05, 0.03]} r={[0, x * 3, 0]} g={G.sphereLo} m={mat('#fda4af', 0.6)} />)}
          <Hair look={look} />
          <Accessory look={look} />
        </group>
      </group>
    </group>
  );
}

/** Soft round shadow on the floor under a character. */
export function ContactShadow({ r = 0.55, opacity = 0.35 }: { r?: number; opacity?: number }) {
  const material = geo('cs-mat-geo', () => new THREE.CircleGeometry(1, 24));
  const tex = shadowTexture();
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} scale={[r, r, r]} geometry={material}>
      <meshBasicMaterial map={tex} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

let shadowTex: THREE.Texture | null = null;
function shadowTexture() {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,0.9)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}
