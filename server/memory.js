// Local memory for small questions. Vectors are built on this Mac, so a repeat
// or a "what happened" question can be answered without calling Claude.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIM = 256;
const MAX_RECORDS = 400;
const NOTE = '_From the office memory. No new model call._';

const STOP = new Set(`a an the of to and or for with from in on at by is are was were be been being it this that these those i you we they he she my our your their me us do did does doing done what which who how when where why not no yes just about into over after before than then so if as can could should would will about`.split(' '));
const RECALL_WORDS = new Set('happened happen happening last latest recent previous thing things asked ask finished finish ready next status remind result results job jobs request requests mission missions already told said wrote know summary summarize'.split(' '));

/** Questions whose answer changes by the minute: always ask again, never answer from memory. */
const LIVE_RE = /\b(e-?mails?|inbox|gmail|mail|unread|messages?|dms?|notifications?|calendar|meetings?|schedule|news|weather|prices?|stocks?|today|tonight|tomorrow|right now|this (morning|week|month)|jobs? (posted|openings)|new jobs)\b/i;
/** An answer that says the work could not be done. Replaying it would repeat the failure. */
const FAILED_RE = /\b(couldn'?t|could not|can'?t|cannot|unable to|was(n'?t| not) able|not available|isn'?t available|aren'?t available|weren'?t available|no access|blocked|failed|need (a little )?more (detail|information)|please (tell|clarify|confirm|paste|send))\b/i;
export const looksFailed = (text) => FAILED_RE.test(String(text ?? '').slice(0, 400));

/** Requests to make something (code, a page, a file, a post). Those always do the work; a stored answer can't stand in for it. */
const MAKE_RE = /\b(html|css|javascript|code|script|website|web ?site|web ?page|landing page|web ?app|app|build|prototype|file|files|document|docx|pdf|pptx|slides?|deck|spreadsheet|xlsx|csv|instagram|insta|post|carousel|reel|caption|image|picture)\b/i;
export const asksToMake = (question) => MAKE_RE.test(String(question ?? ''));

/** Only a finished answer is worth repeating: not a partial one, not one that made files or a post. */
export function worthRemembering(m) {
  if (!m || m.status !== 'done' || m.simulation || m.fromMemory || !m.finalReport) return false;
  if (m.result && m.result.verdict !== 'ready') return false;
  if (m.files?.length || m.line || m.repoId || m.blueprint) return false;
  return !asksToMake(m.prompt) && !looksFailed(m.finalReport);
}

const LATEST_RE = /\b(last|latest|most recent|previous|just asked|what happened|is it (done|finished|ready)|what (should|do) i do next|what to do next)\b/i;

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export const contentWords = (text) => [...new Set(
  String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').map(stem).filter((w) => w.length >= 2 && !STOP.has(w)),
)];

export function embed(text) {
  const v = new Float64Array(DIM);
  const toks = contentWords(text);
  if (!toks.length) return Array.from(v);
  const counts = new Map();
  for (const t of toks) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [t, n] of counts) {
    const h = hash(t);
    v[h % DIM] += ((h & 1) ? 1 : -1) * (1 + Math.log(n));
  }
  for (let i = 0; i < toks.length - 1; i++) {
    const h = hash(`${toks[i]}_${toks[i + 1]}`);
    v[h % DIM] += ((h & 1) ? 1 : -1) * 0.6;
  }
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Array.from(v, (x) => Math.round((x / norm) * 1000) / 1000);
}

/** How close two questions are, using only the questions — not the long saved answer. */
function questionSimilarity(a, b) {
  const A = contentWords(a);
  const B = new Set(contentWords(b));
  if (!A.length || !B.size) return { shared: 0, coverage: 0, jaccard: 0 };
  const shared = A.filter((w) => B.has(w)).length;
  const union = new Set([...A, ...B]).size;
  return { shared, coverage: shared / A.length, jaccard: union ? shared / union : 0 };
}

const stripNote = (text) => String(text ?? '').replace(/\n+_From the office memory[\s\S]*$/, '').trim();

export function spoken(record) {
  const body = stripNote(record?.text);
  return body ? `${body}\n\n${NOTE}` : NOTE;
}

/** Keep the part a person can act on, not a long research dump. */
export function briefText(report) {
  const text = stripNote(report);
  if (!text) return '';
  if (text.startsWith('**What happened**') && text.length < 1800) return text;
  const lines = text.split('\n');
  const opening = lines.map((l) => l.trim()).find(Boolean) ?? '';
  const start = lines.findIndex((l) => /\*\*What I did/.test(l));
  if (start >= 0) {
    const end = lines.findIndex((l, i) => i > start && l.trim() && !l.trim().startsWith('-'));
    return [`**What happened**\n${opening}`, lines.slice(start, end === -1 ? undefined : end).join('\n').trim()].filter(Boolean).join('\n\n');
  }
  return text.slice(0, 1200);
}

