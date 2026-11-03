import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_LOG = 200;
const MAX_LIST = 2000;

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** True when `p` is `root` or inside it (both must be absolute, normalized paths). */
export function isInside(root, p) {
  const rel = path.relative(root, p);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const realOrResolved = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

const cleanName = (name) => {
  const n = String(name ?? '').normalize('NFC').replace(/[\\/\0]/g, '').replace(/[\x00-\x1f]/g, '').trim().slice(0, 180);
  if (!n || n === '.' || n === '..') throw httpError(400, 'Invalid file name');
  return n;
};

/**
 * Folders the Mac owner shares with paired devices. Every path a client sends is
 * resolved against a share root and checked (after following symlinks) to stay inside it.
 */
export class Files extends EventEmitter {
  constructor({ dataDir, workspaceDir }) {
    super();
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'remote.json');
    this.logFile = path.join(dataDir, 'file-activity.json');
    const home = os.homedir();
    // Never shareable, and no share may contain them: credentials, keys and the office's own data.
    this.forbidden = [dataDir, path.join(home, '.ssh'), path.join(home, 'Library', 'Keychains'), path.join(home, '.claude'), path.join(home, '.aws'), path.join(home, '.gnupg'), path.join(home, '.config')]
      .map(realOrResolved);
    this.home = realOrResolved(home);
    this.shares = [
      { id: 'workspace', name: 'Agent workspace', path: workspaceDir, mode: 'read', builtin: true },
      { id: 'inbox', name: 'Mirage Shared', path: path.join(home, 'Mirage Shared'), mode: 'readwrite', builtin: true },
    ];
    this.log = [];
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const s of saved.shares ?? []) {
        const builtin = this.shares.find((b) => b.id === s.id);
        if (builtin) {
          if (['read', 'readwrite'].includes(s.mode)) builtin.mode = s.mode;
        } else if (s.id && s.path && this.checkShareRoot(s.path, false) === null) {
          this.shares.push({ id: s.id, name: s.name, path: s.path, mode: s.mode === 'readwrite' ? 'readwrite' : 'read', builtin: false });
        }
      }
    } catch {}
    try {
      this.log = JSON.parse(fs.readFileSync(this.logFile, 'utf8')).slice(-MAX_LOG);
    } catch {}
  }

  save() {
    let prev = {};
    try {
      prev = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {}
    const shares = this.shares.map(({ id, name, path: p, mode }) => ({ id, name, path: p, mode }));
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ ...prev, shares }, null, 2), { mode: 0o600 });
  }

  /** Returns an error message when `p` must not be shared, otherwise null. */
  checkShareRoot(p, mustExist = true) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return 'Use an absolute folder path';
    let real;
    try {
      real = fs.realpathSync(p);
      if (!fs.statSync(real).isDirectory()) return 'Not a folder';
    } catch {
      if (mustExist) return 'Folder not found';
      real = path.resolve(p);
    }
    if (real === path.parse(real).root) return 'The whole disk cannot be shared';
    if (real === this.home || isInside(real, this.home)) return 'Your whole home folder cannot be shared; pick a subfolder';
    for (const f of this.forbidden) {
      if (isInside(f, real)) return 'This folder holds private keys, credentials or office data and cannot be shared';
      if (isInside(real, f)) return 'This folder contains private keys, credentials or office data and cannot be shared';
    }
    return null;
  }

  addShare({ name, path: p, mode }) {
    const err = this.checkShareRoot(p);
    if (err) throw httpError(400, err);
    const real = fs.realpathSync(p);
    if (this.shares.some((s) => realOrResolved(s.path) === real)) throw httpError(400, 'Already shared');
    const share = { id: `s_${crypto.randomBytes(3).toString('hex')}`, name: String(name || path.basename(real)).slice(0, 40), path: real, mode: mode === 'readwrite' ? 'readwrite' : 'read', builtin: false };
    this.shares.push(share);
    this.save();
    this.emit('change');
    return share;
  }

  updateShare(id, { mode }) {
    const s = this.share(id);
    if (['read', 'readwrite'].includes(mode)) s.mode = mode;
    this.save();
    this.emit('change');
  }

  removeShare(id) {
    const s = this.share(id);
    if (s.builtin) throw httpError(400, 'Built-in shares can be set to read-only but not removed');
    this.shares = this.shares.filter((x) => x.id !== id);
    this.save();
    this.emit('change');
  }

  share(id) {
    const s = this.shares.find((x) => x.id === id);
    if (!s) throw httpError(404, 'Unknown shared folder');
    return s;
  }

  publicShares({ withPaths }) {
    return this.shares.map((s) => ({ id: s.id, name: s.name, mode: s.mode, builtin: s.builtin, ...(withPaths ? { path: s.path } : {}) }));
  }

  /** Effective access for a viewer: Mac gets the share's own mode, devices the lower of share mode and their permission. */
  access(viewer, share) {
    if (viewer.role === 'mac') return share.mode;
    const p = viewer.device.permissions.files?.[share.id] ?? 'none';
    if (p === 'none') return 'none';
    return p === 'readwrite' && share.mode === 'readwrite' ? 'readwrite' : 'read';
  }

  async root(share) {
    if (share.id === 'inbox') await fsp.mkdir(share.path, { recursive: true });
    const err = this.checkShareRoot(share.path);
    if (err) throw httpError(403, err);
    return fsp.realpath(share.path);
  }

  /** Resolves a client-supplied relative path inside a share. Rejects `..`, absolute paths and symlink escapes. */
  async resolve(share, rel, { mustExist = true } = {}) {
    const root = await this.root(share);
    const r = String(rel ?? '').replace(/\\/g, '/');
    if (r.includes('\0')) throw httpError(400, 'Invalid path');
    const parts = r.split('/').filter((x) => x && x !== '.');
    if (parts.some((x) => x === '..')) throw httpError(400, 'Path traversal is not allowed');
    const target = path.resolve(root, ...parts);
    if (!isInside(root, target)) throw httpError(400, 'Path escapes the shared folder');
    if (!mustExist) {
      const parent = await fsp.realpath(path.dirname(target)).catch(() => {
        throw httpError(404, 'Folder not found');
      });
      if (!isInside(root, parent)) throw httpError(403, 'Path escapes the shared folder');
      return { root, abs: path.join(parent, path.basename(target)), rel: parts.join('/') };
    }
    const real = await fsp.realpath(target).catch(() => {
      throw httpError(404, 'Not found');
    });
    if (!isInside(root, real)) throw httpError(403, 'Link points outside the shared folder');
    if (this.forbidden.some((f) => isInside(f, real))) throw httpError(403, 'Forbidden');
    return { root, abs: real, rel: parts.join('/') };
  }

  record(viewer, action, share, rel, extra = {}) {
    const entry = { t: Date.now(), who: viewer.role === 'mac' ? 'Mac' : viewer.device.name, deviceId: viewer.device?.id ?? null, action, share: share.id, path: rel, ...extra };
    this.log.push(entry);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    fs.writeFile(this.logFile, JSON.stringify(this.log), { mode: 0o600 }, () => {});
    this.emit('change');
  }

  async list(share, rel) {
    const { abs, rel: clean } = await this.resolve(share, rel);
    const st = await fsp.stat(abs);
    if (!st.isDirectory()) throw httpError(400, 'Not a folder');
    const entries = (await fsp.readdir(abs, { withFileTypes: true })).slice(0, MAX_LIST);
    const items = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(abs, e.name);
      try {
        const s = await fsp.lstat(full);
        if (s.isSymbolicLink()) continue;
        items.push({ name: e.name, dir: s.isDirectory(), size: s.isDirectory() ? null : s.size, modified: s.mtimeMs });
      } catch {}
    }
    items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    return { path: clean, items };
  }

  async fileFor(share, rel) {
    const { abs, rel: clean } = await this.resolve(share, rel);
    const st = await fsp.stat(abs);
    if (!st.isFile()) throw httpError(400, 'Not a file');
    return { abs, rel: clean, size: st.size };
  }

  async uniqueTarget(dirAbs, name) {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 0; i < 1000; i++) {
      const candidate = path.join(dirAbs, i ? `${base} (${i})${ext}` : name);
      try {
        await fsp.lstat(candidate);
      } catch {
        return candidate;
      }
    }
    throw httpError(409, 'Too many files with that name');
  }

  /** Streams a request body into `dir` inside a readwrite share, capped at MAX_UPLOAD_BYTES. */
  async upload(share, dirRel, filename, req) {
    const name = cleanName(filename);
    const { abs: dir, root } = await this.resolve(share, dirRel);
    if (!(await fsp.stat(dir)).isDirectory()) throw httpError(400, 'Not a folder');
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) throw httpError(413, 'File is larger than 200 MB');
    const target = await this.uniqueTarget(dir, name);
    if (!isInside(root, target)) throw httpError(403, 'Path escapes the shared folder');
    const temp = path.join(dir, `.upload-${crypto.randomBytes(6).toString('hex')}`);
    let bytes = 0;
    const limiter = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        if (bytes > MAX_UPLOAD_BYTES) return cb(httpError(413, 'File is larger than 200 MB'));
        cb(null, chunk);
      },
    });
    try {
      await pipeline(req, limiter, fs.createWriteStream(temp, { flags: 'wx', mode: 0o644 }));
      await fsp.rename(temp, target);
    } catch (err) {
      await fsp.rm(temp, { force: true });
      throw err.status ? err : httpError(400, `Upload failed: ${err.message}`);
    }
    return { name: path.basename(target), size: bytes };
  }

  async mkdir(share, dirRel, name) {
    const { abs: dir, root } = await this.resolve(share, dirRel);
    const target = path.join(dir, cleanName(name));
    if (!isInside(root, target)) throw httpError(403, 'Path escapes the shared folder');
    await fsp.mkdir(target).catch((e) => {
      throw httpError(400, e.code === 'EEXIST' ? 'Already exists' : e.message);
    });
  }

  /** Deletes a file or an empty folder. */
  async remove(share, rel) {
    const { abs, root } = await this.resolve(share, rel);
    if (abs === root) throw httpError(400, 'The shared folder itself cannot be deleted');
    const st = await fsp.lstat(abs);
    if (st.isDirectory()) {
      await fsp.rmdir(abs).catch((e) => {
        throw httpError(400, e.code === 'ENOTEMPTY' ? 'Folder is not empty' : e.message);
      });
    } else await fsp.unlink(abs);
  }

  /** Copies a shared file into `<mission workspace>/inbox/`. */
  async copyToMission(share, rel, workspace) {
    const { abs, size } = await this.fileFor(share, rel);
    if (size > MAX_UPLOAD_BYTES) throw httpError(413, 'File is larger than 200 MB');
    const inbox = path.join(workspace, 'inbox');
    await fsp.mkdir(inbox, { recursive: true });
    const target = await this.uniqueTarget(inbox, path.basename(abs));
    await fsp.copyFile(abs, target, fs.constants.COPYFILE_EXCL);
    return { name: path.basename(target), path: path.relative(workspace, target) };
  }
}
