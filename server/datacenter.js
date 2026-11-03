import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_FILES_PER_MISSION = 5000;
const CACHE_MS = 5000;

async function walk(root, onFile, budget = { left: MAX_FILES_PER_MISSION }) {
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (budget.left <= 0) return;
    const full = path.join(root, e.name);
    if (e.isDirectory()) await walk(full, onFile, budget);
    else if (e.isFile()) {
      budget.left--;
      try {
        const st = await fs.stat(full);
        onFile(full, st);
      } catch {}
    }
  }
}

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Storage and usage statistics for the agents' workspace; computed from disk and office state only. */
export class DataCenter {
  constructor(office) {
    this.office = office;
    this.cache = null;
    this.pending = null;
  }

  async stats({ fresh = false } = {}) {
    if (!fresh && this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache;
    this.pending ??= this.compute().finally(() => (this.pending = null));
    this.cache = await this.pending;
    return this.cache;
  }

  async compute() {
    const { workspaceDir, state } = this.office;
    const byDir = new Map(state.missions.map((m) => [path.basename(m.workspace), m]));
    let dirs = [];
    try {
      dirs = (await fs.readdir(workspaceDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {}

    const missions = [];
    const allFiles = [];
    for (const dir of dirs) {
      const root = path.join(workspaceDir, dir);
      let bytes = 0;
      let files = 0;
      let lastModified = 0;
      await walk(root, (full, st) => {
        bytes += st.size;
        files++;
        lastModified = Math.max(lastModified, st.mtimeMs);
        allFiles.push({ path: path.relative(workspaceDir, full), bytes: st.size, modified: st.mtimeMs });
      });
      const m = byDir.get(dir);
      missions.push({ folder: dir, missionId: m?.id ?? null, prompt: m?.prompt ?? null, status: m?.status ?? null, bytes, files, lastModified });
    }
    missions.sort((a, b) => b.bytes - a.bytes);

    const tasks = state.tasks;
    const today = startOfToday();
    const ran = tasks.filter((t) => t.startedAt && t.status !== 'cancelled');
    const models = {};
    for (const t of ran) {
      const key = t.model || t.requestedModel || 'unknown';
      models[key] = (models[key] ?? 0) + 1;
    }

    return {
      at: Date.now(),
      workspaceDir,
      totalBytes: missions.reduce((s, m) => s + m.bytes, 0),
      totalFiles: missions.reduce((s, m) => s + m.files, 0),
      missionCount: state.missions.length,
      folderCount: dirs.length,
      missions,
      largestFiles: [...allFiles].sort((a, b) => b.bytes - a.bytes).slice(0, 8),
      recentFiles: [...allFiles].sort((a, b) => b.modified - a.modified).slice(0, 10),
      tasks: {
        total: tasks.length,
        done: tasks.filter((t) => t.status === 'done').length,
        failed: tasks.filter((t) => t.status === 'failed').length,
        chats: tasks.filter((t) => t.kind === 'chat').length,
      },
      claudeCalls: { total: ran.length, today: ran.filter((t) => t.startedAt >= today).length, simulated: ran.filter((t) => /simulated/.test(t.model ?? '')).length },
      models: Object.entries(models).map(([model, calls]) => ({ model, calls })).sort((a, b) => b.calls - a.calls),
    };
  }

  /** Compact text version of the stats for an agent's prompt. */
  static summary(s) {
    const mb = (b) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
    const lines = [
      `Data center stats (computed ${new Date(s.at).toLocaleString()}):`,
      `- ${s.missionCount} missions on record, ${s.folderCount} workspace folders, ${s.totalFiles} files, ${mb(s.totalBytes)} total.`,
      `- Claude calls: ${s.claudeCalls.total} total, ${s.claudeCalls.today} today (${s.claudeCalls.simulated} simulated). Tasks: ${s.tasks.done} done, ${s.tasks.failed} failed, ${s.tasks.chats} chats.`,
      `- Models used: ${s.models.map((m) => `${m.model} ×${m.calls}`).join(', ') || 'none yet'}.`,
      'Folders by size:',
      ...s.missions.slice(0, 12).map((m) => `- ${m.folder}: ${mb(m.bytes)}, ${m.files} files${m.status ? `, mission ${m.status}` : ''}`),
      'Most recent files:',
      ...s.recentFiles.slice(0, 8).map((f) => `- ${f.path} (${mb(f.bytes)})`),
    ];
    return lines.join('\n');
  }
}
