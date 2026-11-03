import * as THREE from 'three';
import type { TeamId } from '../types';

export const FLOOR_H = 3.4;
export const SLAB = 0.22;
export const FLOORS_COUNT = 9;
export const PLATE = { x0: -9, x1: 9, z0: -4, z1: 4.4 };
export const DESK_Z = -1.0;
export const SEAT_Z = -1.72;
export const AISLE_Z = 1.6;
export const ELEV = { x: 7.9, z: 1.6, doorX: 6.6 };
export const TOWER_H = FLOORS_COUNT * FLOOR_H;
/** Uniform scale applied to every character. */
export const PERSON_SCALE = 1.25;

export const floorY = (i: number) => i * FLOOR_H + SLAB;
export const at = (floor: number, x: number, z: number) => new THREE.Vector3(x, floorY(floor), z);

export type FloorKind = 'lobby' | 'quality' | 'execution' | 'servers' | 'design' | 'research' | 'cafe' | 'manager' | 'leadership';

export interface FloorDef {
  index: number;
  label: string;
  name: string;
  kind: FloorKind;
  teams: TeamId[];
  color: string;
}

export const FLOORS: FloorDef[] = [
  { index: 0, label: '1F', name: 'Lobby', kind: 'lobby', teams: [], color: '#d6b98c' },
  { index: 1, label: '2F', name: 'Quality & Docs', kind: 'quality', teams: ['quality', 'docs'], color: '#22c55e' },
  { index: 2, label: '3F', name: 'Execution', kind: 'execution', teams: ['execution'], color: '#f97316' },
  { index: 3, label: '4F', name: 'Data Center', kind: 'servers', teams: ['infra'], color: '#22d3ee' },
  { index: 4, label: '5F', name: 'Design Studio', kind: 'design', teams: ['design'], color: '#14b8a6' },
  { index: 5, label: '6F', name: 'Research Lab', kind: 'research', teams: ['research'], color: '#0ea5e9' },
  { index: 6, label: '7F', name: 'Concierge & Café', kind: 'cafe', teams: ['assistant'], color: '#f43f5e' },
  { index: 7, label: '8F', name: "Manager's Office", kind: 'manager', teams: ['management'], color: '#a855f7' },
  { index: 8, label: '9F', name: 'Leadership', kind: 'leadership', teams: ['leadership'], color: '#eab308' },
];

export interface Seat {
  floor: number;
  x: number;
  /** Half-width of the desk plus clearance: how far to the side people step to get out / stand next to it. */
  reach: number;
  desk: 'std' | 'exec' | 'manager' | 'console' | 'reception';
  /** Seat depth. Defaults to the usual desk line. */
  z?: number;
}

/** Where each agent's desk is. Everyone sits at SEAT_Z facing the street (+z). */
export const SEATS: Record<string, Seat> = {
  elena: { floor: 8, x: -6, reach: 1.1, desk: 'exec' },
  arjun: { floor: 8, x: -2.5, reach: 1.1, desk: 'exec' },
  victor: { floor: 8, x: 1, reach: 1.1, desk: 'exec' },
  maya: { floor: 7, x: -2.5, reach: 1.5, desk: 'manager' },
  ravi: { floor: 5, x: -6.5, reach: 0.95, desk: 'std' },
  lena: { floor: 5, x: -3.5, reach: 0.95, desk: 'std' },
  omar: { floor: 5, x: -0.5, reach: 0.95, desk: 'std' },
  zara: { floor: 5, x: 2.5, reach: 0.95, desk: 'std' },
  noah: { floor: 4, x: -5, reach: 0.95, desk: 'std' },
  mei: { floor: 4, x: -2, reach: 0.95, desk: 'std' },
  dev: { floor: 3, x: -6.4, reach: 1.3, desk: 'console' },
  sofia: { floor: 2, x: -5.5, reach: 0.95, desk: 'std' },
  kenji: { floor: 2, x: -2.5, reach: 0.95, desk: 'std' },
  aisha: { floor: 2, x: 0.5, reach: 0.95, desk: 'std' },
  priya: { floor: 1, x: -5, reach: 0.95, desk: 'std' },
  diego: { floor: 1, x: 0, reach: 0.95, desk: 'std' },
  nora: { floor: 6, x: 4.6, reach: 0.95, desk: 'std' },
  leo: { floor: 6, x: 6.4, reach: 0.95, desk: 'std' },
  ava: { floor: 6, x: 2.8, reach: 0.95, desk: 'std' },
  samira: { floor: 0, x: 0, z: -1.55, reach: 1.9, desk: 'reception' },
};

export const CAFE_SPOTS = [
  { floor: 6, x: -4.6, z: -1.6 },
  { floor: 6, x: -3.2, z: -1.6 },
  { floor: 6, x: 1.2, z: 0.3 },
  { floor: 6, x: 3.8, z: 0.3 },
];

/** Seats on the lobby sofas and armchairs. `face` is the way the person looks while sitting. */
export const LOBBY_SPOTS = [
  { floor: 0, x: -6.55, z: -2.72, face: 0 },
  { floor: 0, x: -5.45, z: -2.72, face: 0 },
  { floor: 0, x: -7.72, z: -1.6, face: Math.PI / 2 },
  { floor: 0, x: -0.35, z: 3.05, face: 0 },
  { floor: 0, x: 0.75, z: 3.05, face: 0 },
  { floor: 0, x: 2.55, z: 3.22, face: -0.4 },
];