export class Memory {
  constructor(file) {
    this.file = file;
    this.records = [];
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(saved)) this.records = saved;
    } catch { /* first run */ }
    let dirty = false;
    // Drop failed answers, and stored answers to requests that should always be done afresh.
    const kept = this.records.filter((r) => !looksFailed(r.text) && !(r.kind === 'briefing' && asksToMake(r.question)));
    if (kept.length !== this.records.length) {
      this.records = kept;
      dirty = true;
    }
    for (const r of this.records) {
      if (r.v === 2 && r.textVector) continue;
      r.vector = embed(r.question);
      r.textVector = embed(String(r.text ?? '').slice(0, 800));
      r.v = 2;
      dirty = true;
    }
    if (dirty && this.records.length) this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.records));
    fs.renameSync(tmp, this.file);
  }

  key(rec) {
    return `${rec.agentId}|${rec.kind}|${contentWords(rec.question).join(' ')}`;
  }

  /** Stores one answer or briefing. Returns true when the file changed. */
  remember(rec) {
    const question = String(rec.question ?? '').trim().slice(0, 500);
    const text = stripNote(rec.text).slice(0, 4000);
    if (!question || !text || !rec.agentId) return false;
    // Never keep "I couldn't…" answers; the next attempt should really try again.
    if (looksFailed(text)) return false;
    const next = {
      id: rec.id || `mem_${crypto.randomBytes(4).toString('hex')}`,
      agentId: rec.agentId,
      kind: rec.kind === 'briefing' ? 'briefing' : 'answer',
      question,
      text,
      v: 2,
      vector: embed(question),
      textVector: embed(text.slice(0, 800)),
      missionId: rec.missionId ?? null,
      workspace: rec.workspace ?? null,
      at: rec.at || Date.now(),
    };
    const k = this.key(next);
    const prev = this.records.findIndex((r) => this.key(r) === k);
    if (prev >= 0) {
      if (this.records[prev].text === next.text) return false;
      next.id = this.records[prev].id;
      this.records[prev] = next;
    } else {
      this.records.push(next);
      if (this.records.length > MAX_RECORDS) this.records.splice(0, this.records.length - MAX_RECORDS);
    }
    this.save();
    return true;
  }

  latestBriefing() {
    return [...this.records].reverse().find((r) => r.kind === 'briefing') ?? null;
  }

  /**
   * Best stored note for this question, or null when nothing is close enough.
   * A question about "the last thing" uses the newest briefing.
   */
  search(question, { agentId } = {}) {
    if (asksToMake(question)) return null;
    if (LIVE_RE.test(question)) return null;
    const topical = contentWords(question).filter((w) => !RECALL_WORDS.has(w));
    if (LATEST_RE.test(question) && topical.length <= 1) {
      const latest = this.latestBriefing();
      if (latest) return { ...latest, score: 1 };
    }
    let best = null;
    for (const rec of this.records) {
      const sim = questionSimilarity(question, rec.question);
      // The stored question has to be about the same thing. Sharing one word such as "agent" is not enough.
      if (sim.shared < 2 || sim.coverage < 0.67 || sim.jaccard < 0.5) continue;
      const score = sim.jaccard + (agentId && rec.agentId === agentId ? 0.02 : 0);
      if (!best || score > best.score) best = { ...rec, score, shared: sim.shared };
    }
    return best;
  }

  /** Fills memory from jobs and answers the office already paid for. */
  backfill({ missions = [], conversations = {} } = {}) {
    let changed = false;
    for (const m of missions) {
      if (!worthRemembering(m)) continue;
      const before = this.records.length;
      const wrote = this.remember({
        agentId: 'maya',
        kind: 'briefing',
        question: m.prompt,
        text: briefText(m.finalReport),
        missionId: m.id,
        workspace: m.workspace,
        at: m.finishedAt || m.createdAt,
      });
      if (wrote || this.records.length !== before) changed = true;
    }
    for (const [agentId, list] of Object.entries(conversations)) {
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (c.status !== 'done' || !c.answer || c.source === 'memory') continue;
        if (this.remember({ agentId, kind: 'answer', question: c.question, text: c.answer, at: c.answeredAt || c.t })) changed = true;
      }
    }
    return changed;
  }
}
