import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Price before work, a hard cap during it, and a guard against paying for the same fix twice.
 *
 * The quote prices every planned step from what this office's own finished tasks cost (the median of
 * at least 3 like it), or from typical costs when there is no history yet. Costs have a long tail,
 * so the quote is a range and the cap, not the estimate, is what protects the CEO.
 */

const TIER_SCALE = { haiku: 1, sonnet: 3, opus: 5, other: 3 };
/** Typical cost of one step on Haiku, from real jobs. Other models scale by TIER_SCALE. */
const TYPICAL = {
  plan: 0.01,
  final: 0.03,
  blueprint: 0.16,
  'work:research': 0.08,
  'work:execution': 0.55,
  'work:quality': 0.1,
  'work:design': 0.05,
  'work:docs': 0.03,
  'work:assistant': 0.03,
  work: 0.05,
};
const MIN_SAMPLES = 3;
const LOW = 0.6;
const HIGH = 1.8;
const MIN_HEADROOM = 0.5;

export function tierOf(model) {
  const m = String(model ?? '').toLowerCase();
  if (m.includes('haiku')) return 'haiku';
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  return 'other';
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const cents = (usd) => Math.round(usd * 100) / 100;
const stepKey = (kind, team) => (kind === 'work' ? `work:${team}` : kind);

/** Median cost of each kind of step, by model tier, from finished tasks. `teamOf` maps an agent id to its team. */
export function costHistory(tasks, teamOf) {
  const groups = {};
  for (const t of tasks ?? []) {
    if (t.status !== 'done' || !(t.costUsd > 0) || !['plan', 'final', 'blueprint', 'work'].includes(t.kind)) continue;
    const key = `${stepKey(t.kind, teamOf(t.agentId))}|${tierOf(t.model || t.requestedModel)}`;
    (groups[key] ??= []).push(t.costUsd);
  }
  return Object.fromEntries(Object.entries(groups).filter(([, v]) => v.length >= MIN_SAMPLES).map(([k, v]) => [k, median(v)]));
}

function stepCost(kind, team, model, history) {
  const tier = tierOf(model);
  const key = stepKey(kind, team);
  const seen = history[`${key}|${tier}`];
  if (seen != null) return { usd: seen, fromHistory: true };
  return { usd: (TYPICAL[key] ?? TYPICAL[kind] ?? TYPICAL.work) * TIER_SCALE[tier], fromHistory: false };
}

/**
 * The quote for a planned job. `spentUsd` is what planning already cost. Returns the estimate, a range,
 * the cap the job may not pass, and one line per step so the CEO can see where the money goes.
 */
export function quoteJob({ assignments, cfg, history = {}, spentUsd = 0, blueprint = false }) {
  const lines = [];
  let fromHistory = 0;
  let steps = 0;
  const add = (label, kind, team, model, count = 1) => {
    const c = stepCost(kind, team, model, history);
    lines.push({ label, usd: cents(c.usd * count) });
    steps += count;
    if (c.fromHistory) fromHistory += count;
  };
  for (const a of assignments ?? []) {
    const n = Math.max(1, a.members?.length ?? 1);
    if (a.team === 'design' && blueprint) add(`${a.squad || 'Design'}: blueprint`, 'blueprint', 'design', cfg.teamModels?.design);
    else add(`${a.squad || a.team}${n > 1 ? ` (${n} people)` : ''}`, 'work', a.team, cfg.teamModels?.[a.team] || cfg.workerModel, n);
  }
  add('Maya: final report', 'final', 'management', cfg.workerModel);
  const work = lines.reduce((s, l) => s + l.usd, 0);
  const estimateUsd = cents(spentUsd + work);
  const lowUsd = cents(spentUsd + work * LOW);
  const highUsd = cents(spentUsd + work * HIGH);
  return {
    estimateUsd,
    lowUsd,
    highUsd,
    capUsd: cents(Math.max(highUsd, estimateUsd + MIN_HEADROOM)),
    spentAtQuoteUsd: cents(spentUsd),
    lines,
    basis: fromHistory === 0 ? 'typical' : fromHistory === steps ? 'history' : 'mixed',
    at: Date.now(),
  };
}

/** How much more a paused job may spend when the CEO says "keep going": half the quote, at least $0.50. */
export function capRaise(quote) {
  return cents(Math.max(MIN_HEADROOM, (quote?.estimateUsd ?? 1) / 2));
}

// ---------- the fix-loop guard ----------

/** "Fix the issues", "still broken", "it doesn't work": a request to repair earlier work. */
const FIX = /\b(fix|fixes|fixed|repair|bug|bugs|broken|still (not|doesn'?t|isn'?t)|doesn'?t work|not working|isn'?t working|error|errors|issue|issues|wrong)\b/i;
export const isFixRequest = (prompt) => FIX.test(String(prompt ?? ''));

/** The earlier jobs this one builds on, newest first, following carriedFrom. Stops at 10 or a loop. */
export function chainOf(missions, startId) {
  const byId = new Map((missions ?? []).map((m) => [m.id, m]));
  const out = [];
  const seen = new Set();
  for (let m = byId.get(startId); m && !seen.has(m.id) && out.length < 10; m = byId.get(m.carriedFrom)) {
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/**
 * Whether a new fix request should wait for the CEO. `earlier` is the job it builds on. Holds when the
 * last fix changed no files (the "it says fixed but nothing changed" trap), or when this would be the
 * third fix in a row. Returns { reason, fixes, spentUsd } or null.
 */
export function loopCheck(missions, earlier, prompt) {
  if (!earlier || !isFixRequest(prompt)) return null;
  const chain = chainOf(missions, earlier.id);
  const fixes = [];
  for (const m of chain) {
    if (!m.isFix) break;
    fixes.push(m);
  }
  const spentUsd = cents(fixes.reduce((s, m) => s + (m.costUsd || 0), 0));
  const last = fixes[0];
  if (last && last.status === 'done' && last.changedFiles === 0) {
    return { reason: 'no-change', fixes: fixes.length, spentUsd, text: `The last fix ("${clip(last.prompt, 70)}") finished without changing any files, so asking the same way again will likely change nothing again.` };
  }
  if (fixes.length >= 2) {
    return { reason: 'repeat', fixes: fixes.length, spentUsd, text: `This would be fix number ${fixes.length + 1} in a row on this work. The last ${fixes.length} cost $${spentUsd.toFixed(2)} together.` };
  }
  return null;
}

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// ---------- did the job change anything? ----------

const SKIP_DIR = new Set(['from-earlier-job', '.drafts', 'node_modules', '.git', '.next', 'dist', '.mirage']);
const SKIP_FILE = /^(BLUEPRINT\.md|blueprint\.json|ANSWER\.md|TEAM-NOTES\.md|\.DS_Store)$/;
const MAX_FILES = 3000;
const MAX_BYTES = 8 * 1024 * 1024;

/** A hash of every work file in a job folder: { "index.html": "sha1…" }. Notes and copies of earlier work are left out. */
export function digestFolder(dir) {
  const out = {};
  let count = 0;
  const walk = (abs, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (count >= MAX_FILES) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      const p = path.join(abs, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIR.has(e.name)) walk(p, r);
      } else if (e.isFile() && !SKIP_FILE.test(e.name)) {
        try {
          const st = fs.statSync(p);
          out[r] = st.size > MAX_BYTES ? `size:${st.size}:${st.mtimeMs}` : crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');
          count += 1;
        } catch {}
      }
    }
  };
  walk(dir, '');
  return out;
}

/** How many files were added, changed or removed between two digests. */
export function countChanges(before, after) {
  let n = 0;
  for (const [f, h] of Object.entries(after)) if (before[f] !== h) n += 1;
  for (const f of Object.keys(before)) if (!(f in after)) n += 1;
  return n;
}
