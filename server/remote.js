import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const COOKIE = 'office_device';
const PAIR_TTL_MS = 5 * 60 * 1000;
const PAIR_MAX_BAD = 5;
const PAIR_RATE = { windowMs: 60 * 1000, max: 5 };
const LAST_SEEN_EVERY_MS = 60 * 1000;
const MAX_DEVICES = 20;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newId = (prefix) => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;

const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export const isLoopbackAddr = (addr) => LOOPBACK_ADDRS.has(addr);
export const isLocalHostHeader = (host) => LOCAL_HOST_RE.test(host ?? '');

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** LAN / Tailscale addresses other devices can use to reach this Mac. */
export function lanAddresses() {
  let ifaces = {};
  try {
    ifaces = os.networkInterfaces();
  } catch {
    return [];
  }
  const out = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const [x, y] = a.address.split('.').map(Number);
      const tailscale = x === 100 && y >= 64 && y <= 127;
      if (a.address.startsWith('169.254.')) continue;
      out.push({ address: a.address, iface: name, kind: tailscale ? 'tailscale' : 'lan' });
    }
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'lan' ? -1 : 1));
}

const DEFAULT_PERMISSIONS = { missions: true, ask: true, files: { workspace: 'read', inbox: 'readwrite' } };

/**
 * Remote access for paired phones: on/off switch, pairing codes, device tokens and per-device permissions.
 * Device tokens are never stored; only their SHA-256 hash is kept in data/devices.json.
 */
export class Remote extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = dataDir;
    this.devicesFile = path.join(dataDir, 'devices.json');
    this.settingsFile = path.join(dataDir, 'remote.json');
    this.devices = [];
    this.settings = { enabled: false, requireMacApproval: true };
    this.pairing = null;
    this.pairHits = new Map();
    this.listening = false;
    this.listenError = null;
    try {
      const d = JSON.parse(fs.readFileSync(this.devicesFile, 'utf8'));
      if (Array.isArray(d)) this.devices = d.filter((x) => x && x.id && x.tokenHash);
    } catch {}
    try {
      const s = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      if (typeof s.requireMacApproval === 'boolean') this.settings.requireMacApproval = s.requireMacApproval;
      if (typeof s.enabled === 'boolean') this.settings.enabled = s.enabled;
    } catch {}
  }

  saveDevices() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.devicesFile, JSON.stringify(this.devices, null, 2), { mode: 0o600 });
  }

  saveSettings() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const prev = (() => {
      try {
        return JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      } catch {
        return {};
      }
    })();
    fs.writeFileSync(this.settingsFile, JSON.stringify({ ...prev, ...this.settings }, null, 2), { mode: 0o600 });
  }

  update(patch) {
    if (typeof patch.enabled === 'boolean') this.settings.enabled = patch.enabled;
    if (typeof patch.requireMacApproval === 'boolean') this.settings.requireMacApproval = patch.requireMacApproval;
    if (!this.settings.enabled) this.pairing = null;
    this.saveSettings();
    this.emit('change');
    this.emit('settings', this.settings);
  }

  // ---------- pairing ----------

  startPairing(port) {
    if (!this.settings.enabled) throw new Error('Turn on remote access first');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const host = lanAddresses()[0]?.address;
    this.pairing = {
      code,
      expiresAt: Date.now() + PAIR_TTL_MS,
      bad: 0,
      url: host ? `http://${host}:${port}/pair?code=${code}` : null,
    };
    this.emit('change');
    return this.pairing;
  }

  cancelPairing() {
    this.pairing = null;
    this.emit('change');
  }

  /** Sliding-window limit on pairing attempts per IP. Returns false when over the limit. */
  allowPairAttempt(ip) {
    const now = Date.now();
    const hits = (this.pairHits.get(ip) ?? []).filter((t) => now - t < PAIR_RATE.windowMs);
    hits.push(now);
    this.pairHits.set(ip, hits);
    if (this.pairHits.size > 1000) this.pairHits.clear();
    return hits.length <= PAIR_RATE.max;
  }

  /** Exchanges a valid one-time code for a new device token (returned once, stored hashed). */
  pair(code, name, { ip, userAgent }) {
    if (!this.settings.enabled) throw Object.assign(new Error('Remote access is off'), { status: 403 });
    const p = this.pairing;
    if (!p || Date.now() > p.expiresAt) {
      this.pairing = null;
      this.emit('change');
      throw Object.assign(new Error('No active pairing code. Create a new one on the Mac.'), { status: 400 });
    }
    const given = Buffer.from(String(code ?? '').replace(/\D/g, '').padEnd(6, 'x').slice(0, 6));
    const ok = crypto.timingSafeEqual(given, Buffer.from(p.code));
    if (!ok) {
      p.bad++;
      if (p.bad >= PAIR_MAX_BAD) {
        this.pairing = null;
        this.emit('change');
        throw Object.assign(new Error('Too many wrong codes. This code is now locked; create a new one on the Mac.'), { status: 403 });
      }
      this.emit('change');
      throw Object.assign(new Error('Wrong code'), { status: 400 });
    }
    if (this.devices.length >= MAX_DEVICES) throw Object.assign(new Error('Too many paired devices; revoke one on the Mac'), { status: 400 });
    this.pairing = null;
    const token = crypto.randomBytes(32).toString('base64url');
    const device = {
      id: newId('dev'),
      name: String(name ?? '').replace(/[^\p{L}\p{N} '’._-]/gu, '').trim().slice(0, 40) || 'Phone',
      tokenHash: sha256(token),
      createdAt: Date.now(),
      lastSeen: Date.now(),
      lastIp: ip,
      userAgent: String(userAgent ?? '').slice(0, 160),
      permissions: structuredClone(DEFAULT_PERMISSIONS),
    };
    this.devices.push(device);
    this.saveDevices();
    this.emit('change');
    return { device, token };
  }

  // ---------- devices ----------

  deviceForToken(token) {
    if (!token || typeof token !== 'string' || token.length > 100) return null;
    const hash = Buffer.from(sha256(token));
    return this.devices.find((d) => crypto.timingSafeEqual(Buffer.from(d.tokenHash), hash)) ?? null;
  }

  touch(device, ip) {
    if (Date.now() - device.lastSeen < LAST_SEEN_EVERY_MS && device.lastIp === ip) return;
    device.lastSeen = Date.now();
    device.lastIp = ip;
    this.saveDevices();
    this.emit('change');
  }

  revoke(id) {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length === before) throw new Error('Unknown device');
    this.saveDevices();
    this.emit('change');
    this.emit('revoked', id);
  }

  setPermissions(id, patch, shareIds) {
    const d = this.devices.find((x) => x.id === id);
    if (!d) throw new Error('Unknown device');
    const p = d.permissions;
    if (typeof patch.missions === 'boolean') p.missions = patch.missions;
    if (typeof patch.ask === 'boolean') p.ask = patch.ask;
    if (patch.files && typeof patch.files === 'object') {
      for (const [share, mode] of Object.entries(patch.files)) {
        if (shareIds.includes(share) && ['none', 'read', 'readwrite'].includes(mode)) p.files[share] = mode;
      }
    }
    if (typeof patch.name === 'string' && patch.name.trim()) d.name = patch.name.replace(/[^\p{L}\p{N} '’._-]/gu, '').trim().slice(0, 40);
    this.saveDevices();
    this.emit('change');
  }

  publicDevices() {
    return this.devices.map(({ tokenHash, ...d }) => d);
  }
}
