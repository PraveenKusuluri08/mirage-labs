import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, COMPANY, TEAMS, agentById } from './roster.js';
import { AbortError, runClaude, runMock } from './claudeRunner.js';
import { CODEX_MODEL_FALLBACK, listCodexModels, runCodex } from './codexRunner.js';
import * as P from './prompts.js';
import * as mock from './mock.js';
import { DataCenter } from './datacenter.js';
import { Assistant } from './assistant.js';
import { Memory, briefText, contentWords, spoken, worthRemembering } from './memory.js';
import { isInside } from './files.js';
import { Documents } from './documents.js';
import { Connectors } from './connectors.js';
import { EDITIONS, Studio } from './studio.js';
import { Activity } from './activity.js';
import { macNotify } from './notify.js';
import { LINES, assemble, lineFor, newLine, publicLines, runLine } from './lines.js';
import { AGENT_GIT_DENY, Repos } from './repos.js';
import { makeRequested, wantedFormats } from './convert.js';
import { Images } from './images.js';
import { Skills } from './skills.js';
import * as keychain from './secrets.js';
import { runHarness, resolveModel } from './harness/index.js';
import { Deploys, buildProject, inspectProject, siteName } from './deploy.js';
import { Previews, checkSite, fingerprint, stageSite } from './sitecheck.js';
import { checkSecurity } from './securitycheck.js';
import { capRaise, costHistory, countChanges, digestFolder, isFixRequest, loopCheck, quoteJob } from './quote.js';
import { BRIEF_SCHEMA, INTAKE_SYSTEM, heuristicBrief, intakePrompt, looksLikeSite, normalizeBrief, siteBriefText } from './intake.js';
import { Social, checkPost, preparePictures, publishInstagram } from './social.js';
import { CAREER_SYSTEM, Careers, careerCard, careerPrompt } from './careers.js';
import { parseLimits, summarize } from './usage.js';
import { optimizeForWeb } from './webimage.js';
import { REPLAY_FILE, addBadge, buildReplay, loadReplay, renderReplayHtml, saveReplay } from './replay.js';

const TALK_MAX_ROUNDS = 4;
const TALK_MAX_PEOPLE = 3;
const TALK_TURN_CAP = 16;
const TALK_PER_HOUR = 4;
// Free break room: safe defaults so it cannot run up usage in the background.
const ROOM_TICK_MS = 20 * 1000;
const ROOM_PER_HOUR = 40;
const ROOM_PER_DAY = 300;
const ROOM_COOLDOWN_MS = 90 * 1000;

const ASSISTANT_TOOLS = [
  'mcp__assistant__email_list',
  'mcp__assistant__email_search',
  'mcp__assistant__email_read',
  'mcp__assistant__email_request_send',
  'mcp__assistant__purchase_request_approval',
];
const BLUEPRINT_TYPES = ['website', 'app', 'ai_agent'];

const newId = (prefix) => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
const clip = (s, n) => (typeof s === 'string' && s.length > n ? `${s.slice(0, n)}…[truncated]` : s);

/** Where jobs that don't ask for a file do their work. Cleared when the job ends, so nothing piles up. */
const SCRATCH = path.join(os.tmpdir(), 'mirage-labs-scratch');

/**
 * Whether the person wants something kept on disk: a file format they named, a word like "save" or "export",
 * a website or code to build, a project, or a playbook that saves its list. Everything else (a post, an answer,
 * research) lives in the job itself and nothing is written to the Mirage Labs folder.
 */
export function keepsFiles(prompt = '', { repoId, playbookText } = {}) {
  if (repoId) return true;
  if (wantedFormats(prompt).length) return true;
  const KEEP = /\b(save|saved|file|files|folder|download|export|csv|spreadsheet|website|web ?site|landing page|web ?app|app|code|script|prototype|build|online (shop|store)|web ?(shop|store)|e-?commerce|portfolio|home ?page|web ?page)\b/i;
  return KEEP.test(prompt) || KEEP.test(playbookText ?? '');
}

/** Plain sentences from a report, so two people can say them out loud. */
function spokenLines(text, n = 2) {
  const clean = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*@[A-Za-z]+:\s*.+$/gm, ' ')
    .replace(/^\s*NEED_RESEARCH:\s*.+$/gm, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^\s*[-*]\s+/gm, '');
  const out = [];
  for (const part of clean.split(/\n+|(?<=[.!?])\s+/)) {
    const s = part.replace(/\s+/g, ' ').trim();
    if (s.length < 12 || s.length > 200) continue;
    if (!/[.!?]$/.test(s) && s.length < 48) continue;
    if (/^(what happened|what each person|what to do|what i did|sources|next steps?)\b/i.test(s)) continue;
    if (out.includes(s)) continue;
    out.push(s);
    if (out.length === n) break;
  }
  return out;
}
/** A question about the previous job, the file they already shared, or where it went. */
const FOLLOW_HINT = /\b(recently|just now|earlier|last time|follow[- ]?up|the previous|previous (one|document|question|chat|request)|i shared|which i shared|you (reviewed|wrote|fixed|shared)|what did you (write|do|review)|did you write|attached|uploaded)\b/i;
const FOLLOW_WHERE = /\b(where|which folder|what folder)\b/i;
const FOLLOW_THING = /\b(it|that|this|stored|saved|file|document|resume|report|write-?up)\b/i;
/** "Fix my site", "update the ramen page": a change to a site the team already built. */
const SITE_EDIT = /\b(fix|polish|tweak|update|change|improve|adjust|edit|restyle|redesign)\b[^.]{0,40}?\b(the|this|my|our) ([\w&'-]+ ){0,2}(site|website|web ?site|page|web ?page|landing ?page|home ?page|shop|store)\b/i;
const SHARED_FILE = /\b(shared|attached|uploaded|i sent|i shared)\b/i;
const GENERIC_FOLLOW = new Set('help please able earlier previous recent recently shared attached uploaded sent with which this that from your into about document file files write wrote review fix fixed look check find make create just time last where stored saved what did any some more need want today now'.split(' '));

export function isFollowUp(question) {
  const q = String(question ?? '').trim();
  if (!q || q.length > 400) return false;
  if (FOLLOW_HINT.test(q) || SITE_EDIT.test(q)) return true;
  const words = q.split(/\s+/).filter(Boolean).length;
  return words <= 16 && FOLLOW_WHERE.test(q) && FOLLOW_THING.test(q);
}

/** The earlier finished job a follow-up is talking about. Prefers one that still has the file they shared. */
/** Whether a job's folder holds a website: a page at the top, or a web project. */
export function hasSite(m) {
  return Boolean(m?.workspace) && ['index.html', 'package.json'].some((f) => fs.existsSync(path.join(m.workspace, f)));
}

export function pickEarlierJob(missions, asked, { siteOf = hasSite } = {}) {
  let done = [...(missions ?? [])].reverse().filter((m) => m && m.status === 'done' && m.workspace);
  if (!done.length) return null;
  // A change to "my site" is about a site the team built, never a research note that mentions one.
  if (SITE_EDIT.test(String(asked ?? ''))) {
    const sites = done.filter(siteOf);
    if (!sites.length) return null;
    done = sites;
  }
  const hasFile = (m) => Boolean(m.attachmentIds?.length || m.attachments?.length);
  if (SHARED_FILE.test(String(asked ?? ''))) {
    const withFile = done.find(hasFile);
    if (withFile) return withFile;
  }
  const words = contentWords(asked).filter((w) => w.length >= 3 && !GENERIC_FOLLOW.has(w));
  if (words.length) {
    const ranked = done.map((m) => {
      const hay = `${m.prompt ?? ''} ${(m.attachments ?? []).join(' ')} ${String(m.finalReport ?? '').slice(0, 400)}`.toLowerCase();
      const score = words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
      return { m, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || Number(hasFile(b.m)) - Number(hasFile(a.m)));
    if (ranked[0]) return ranked[0].m;
  }
  return done.find(hasFile) ?? done[0];
}

const MAX_LOG = 500;
const DONE_STATES = ['done', 'failed', 'cancelled'];
/** Jobs that have not started yet, so a restart leaves them waiting instead of failing them. */
const HELD_STATES = ['awaiting_mac_approval', 'awaiting_loop_check'];
const MAX_TRIES = 3;

const pause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(new AbortError());
    return;
  }
  let timer;
  const stop = () => {
    clearTimeout(timer);
    reject(new AbortError());
  };
  timer = setTimeout(() => {
    signal?.removeEventListener('abort', stop);
    resolve();
  }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** A cancelled job or an account that is out of usage will not succeed by trying again immediately. */
const shouldRetry = (err, signal) => {
  if (signal?.aborted || err instanceof AbortError) return false;
  if (err?.code === 'USAGE_LIMIT' || err?.code === 'BUDGET') return false;
  return true;
};

export const PRESETS = {
  economy: { label: 'Economy', description: 'Haiku everywhere, 1 person per team, low effort. Cheapest and fastest.', planningModel: 'haiku', workerModel: 'haiku', effort: 'low', maxPerTeam: 1, lean: true },
  balanced: { label: 'Balanced', description: 'Haiku plans, Sonnet does the work, up to 2 people per team.', planningModel: 'haiku', workerModel: 'sonnet', effort: 'medium', maxPerTeam: 2, lean: true },
  quality: { label: 'Quality', description: 'Sonnet plans, Opus does the work with the full Claude Code prompt. Uses the most usage.', planningModel: 'sonnet', workerModel: 'opus', effort: 'high', maxPerTeam: 3, lean: false },
};

export const MODEL_OPTIONS = [
  { id: 'haiku', label: 'Haiku', note: 'fastest, lightest on usage' },
  { id: 'sonnet', label: 'Sonnet', note: 'balanced' },
  { id: 'opus', label: 'Opus', note: 'strongest, heavy on usage' },
  { id: 'fable', label: 'Fable', note: 'newest family; may need a higher plan' },
];

const TEAM_IDS = P.WORK_TEAMS;
const MAX_CONVERSATION = 30;

const DEFAULT_SETTINGS = {
  simulation: process.env.MOCK === '1',
  preset: 'balanced',
  planningModel: '',
  workerModel: '',
  teamModels: Object.fromEntries(TEAM_IDS.map((t) => [t, ''])),
  effort: '',
  customModels: [],
  approveBlueprints: true,
  maxConcurrent: 3,
  allowBash: true,
  restrictFiles: true,
  accountMode: 'single',
  accountId: 'default',
  provider: 'claude',
  /** Who runs Claude agents: 'cli' (a Claude Code process, your Claude subscription) or 'harness' (Mirage's own loop, a Claude API key). */
  engine: 'cli',
  /** Estimated model spend limits in USD; 0 means no limit. */
  dailyBudgetUsd: 0,
  jobBudgetUsd: 0,
  /** A job quoted above this waits for the CEO's OK before the squads start; 0 means never ask. */
  quoteAskAboveUsd: 1,
  /**
   * What agents may do without asking each time. Web search and reading/writing inside the job's own
   * folder are low risk, so they run straight away; the browser asks. Sending, posting, buying and
   * pushing always ask, whatever these say.
   */
  trust: { web: 'always', files: 'always', browser: 'ask' },
  notify: true,
};

const CLAUDE_ALIAS = /^(haiku|sonnet|opus|fable)$/i;
const modelFor = (provider, value) => (provider === 'chatgpt' && CLAUDE_ALIAS.test(value || '') ? '' : (value || ''));
/** Cost modes pick a ChatGPT model when the user leaves the dropdown on Auto. */
const CHATGPT_PRESET_MODEL = { economy: 'gpt-6-luna', balanced: 'gpt-6.1-sol', quality: 'gpt-6-astra' };

class Semaphore {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.queue = [];
  }
  acquire() {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.drain();
    });
  }
  release() {
    this.active--;
    this.drain();
  }
  setLimit(limit) {
    this.limit = limit;
    this.drain();
  }
  drain() {
    while (this.active < this.limit && this.queue.length) {
      this.active++;
      this.queue.shift()();
    }
  }
}

/** Plain-English description of a tool call, used for activity bubbles and step lists. */
export function describeTool(name, input = {}) {
  const file = (p) => (typeof p === 'string' ? p.split('/').slice(-2).join('/') : 'a file');
  const host = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return u ?? 'a page';
    }
  };
  switch (name) {
    case 'WebSearch': return `Searching the web for “${clip(input.query ?? '', 60)}”`;
    case 'WebFetch': return `Reading ${host(input.url)}`;
    case 'Read': return `Reading ${file(input.file_path)}`;
    case 'Write': return `Writing ${file(input.file_path)}`;
    case 'Edit': return `Editing ${file(input.file_path)}`;
    case 'Bash': return 'Running a check on this computer';
    case 'Grep': return 'Looking through the files';
    case 'Glob': return 'Looking through files';
    case 'StructuredOutput': return 'Submitting the plan';
    case 'email_list': return 'Checking unread email';
    case 'email_search': return `Searching email for “${clip(input.query ?? '', 40)}”`;
    case 'email_read': return 'Reading an email';
    case 'email_request_send': return `Asking you to approve a send to ${clip(input.to ?? 'someone', 40)}`;
    case 'purchase_request_approval': return `Asking you to approve $${Number(input.amountUsd ?? input.total ?? 0).toFixed(2)} at ${clip(input.merchant ?? 'a shop', 30)}`;
    default: {
      const short = String(name).includes('__') ? String(name).split('__').pop() : name;
      if (short && short !== name) return describeTool(short, input);
      return `Using ${name}`;
    }
  }
}

function parseStructured(res) {
  if (res.structured && typeof res.structured === 'object') return res.structured;
  const text = res.text ?? '';
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  for (const candidate of [text, fenced?.[1], text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {}
  }
  throw new Error('Could not read a structured response from the model');
}

/** Maya's result card, if the model gave one that holds together; otherwise the app falls back to her text. */
function readResult(res) {
  let c;
  try {
    c = parseStructured(res);
  } catch {
    return null;
  }
  if (!c || typeof c.headline !== 'string' || !c.headline.trim() || !Array.isArray(c.highlights)) return null;
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const sources = (Array.isArray(c.sources) ? c.sources : [])
    .filter((x) => x && /^https?:\/\//i.test(String(x.url)))
    .slice(0, 8)
    .map((x) => ({ title: str(x.title, 120) || new URL(x.url).hostname, url: String(x.url).slice(0, 600), date: str(x.date, 40) }));
  return {
    headline: str(c.headline, 200),
    verdict: ['ready', 'partial', 'blocked'].includes(c.verdict) ? c.verdict : 'ready',
    highlights: c.highlights.slice(0, 6).filter((h) => h && h.detail).map((h) => ({
      icon: str(h.icon, 8) || '•',
      title: str(h.title, 60),
      detail: str(h.detail, 260),
      source: Number.isInteger(h.source) && h.source >= 0 && h.source < sources.length ? h.source : -1,
    })),
    numbers: (Array.isArray(c.numbers) ? c.numbers : []).slice(0, 4).filter((n) => n?.value).map((n) => ({ value: str(n.value, 24), label: str(n.label, 50) })),
    sources,
    confidence: ['high', 'medium', 'low'].includes(c.confidence) ? c.confidence : 'medium',
    confidenceWhy: str(c.confidenceWhy, 140),
    next: c.next?.label ? { label: str(c.next.label, 60), detail: str(c.next.detail, 200) } : null,
    people: (Array.isArray(c.people) ? c.people : []).slice(0, 8).filter((x) => x?.name).map((x) => ({ name: str(x.name, 30), did: str(x.did, 120) })),
    answer: str(c.answer, 20000),
  };
}

/** The finished post as a result card: the hook, the caption, the picture, and where the facts came from. */
function lineCard(line) {
  const r = line.ready;
  if (!r) return null;
  const v = r.visual ?? {};
  const firstLine = (r.caption ?? '').split('\n').find((l) => l.trim()) ?? '';
  const review = r.review ?? {};
  const passed = (review.checks ?? []).filter((c) => c.pass).length;
  const total = (review.checks ?? []).length;
  const pics = (line.media ?? []).map((x) => `/api/media/${x.file}`);
  return {
    headline: pics.length ? `Your ${line.name.toLowerCase()} is ready to copy and post.` : `Your ${line.name.toLowerCase()} is written. Add a picture to finish it.`,
    verdict: pics.length ? 'ready' : 'partial',
    images: pics,
    highlights: [
      firstLine && { icon: '🪝', title: 'Opening line', detail: firstLine.slice(0, 200), source: -1 },
      v.concept && { icon: '🖼️', title: 'The picture', detail: `${v.concept}${v.size ? ` (${v.size})` : ''}`.slice(0, 220), source: -1 },
      v.textOnImage && { icon: '🔤', title: 'Text on the image', detail: `"${v.textOnImage}"`.slice(0, 200), source: -1 },
      r.hashtags?.length && { icon: '#️⃣', title: 'Hashtags', detail: r.hashtags.join(' ').slice(0, 200), source: -1 },
    ].filter(Boolean),
    numbers: [
      { value: String(r.metrics?.captionChars ?? 0), label: 'caption characters' },
      { value: String(r.hashtags?.length ?? 0), label: 'hashtags' },
      total ? { value: `${passed}/${total}`, label: 'quality checks passed' } : null,
    ].filter(Boolean),
    sources: (r.sources ?? []).filter((x) => /^https?:\/\//.test(x.url ?? '')).slice(0, 8).map((x) => ({ title: x.source, url: x.url, date: x.date ?? '' })),
    confidence: total && passed === total ? 'high' : 'medium',
    confidenceWhy: total ? `Diego checked it: ${passed} of ${total} checks passed` : 'Not reviewed yet',
    next: pics.length
      ? { label: 'Copy the post', detail: 'Open the post to see it on a phone preview, tweak anything, then copy it into Instagram.' }
      : { label: 'Add a picture', detail: 'Upload your own photos, or generate one with AI from Mei’s description.' },
    people: line.stations.map((s) => ({ name: agentById[s.agent]?.name ?? s.agent, did: s.label })),
    answer: r.full,
  };
}

async function runDag(items, run, signal) {
  const ids = new Set(items.map((i) => i.id));
  for (const i of items) i.dependsOn = (i.dependsOn ?? []).filter((d) => ids.has(d) && d !== i.id);
  const done = new Set();
  const started = new Set();
  const running = new Map();
  while (done.size < items.length) {
    if (signal.aborted) throw new AbortError();
    for (const item of items) {
      if (!started.has(item.id) && item.dependsOn.every((d) => done.has(d))) {
        started.add(item.id);
        const p = run(item).then(() => item.id);
        p.catch(() => {});
        running.set(item.id, p);
      }
    }
    if (!running.size) throw new Error('The plan has circular dependencies');
    const finished = await Promise.race(running.values());
    running.delete(finished);
    done.add(finished);
  }
}

const isHaiku = (m) => /haiku/i.test(m ?? '');

export class Office extends EventEmitter {
  constructor({ dataDir, workspaceDir, legacyWorkspace, accounts, port = 4317 }) {
    super();
    this.dataDir = dataDir;
    this.workspaceDir = workspaceDir;
    this.documents = new Documents(workspaceDir);
    this.legacyWorkspace = legacyWorkspace || '';
    this.accounts = accounts;
    this.port = port;
    this.controllers = new Map();
    this.approvals = new Map();
    // Jobs paused at their price cap, and each running follow-up's files before it started.
    this.capWaits = new Map();
    this.digests = new Map();
    this.gateWaiters = new Map();
    this.answerWaiters = new Map();
    this.locks = new Map();
    this.activity = new Activity({ dataDir, onChange: () => this.changed() });
    // The Studio applies the CEO's hires and edits to the roster before the office is built from it.
    this.studio = new Studio({ dataDir, onChange: () => this.changed() });
    this.logs = Object.fromEntries(AGENTS.map((a) => [a.id, []]));
    this.modelTests = {};
    this.state = {
      agents: AGENTS.map((a) => ({
        ...a,
        status: 'idle',
        activity: '',
        activityTool: null,
        currentTaskId: null,
        pending: 0,
        tasksDone: [],
        toolCallCount: 0,
        costUsd: 0,
        lastError: null,
        model: null,
      })),
      missions: [],
      tasks: [],
      messages: [],
      gates: [],
      presence: {},
      conversations: {},
      settings: structuredClone(DEFAULT_SETTINGS),
    };
    this.dataCenter = new DataCenter(this);
    this.assistant = new Assistant({ dataDir, port, onChange: () => this.changed(), onActivity: (kind, text, extra) => this.activity.add(kind, text, extra) });
    this.images = new Images({ dataDir });
    this.skills = new Skills({ dataDir, onChange: () => this.changed() });
    this.connectors = new Connectors({ dataDir, onChange: () => this.changed(), redirectUri: `http://localhost:${port}/oauth/callback` });
    // GitHub can reuse the token of a connected GitHub connector.
    this.social = new Social({ dataDir });
    this.previews = new Previews();
    this.careers = new Careers();
    this.limitsFile = path.join(dataDir, 'limits.json');
    try {
      this.limits = JSON.parse(fs.readFileSync(this.limitsFile, 'utf8'));
    } catch {
      this.limits = null;
    }
    this.deploys = new Deploys({ dataDir, fallbackToken: (id) => (id === 'github' ? this.connectors.list.find((c) => c.catalogId === 'github' && c.enabled !== false && c.values?.token)?.values.token ?? null : null) });
    this.assistant.onNeedsYou = (title) => this.notify('Needs your OK', title);
    this.studio.attach(this);
    this.repos = new Repos({ dataDir, onChange: () => this.changed(), onActivity: (kind, text) => this.activity.add(kind, text, { who: 'you' }) });
    this.talk = null;
    this.talkStarts = [];
    this.storage = null;
    this.load();
    const risky = /\b(delete|wipe|erase)\b|\bclear (the |whole |all |up )/i;
    const badDebates = new Set(this.state.messages.filter((m) => m.debateId && risky.test(m.summary || '')).map((m) => m.debateId));
    this.state.messages = this.state.messages.filter((m) => {
      if (m.debateId && badDebates.has(m.debateId)) return false;
      if (m.kind === 'proposal' && risky.test(m.proposalPrompt || '')) return false;
      return true;
    });
    const debateCount = this.state.messages.filter((m) => m.kind === 'debate').length;
    if (debateCount > 0 && debateCount < 4) {
      this.state.messages = this.state.messages.filter((m) => m.kind !== 'debate');
    }
    this.state.messages = this.state.messages.filter((m) => {
      if (m.kind === 'debate' && m.from === m.to) return false;
      if (m.kind === 'proposal' && m.from === m.to && m.proposalStatus !== 'accepted') return false;
      return true;
    });
    if (!this.state.messages.some((m) => m.kind === 'debate')) {
      try { this.openDebate(); } catch { /* no finished work to debate yet */ }
    }
    this.roomTimer = setInterval(() => this.mentionRecentWork(), 3 * 60 * 1000);
    this.roomTimer.unref?.();
    this.room = { running: false, stamps: [], lastSpoke: {}, busy: false, nudge: false };
    try {
      this.room.running = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'room.json'), 'utf8')).running === true;
    } catch {}
    this.roomLoop = setInterval(() => this.roomTick().catch(() => {}), ROOM_TICK_MS);
    this.roomLoop.unref?.();
    this.memory = new Memory(path.join(this.dataDir, 'memory.json'));
    this.memory.backfill(this.state);
    if (process.env.MOCK === '1') this.state.settings.simulation = true;
    this.sem = new Semaphore(this.state.settings.maxConcurrent);
    this.chatgptModels = CODEX_MODEL_FALLBACK;
    accounts.on('change', () => this.changed());
    this.refreshCodexModels();
  }

  async refreshCodexModels() {
    const models = await listCodexModels();
    const same = models.length === this.chatgptModels.length && models.every((m, i) => m.id === this.chatgptModels[i]?.id);
    this.chatgptModels = models;
    if (!same) this.changed();
  }

  /** Claude aliases stay as-is. ChatGPT cost modes name a real Codex model. */
  presetsFor(provider) {
    if (provider !== 'chatgpt') return PRESETS;
    const models = this.chatgptModels?.length ? this.chatgptModels : CODEX_MODEL_FALLBACK;
    const pick = (id) => models.find((m) => m.id === id)?.id || models[0]?.id || '';
    const economy = pick(CHATGPT_PRESET_MODEL.economy);
    const balanced = pick(CHATGPT_PRESET_MODEL.balanced);
    const quality = pick(CHATGPT_PRESET_MODEL.quality);
    return {
      economy: { ...PRESETS.economy, description: 'Fastest ChatGPT model, 1 person per team, low effort. Lightest on usage.', planningModel: economy, workerModel: economy },
      balanced: { ...PRESETS.balanced, description: 'The current ChatGPT workhorse plans and does the work, up to 2 people per team.', planningModel: balanced, workerModel: balanced },
      quality: { ...PRESETS.quality, description: 'The strongest ChatGPT model does the work, up to 3 people per team. Heaviest on usage.', planningModel: quality, workerModel: quality },
    };
  }

  // ---------- persistence & broadcasting ----------

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'office.json'), 'utf8'));
      const s = saved.settings ?? {};
      if (s.model && !s.workerModel) s.workerModel = s.model;
      delete s.model;
      this.state.settings = { ...structuredClone(DEFAULT_SETTINGS), ...s, teamModels: { ...DEFAULT_SETTINGS.teamModels, ...s.teamModels } };
      this.state.missions = saved.missions ?? [];
      const retargeted = this.retargetWorkspaces();
      for (const m of this.state.missions) this.saveAnswerFile(m);
      if (mock.backfillDocuments(this.state.missions) || retargeted) this.changed();
      this.state.tasks = saved.tasks ?? [];
      this.state.messages = saved.messages ?? [];
      this.state.gates = Array.isArray(saved.gates) ? saved.gates : [];
      this.state.presence = saved.presence && typeof saved.presence === 'object' ? saved.presence : {};
      for (const [id, spot] of Object.entries(this.state.presence)) {
        if (spot?.phase === 'called') this.scheduleAck(id);
      }
      for (const [id, list] of Object.entries(saved.conversations ?? {})) {
        if (!agentById[id] || !Array.isArray(list)) continue;
        this.state.conversations[id] = list.map((c) => (c.status === 'pending' ? { ...c, status: 'failed', error: 'Interrupted by a server restart' } : c));
      }
      for (const a of this.state.agents) {
        const sa = saved.agents?.find((x) => x.id === a.id);
        if (sa) Object.assign(a, { tasksDone: sa.tasksDone ?? [], toolCallCount: sa.toolCallCount ?? 0, costUsd: sa.costUsd ?? 0, model: sa.model ?? null });
      }
      for (const [id, entries] of Object.entries(saved.logs ?? {})) if (this.logs[id]) this.logs[id] = entries;
      for (const m of this.state.missions) {
        if (!DONE_STATES.includes(m.status) && !HELD_STATES.includes(m.status)) {
          m.status = 'failed';
          m.error = 'Interrupted by a server restart';
        }
        if (m.line?.publish?.busy) {
          m.line.publish.busy = null;
          m.line.publish.error = 'Interrupted by a server restart. Check Instagram before trying again.';
        }
        if (m.deploy?.preview) m.deploy.preview = null;
        if (m.deploy?.busy) {
          m.deploy.busy = null;
          m.deploy.error = 'Interrupted by a server restart. Try again.';
        }
        if (m.career && m.status === 'done' && !m.result && m.finalReport) m.result = careerCard(m.finalReport, m.career.needs);
        // Jobs from before going live existed get the offer too.
        if (m.status === 'done' && m.deploy === undefined) {
          try {
            this.offerGoLive(m);
          } catch {}
          m.deploy ??= null;
        }
        if (m.status === 'failed' || m.status === 'cancelled') {
          for (const a of m.plan?.assignments ?? []) {
            if (a.status === 'running' || a.status === 'queued') a.status = m.status;
          }
        }
      }
      for (const t of this.state.tasks) if (['queued', 'running'].includes(t.status)) t.status = 'cancelled';
      // A request for a job that is no longer running can never be answered usefully; close it.
      for (const g of this.state.gates) {
        const job = this.state.missions.find((x) => x.id === g.missionId);
        if (g.status === 'pending' && (!job || DONE_STATES.includes(job.status))) {
          g.status = 'expired';
          g.decidedAt = Date.now();
        }
      }
    } catch {}
  }

  /** Points saved missions at the current folder when they still use the old repo path. */
  retargetWorkspaces() {
    const from = this.legacyWorkspace;
    const to = this.workspaceDir;
    if (!from || path.resolve(from) === path.resolve(to)) return false;
    let changed = false;
    for (const m of this.state.missions) {
      if (typeof m.workspace !== 'string') continue;
      if (m.workspace !== from && !m.workspace.startsWith(from + path.sep)) continue;
      m.workspace = path.join(to, path.relative(from, m.workspace));
      changed = true;
    }
    return changed;
  }

  persist() {
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      const missionIds = new Set(this.state.missions.slice(-30).map((m) => m.id));
      const data = {
        settings: this.state.settings,
        missions: this.state.missions.filter((m) => missionIds.has(m.id)),
        tasks: [
          ...this.state.tasks.filter((t) => missionIds.has(t.missionId)),
          ...this.state.tasks.filter((t) => t.kind === 'chat').slice(-60),
        ],
        messages: this.state.messages.slice(-300),
        gates: (this.state.gates ?? []).slice(-40),
        presence: this.state.presence ?? {},
        conversations: this.state.conversations,
        agents: this.state.agents.map(({ id, tasksDone, toolCallCount, costUsd, model }) => ({ id, tasksDone, toolCallCount, costUsd, model })),
        logs: Object.fromEntries(Object.entries(this.logs).map(([k, v]) => [k, v.slice(-200)])),
      };
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFile(path.join(this.dataDir, 'office.json'), JSON.stringify(data), () => {});
    }, 1000);
  }

  changed() {
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      this.emit('state', this.publicState());
      this.persist();
    }, 150);
  }

  /* ---------- free break room ---------- */

  setRoom(running) {
    this.room.running = Boolean(running);
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(path.join(this.dataDir, 'room.json'), JSON.stringify({ running: this.room.running }));
    this.changed();
    return { ok: true, running: this.room.running };
  }

  /** You join in. The next person to act is nudged to answer you. */
  sayInRoom(text) {
    const said = String(text || '').trim().slice(0, 500);
    if (!said) throw Object.assign(new Error('Write something first.'), { status: 400 });
    this.sendMessage('room', 'ceo', 'ceo', 'talk', said, { talkId: 'open' });
    this.room.nudge = true;
    this.changed();
    return { ok: true };
  }

  roomCounts() {
    const now = Date.now();
    this.room.stamps = (this.room.stamps || []).filter((t) => now - t < 24 * 60 * 60 * 1000);
    return { hour: this.room.stamps.filter((t) => now - t < 60 * 60 * 1000).length, day: this.room.stamps.length };
  }

  /** Every tick, at most one person speaks. They pick their own words, or stay quiet by saying PASS. */
  async roomTick() {
    const room = this.room;
    if (!room.running || room.busy) return;
    if (this.talk?.status === 'running') return;
    const counts = this.roomCounts();
    if (counts.hour >= ROOM_PER_HOUR || counts.day >= ROOM_PER_DAY) return;
    const now = Date.now();
    const free = this.state.agents.filter((a) => a.id !== 'samira' && a.status === 'idle' && a.pending === 0);
    const ready = free.filter((a) => room.nudge || now - (room.lastSpoke[a.id] ?? 0) > ROOM_COOLDOWN_MS);
    if (!ready.length) return;
    // Whoever has been quiet longest is more likely to speak, so the room does not go round in a loop.
    const weight = (a) => Math.min(10, 1 + (now - (room.lastSpoke[a.id] ?? 0)) / 60000);
    let pickN = Math.random() * ready.reduce((n, a) => n + weight(a), 0);
    const agent = ready.find((a) => (pickN -= weight(a)) <= 0) ?? ready[0];
    room.busy = true;
    room.nudge = false;
    try {
      const recent = this.state.messages.filter((m) => m.talkId === 'open').slice(-10);
      const who = (id) => (id === 'ceo' ? 'CEO' : agentById[id]?.name ?? id);
      const lines = recent.map((m) => `${who(m.from)}: ${m.summary}`).join('\n') || '(the room is quiet)';
      const topic = recent.length ? clip(recent[recent.length - 1].summary, 120) : '';
      const s = this.state.settings;
      const res = await this.runTask(agent.id, {
        config: { simulation: s.simulation, restrictFiles: true },
        kind: 'chat',
        quiet: true,
        title: 'Break room',
        system: P.roomSystem(agent),
        prompt: P.roomPrompt({ lines, you: agent.name, topic }),
        tools: [],
        lean: true,
        model: 'haiku',
        effort: 'low',
        mock: { intro: '', steps: [], text: mock.roomLine(agent, this.state.messages.length) },
      });
      const raw = String(res.text || '').replace(/\s+/g, ' ').trim();
      room.lastSpoke[agent.id] = Date.now();
      if (!raw || /^PASS\b/i.test(raw)) return;
      // Talk only: nothing in the room can start a job or change anything.
      const text = clip(raw.slice(0, 280), 280);
      // "Lena, that's fair" marks a reply, so the room can show who it is for.
      const named = text.match(/^(Elena|Arjun|Victor|Dev|Maya|Ravi|Lena|Omar|Zara|Noah|Mei|Sofia|Kenji|Aisha|Diego|Priya|Leo|Ava|Nora|CEO|you)\b[,:]/i);
      const target = named ? (/^(CEO|you)$/i.test(named[1]) ? 'ceo' : (this.state.agents.find((a) => a.name.toLowerCase() === named[1].toLowerCase())?.id ?? null)) : null;
      room.stamps.push(Date.now());
      this.sendMessage('room', agent.id, 'ceo', 'talk', text, { talkId: 'open', replyTo: target && target !== agent.id ? target : null });
    } finally {
      room.busy = false;
      this.changed();
    }
  }

  /* ---------- break-room talk ---------- */

  /** One talk at a time. People take turns; each turn is one short model call with the whole conversation in view. */
  startTalk({ people = [], topic = '', rounds = 2 } = {}) {
    if (this.talk?.status === 'running') throw Object.assign(new Error('A talk is already going. Stop it or wait for it to finish.'), { status: 409 });
    const ids = [...new Set(people)].filter((id) => this.agent(id) && id !== 'samira' && id !== 'ceo');
    if (ids.length < 2) throw Object.assign(new Error('Pick at least two people.'), { status: 400 });
    if (ids.length > TALK_MAX_PEOPLE) throw Object.assign(new Error(`Up to ${TALK_MAX_PEOPLE} people at a time.`), { status: 400 });
    const subject = String(topic || '').trim().slice(0, 300);
    if (!subject) throw Object.assign(new Error('Give the talk a topic.'), { status: 400 });
    const hour = Date.now() - 60 * 60 * 1000;
    if ((this.talkStarts ??= []).filter((t) => t > hour).length >= TALK_PER_HOUR) throw Object.assign(new Error('That is enough talking for now. Try again in a bit.'), { status: 429 });
    this.talkStarts.push(Date.now());
    const n = Math.min(TALK_MAX_ROUNDS, Math.max(1, Math.round(Number(rounds) || 2)));
    this.talk = { id: newId('talk'), topic: subject, people: ids, rounds: n, status: 'running', turns: 0, inbox: [], startedAt: Date.now(), stop: false };
    this.sendMessage('room', 'ceo', 'maya', 'talk', `Talk started: ${subject}`, { talkId: this.talk.id });
    this.runTalk(this.talk).catch((err) => console.error('talk failed:', err.message));
    this.changed();
    return { id: this.talk.id };
  }

  /** Adds something you say to the talk. The next speaker responds to it. */
  sayInTalk(text) {
    const t = this.talk;
    if (!t || t.status !== 'running') throw Object.assign(new Error('No talk is going on right now.'), { status: 409 });
    const said = String(text || '').trim().slice(0, 500);
    if (!said) throw Object.assign(new Error('Write something first.'), { status: 400 });
    t.inbox.push(said);
    this.sendMessage('room', 'ceo', t.people[0], 'talk', said, { talkId: t.id });
    this.changed();
    return { ok: true };
  }

  stopTalk() {
    if (!this.talk || this.talk.status !== 'running') return { ok: true };
    this.talk.stop = true;
    this.changed();
    return { ok: true };
  }

  async runTalk(t) {
    const s = this.state.settings;
    const lines = [];
    const seen = new Set();
    const finish = (why) => {
      t.status = 'done';
      t.endedAt = Date.now();
      this.sendMessage('room', 'maya', 'ceo', 'talk', why, { talkId: t.id });
      this.changed();
    };
    try {
      for (let round = 0; round < t.rounds; round++) {
        for (const id of t.people) {
          if (t.stop) return finish('Talk stopped.');
          if (t.turns >= TALK_TURN_CAP) return finish('Talk finished.');
          const agent = this.agent(id);
          const ceo = t.inbox.filter((x) => !seen.has(x));
          ceo.forEach((x) => seen.add(x));
          const prompt = P.talkPrompt({ topic: t.topic, lines, ceo, you: agent.name });
          const res = await this.runTask(id, {
            config: { simulation: s.simulation, restrictFiles: true },
            kind: 'chat',
            quiet: true,
            title: `Talk: ${clip(t.topic, 50)}`,
            system: P.talkSystem(agent),
            prompt,
            tools: [],
            lean: true,
            model: 'haiku',
            effort: 'low',
            mock: { intro: '', steps: [], text: mock.talkLine(agent, t.turns) },
          });
          const text = clip(String(res.text || '').replace(/\s+/g, ' ').trim() || '…', 280);
          lines.push({ name: agent.name, text });
          t.turns += 1;
          const next = t.people[(t.people.indexOf(id) + 1) % t.people.length];
          this.sendMessage('room', id, next, 'talk', text, { talkId: t.id });
        }
      }
      finish('Talk finished. Say something to keep it going, or start another.');
    } catch (err) {
      finish(`Talk stopped: ${err.message}`);
    } finally {
      this.changed();
    }
  }

  publicState() {
    return {
      company: COMPANY,
      teams: TEAMS,
      agents: this.state.agents,
      missions: this.state.missions,
      tasks: this.state.tasks,
      messages: this.state.messages.slice(-200),
      gates: (this.state.gates ?? []).slice(-40),
      presence: this.state.presence ?? {},
      conversations: this.state.conversations,
      storage: this.storage,
      settings: this.state.settings,
      presets: this.presetsFor(this.state.settings.provider),
      modelOptions: this.state.settings.provider === 'chatgpt' ? (this.chatgptModels || CODEX_MODEL_FALLBACK) : MODEL_OPTIONS,
      modelTests: this.modelTests,
      accounts: this.accounts.publicList(),
      workspaceDir: this.workspaceDir,
      connectors: this.connectors.publicState(),
      images: this.images.publicState(),
      skills: this.skills.publicState(),
      deploy: this.deploys.publicState(),
      social: this.social.publicState(),
      careers: this.careers.publicState(),
      limits: this.limits,
      harness: { hasKey: Boolean(this.harnessKey()), fromEnv: Boolean(process.env.ANTHROPIC_API_KEY) && !(keychain.available && keychain.getSecret('harness.apiKey')) },
      studio: this.studio.publicState(),
      activity: this.activity.recent(200),
      repos: this.repos.publicState(),
      lines: publicLines(),
      spentTodayUsd: Math.round(this.spentToday() * 100) / 100,
      room: { running: this.room?.running === true, today: this.roomCounts?.().day ?? 0 },
      talk: this.talk ? { id: this.talk.id, topic: this.talk.topic, people: this.talk.people, rounds: this.talk.rounds, status: this.talk.status, turns: this.talk.turns } : null,
      assistant: {
        gmailAddress: this.assistant.settings.gmailAddress,
        gmailConnected: Boolean(this.assistant.settings.gmailAddress),
        spendingCapUsd: this.assistant.settings.spendingCapUsd,
        spentTodayUsd: this.assistant.settings.spentTodayUsd,
        remainingUsd: this.assistant.remainingUsd(),
        pending: this.assistant.actions.filter((a) => a.status === 'pending').map((a) => this.assistant.publicAction(a)),
      },
    };
  }

  agent(id) {
    return this.state.agents.find((a) => a.id === id);
  }

  addLog(agentId, entry) {
    const full = { id: newId('l'), t: Date.now(), ...entry };
    const list = this.logs[agentId];
    list.push(full);
    if (list.length > MAX_LOG) list.splice(0, list.length - MAX_LOG);
    this.emit('log', { agentId, entry: full });
  }

  sendMessage(missionId, from, to, kind, summary, extra = {}) {
    const msg = { id: newId('m'), missionId, from, to, kind, summary: clip(summary, 280), t: Date.now(), ...extra };
    this.state.messages.push(msg);
    if (this.state.messages.length > 400) this.state.messages.splice(0, 100);
    const name = (id) => (id === 'ceo' ? 'CEO' : agentById[id].name);
    if (from !== 'ceo') this.addLog(from, { kind: 'handoff', direction: 'out', peer: to, text: `→ ${name(to)}: ${msg.summary}`, missionId });
    if (to !== 'ceo') this.addLog(to, { kind: 'handoff', direction: 'in', peer: from, text: `← ${name(from)}: ${msg.summary}`, missionId });
    this.changed();
  }

  /**
   * A short spoken exchange between two people, using sentences they already wrote.
   * Turns are spaced out so the office shows them one at a time. No extra model call.
   */
  talkAbout(missionId, from, to, text, replyText) {
    if (!from || !to || from === to) return;
    const mine = spokenLines(text);
    const theirs = spokenLines(replyText);
    const turns = [];
    if (mine[0]) turns.push([from, to, mine[0]]);
    if (theirs[0]) turns.push([to, from, theirs[0]]);
    else if (mine[1]) turns.push([from, to, mine[1]]);
    if (!turns.length) {
      const fallback = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!fallback) return;
      turns.push([from, to, fallback]);
    }
    turns.forEach(([speaker, listener, line], i) => {
      const send = () => {
        const mission = this.state.missions.find((x) => x.id === missionId);
        if (!mission || mission.status === 'failed' || mission.status === 'cancelled') return;
        this.sendMessage(missionId, speaker, listener, 'chat', line);
      };
      if (i === 0) send();
      else setTimeout(send, i * 2400).unref?.();
    });
  }

  /** Two people take sides, using sentences already written. No model call. */
  openDebate(topic = '') {
    const risky = /\b(delete|wipe|erase)\b|\bclear (the |whole |all |up )/i;
    const mission = [...this.state.missions].reverse().find((m) => m.status === 'done' && m.finalReport && !risky.test(`${m.prompt || ''} ${m.finalReport || ''}`));
    const lines = mission ? spokenLines(mission.finalReport, 4) : [];
    const short = (s) => {
      const t = String(s).replace(/\s+/g, ' ').trim();
      return t.length > 160 ? `${t.slice(0, 157)}…` : t;
    };
    const first = short(lines[0] || 'We could keep going the way we started.');
    const second = short(lines[1] || 'There is another way to finish the same work.');
    const people = [];
    for (const a of mission?.plan?.assignments ?? []) {
      for (const mem of a.members ?? []) {
        if (mem.assignee && mem.assignee !== 'samira' && !people.includes(mem.assignee)) people.push(mem.assignee);
      }
    }
    const left = people[0] || 'maya';
    const right = people.find((id) => id !== left) || (left === 'maya' ? 'priya' : 'maya');
    const debateId = newId('debate');
    const about = topic ? `On “${clip(topic, 80)}”. ` : '';
    const turns = [
      [left, right, null, `${about}I would do it this way: ${first}`],
      [right, left, left, `I don't agree. ${second}`],
      [left, right, right, 'I hear that. I still think the first way fits this work better.'],
      [right, left, left, "We've both said our piece. Let's leave the choice with you."],
    ];
    for (const [from, to, replyTo, text] of turns) {
      this.sendMessage(mission?.id || 'room', from, to, 'debate', text, { debateId, replyTo });
    }
    const who = this.agent(right)?.name || 'Priya';
    const prompt = clip(topic || mission?.prompt || 'Follow up on the last job', 400);
    this.sendMessage(mission?.id || 'room', left, right, 'proposal', `Next, I would ask ${who} to follow up — only if you want that.`, {
      proposalId: newId('idea'),
      proposalStatus: 'open',
      proposalPrompt: prompt,
      proposalPeople: [right],
    });
    return { ok: true, debateId };
  }

  postNote(text) {
    const note = clip(String(text || '').trim(), 280);
    if (!note) throw Object.assign(new Error('Write a note first.'), { status: 400 });
    this.sendMessage('room', 'ceo', 'maya', 'note', note);
    if (/\bdebate\b/i.test(note)) this.openDebate(note.replace(/\bdebate\b/ig, '').trim());
    return { ok: true };
  }

  bringIn(missionId, personId) {
    const mission = this.state.missions.find((m) => m.id === missionId);
    if (!mission) throw Object.assign(new Error('That job is gone.'), { status: 404 });
    const person = this.agent(personId);
    if (!person || person.id === 'samira') throw Object.assign(new Error('Pick someone who does the work.'), { status: 400 });
    const onJob = new Set(mission.broughtIn ?? []);
    for (const a of mission.plan?.assignments ?? []) for (const mem of a.members ?? []) if (mem.assignee) onJob.add(mem.assignee);
    if (onJob.has(personId)) throw Object.assign(new Error(`${person.name} is already on this.`), { status: 400 });
    mission.broughtIn = [...(mission.broughtIn ?? []), personId];
    this.sendMessage(mission.id, 'maya', personId, 'hire', `Please join this. ${clip(mission.prompt, 100)}`);
    return { ok: true };
  }

  scheduleAck(personId) {
    this.summonTimers = this.summonTimers || new Map();
    const prev = this.summonTimers.get(personId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      this.summonTimers.delete(personId);
      const spot = this.state.presence?.[personId];
      if (!spot || spot.phase !== 'called') return;
      spot.phase = 'ready';
      spot.updatedAt = Date.now();
      const name = this.agent(personId)?.name || 'They';
      this.sendMessage('room', personId, spot.parentId || 'maya', 'chat', `${name} is here and ready.`);
    }, 900);
    timer.unref?.();
    this.summonTimers.set(personId, timer);
  }

  /** Call someone over. This only marks them called, then ready. It does not start a job. */
  summon(personId, parentId) {
    const person = this.agent(personId);
    if (!person) throw Object.assign(new Error('Pick someone first.'), { status: 400 });
    const parent = parentId ? this.agent(parentId) : null;
    if (parentId && !parent) throw Object.assign(new Error('Pick who they should help.'), { status: 400 });
    if (parentId === personId) throw Object.assign(new Error('They cannot help themselves.'), { status: 400 });
    this.state.presence = this.state.presence || {};
    const prev = this.state.presence[personId] || {};
    this.state.presence[personId] = {
      phase: 'called',
      parentId: parent?.id || null,
      instruction: prev.instruction || '',
      missionId: prev.missionId || null,
      updatedAt: Date.now(),
    };
    const open = [...this.state.missions].reverse().find((m) => !['done', 'failed', 'cancelled'].includes(m.status));
    if (open) {
      const onJob = new Set(open.broughtIn ?? []);
      for (const a of open.plan?.assignments ?? []) for (const mem of a.members ?? []) if (mem.assignee) onJob.add(mem.assignee);
      if (!onJob.has(personId)) open.broughtIn = [...(open.broughtIn ?? []), personId];
    }
    const who = parent ? parent.name : 'Maya';
    this.sendMessage('room', parent?.id || 'maya', personId, 'hire', `${who} is calling ${person.name} in.`);
    this.scheduleAck(personId);
    return { ok: true, phase: 'called' };
  }

  /** Remember what they should do. A real job starts only when send is true. */
  command(personId, text, send) {
    const person = this.agent(personId);
    if (!person) throw Object.assign(new Error('Pick someone first.'), { status: 400 });
    const note = clip(String(text || '').trim(), 400);
    if (!note) throw Object.assign(new Error('Write what they should do.'), { status: 400 });
    this.state.presence = this.state.presence || {};
    const spot = this.state.presence[personId] || { phase: 'ready', parentId: null, missionId: null };
    spot.instruction = note;
    spot.updatedAt = Date.now();
    if (!send) {
      if (!spot.phase || spot.phase === 'free' || spot.phase === 'done' || spot.phase === 'stopped') spot.phase = 'ready';
      this.state.presence[personId] = spot;
      this.sendMessage('room', 'ceo', personId, 'note', note);
      return { ok: true, started: false };
    }
    const mission = this.submitMission(note, { source: null });
    spot.phase = 'working';
    spot.missionId = mission.id;
    this.state.presence[personId] = spot;
    this.sendMessage(mission.id, 'maya', personId, 'chat', 'You said to start, so this is a real job now.');
    return { ok: true, started: true, missionId: mission.id };
  }

  stopPerson(personId) {
    const person = this.agent(personId);
    if (!person) throw Object.assign(new Error('Pick someone first.'), { status: 400 });
    this.state.presence = this.state.presence || {};
    const spot = this.state.presence[personId] || { parentId: null, instruction: '', missionId: null };
    spot.phase = 'stopped';
    spot.updatedAt = Date.now();
    this.state.presence[personId] = spot;
    const timer = this.summonTimers?.get(personId);
    if (timer) clearTimeout(timer);
    this.sendMessage('room', 'ceo', personId, 'note', `Stop for now, ${person.name}.`);
    return { ok: true };
  }

  acceptProposal(proposalId, prompt) {
    const msg = this.state.messages.find((m) => m.proposalId === proposalId);
    if (!msg) throw Object.assign(new Error('That suggestion is gone.'), { status: 404 });
    if (msg.proposalStatus === 'accepted') throw Object.assign(new Error('That suggestion already started.'), { status: 400 });
    const text = clip(String(prompt || msg.proposalPrompt || '').trim(), 4000);
    if (!text) throw Object.assign(new Error('Write what they should do.'), { status: 400 });
    msg.proposalStatus = 'accepted';
    msg.proposalPrompt = text;
    const mission = this.submitMission(text, { source: null });
    this.sendMessage(mission.id, 'maya', msg.to, 'chat', 'You said yes, so this is a real job now.');
    return { ok: true, missionId: mission.id };
  }

  reviseProposal(proposalId, prompt) {
    const msg = this.state.messages.find((m) => m.proposalId === proposalId);
    if (!msg) throw Object.assign(new Error('That suggestion is gone.'), { status: 404 });
    if (msg.proposalStatus === 'accepted') throw Object.assign(new Error('That suggestion already started.'), { status: 400 });
    const text = clip(String(prompt || '').trim(), 4000);
    if (!text) throw Object.assign(new Error('Write what they should do.'), { status: 400 });
    msg.proposalPrompt = text;
    msg.proposalStatus = 'edited';
    msg.summary = `Changed. Waiting for you to start it: ${clip(text, 140)}`;
    this.changed();
    return { ok: true };
  }

  gateSentence(kind, name) {
    if (kind === 'web') return `${name} wants to look this up on the web`;
    if (kind === 'browser') return `${name} wants to use the browser`;
    if (kind === 'files') return `${name} wants to open the job folder`;
    return `${name} wants to do something that needs a yes`;
  }

  createGate({ kind, agentId, missionId, taskId }) {
    if (!['web', 'files', 'browser'].includes(kind)) throw Object.assign(new Error('That is not something to approve here.'), { status: 400 });
    const agent = this.agent(agentId);
    if (!agent) throw Object.assign(new Error('Pick a person first.'), { status: 400 });
    const gate = {
      id: newId('gate'),
      kind,
      agentId,
      missionId: missionId || null,
      taskId: taskId || null,
      sentence: this.gateSentence(kind, agent.name),
      status: 'pending',
      createdAt: Date.now(),
    };
    this.state.gates = [...(this.state.gates ?? []), gate].slice(-40);
    this.sendMessage(missionId || 'room', agentId, 'maya', 'note', gate.sentence);
    this.notify('Needs your OK', gate.sentence);
    return gate;
  }

  decideGate(id, action) {
    const gate = (this.state.gates ?? []).find((g) => g.id === id);
    if (!gate) throw Object.assign(new Error('That request is gone.'), { status: 404 });
    if (gate.status !== 'pending') return { ok: true, status: gate.status };
    gate.status = action === 'accept' ? 'accepted' : 'refused';
    gate.decidedAt = Date.now();
    this.activity.add('approval', `${gate.status === 'accepted' ? 'You allowed' : 'You refused'}: ${gate.sentence}`, { missionId: gate.missionId });
    const name = this.agent(gate.agentId)?.name || 'They';
    const waiting = this.gateWaiters.has(id);
    if (gate.status === 'refused') {
      this.sendMessage(gate.missionId || 'room', gate.agentId, 'maya', 'chat', "I won't do that. You said no.");
    } else if (!waiting) {
      this.sendMessage(gate.missionId || 'room', gate.agentId, 'maya', 'chat', `${name} can do that when you send the work. Nothing starts on its own.`);
    }
    const resolve = this.gateWaiters.get(id);
    this.gateWaiters.delete(id);
    resolve?.(gate.status === 'accepted');
    this.changed();
    return { ok: true, status: gate.status };
  }

  /** Strip web, files, and the browser until the user says yes. Bash stays off. */
  async prepareTools(agent, spec) {
    // Talk-only tasks (the break room, quick chats with no job behind them) never get web, file or browser access,
    // so they never raise a permission request that could hold the room up.
    if (spec.quiet || !spec.missionId && (spec.tools ?? []).length === 0) return { tools: [], chrome: false };
    const tools = [...(spec.tools ?? [])];
    const web = tools.filter((t) => t === 'WebSearch' || t === 'WebFetch');
    const files = tools.filter((t) => ['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(t));
    const bash = tools.filter((t) => t === 'Bash');
    const plain = tools.filter((t) => !web.includes(t) && !files.includes(t) && t !== 'Bash');
    spec.toolDecision = spec.toolDecision || {};
    const missionOk = (kind) => spec.toolDecision[kind] === true
      || (this.state.gates ?? []).some((g) => g.missionId && g.missionId === spec.missionId && g.kind === kind && g.status === 'accepted');
    let allowed = [...plain];
    const ask = async (kind, list) => {
      if (!list.length) return false;
      if (spec.toolDecision[kind] != null) return spec.toolDecision[kind];
      if (missionOk(kind)) {
        spec.toolDecision[kind] = true;
        return true;
      }
      const gate = this.createGate({ kind, agentId: agent.id, missionId: spec.missionId, taskId: spec.taskId });
      agent.activity = gate.sentence;
      this.changed();
      const ok = await new Promise((resolve) => {
        this.gateWaiters.set(gate.id, resolve);
        spec.signal?.addEventListener('abort', () => resolve(false), { once: true });
      });
      if (spec.signal?.aborted) {
        if (gate.status === 'pending') gate.status = 'refused';
        throw new AbortError();
      }
      spec.toolDecision[kind] = !!ok;
      return !!ok;
    };
    const trust = this.state.settings.trust ?? DEFAULT_SETTINGS.trust;
    if (web.length && (trust.web === 'always' || await ask('web', web))) allowed.push(...web);
    if (files.length && (trust.files === 'always' || await ask('files', files))) allowed.push(...files);
    if (bash.length && missionOk('bash')) allowed.push('Bash');
    let chrome = !!spec.chrome;
    if (chrome && trust.browser !== 'always' && !(await ask('browser', ['browser']))) chrome = false;
    return { tools: allowed, chrome };
  }

  mentionRecentWork() {
    if (this.state.agents.some((a) => a.status !== 'idle' && a.id !== 'samira')) return;
    const recent = this.state.messages.filter((m) => m.kind === 'chat' || m.kind === 'debate').at(-1);
    if (recent && Date.now() - recent.t < 2 * 60 * 1000) return;
    const risky = /\b(delete|wipe|erase)\b|\bclear (the |whole |all |up )/i;
    const mission = [...this.state.missions].reverse().find((m) => m.status === 'done' && m.finalReport && !risky.test(`${m.prompt || ''} ${m.finalReport || ''}`));
    if (!mission) return;
    const line = spokenLines(mission.finalReport, 1)[0];
    if (!line) return;
    const people = [];
    for (const a of mission.plan?.assignments ?? []) for (const mem of a.members ?? []) if (mem.assignee && !people.includes(mem.assignee)) people.push(mem.assignee);
    const from = people[0] || 'maya';
    const to = people.find((id) => id !== from) || (from === 'maya' ? 'priya' : 'maya');
    // Say each finished job out loud once, not every few minutes.
    if (this.mentioned?.has(mission.id) || this.state.messages.some((m) => m.missionId === mission.id && m.from === from && m.summary === line)) return;
    (this.mentioned ??= new Set()).add(mission.id);
    this.sendMessage(mission.id, from, to, 'chat', line);
  }

  updateSettings(patch) {
    const s = this.state.settings;
    const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : undefined);
    if (typeof patch.simulation === 'boolean') s.simulation = patch.simulation;
    if (PRESETS[patch.preset]) s.preset = patch.preset;
    if (str(patch.planningModel) !== undefined) s.planningModel = str(patch.planningModel);
    if (str(patch.workerModel) !== undefined) s.workerModel = str(patch.workerModel);
    if (patch.teamModels && typeof patch.teamModels === 'object') {
      for (const t of TEAM_IDS) if (str(patch.teamModels[t]) !== undefined) s.teamModels[t] = str(patch.teamModels[t]);
    }
    if (['', 'low', 'medium', 'high'].includes(patch.effort)) s.effort = patch.effort;
    if (Array.isArray(patch.customModels)) s.customModels = [...new Set(patch.customModels.map(str).filter(Boolean))].slice(0, 12);
    if (typeof patch.approveBlueprints === 'boolean') s.approveBlueprints = patch.approveBlueprints;
    if (Number.isFinite(patch.maxConcurrent)) s.maxConcurrent = Math.min(10, Math.max(1, Math.round(patch.maxConcurrent)));
    if (typeof patch.allowBash === 'boolean') s.allowBash = patch.allowBash;
    if (typeof patch.restrictFiles === 'boolean') s.restrictFiles = patch.restrictFiles;
    if (['single', 'rotate'].includes(patch.accountMode)) s.accountMode = patch.accountMode;
    if (typeof patch.accountId === 'string' && this.accounts.get(patch.accountId)) s.accountId = patch.accountId;
    if (patch.trust && typeof patch.trust === 'object') {
      const t = { ...(s.trust ?? DEFAULT_SETTINGS.trust) };
      for (const k of ['web', 'files', 'browser']) if (['always', 'ask'].includes(patch.trust[k])) t[k] = patch.trust[k];
      s.trust = t;
    }
    if (typeof patch.notify === 'boolean') s.notify = patch.notify;
    if (patch.engine === 'cli' || patch.engine === 'harness') {
      if (patch.engine === 'harness' && !this.harnessKey()) throw new Error('Add a Claude API key first');
      s.engine = patch.engine;
    }
    for (const k of ['dailyBudgetUsd', 'jobBudgetUsd', 'quoteAskAboveUsd']) {
      if (patch[k] != null && Number.isFinite(Number(patch[k]))) s[k] = Math.max(0, Math.min(10000, Math.round(Number(patch[k]) * 100) / 100));
    }
    if (['claude', 'chatgpt'].includes(patch.provider)) {
      s.provider = patch.provider;
      const current = this.accounts.get(s.accountId);
      if (!current || current.provider !== s.provider) {
        const next = this.accounts.list.find((a) => a.provider === s.provider);
        if (next) s.accountId = next.id;
      }
      if (s.provider === 'chatgpt') this.refreshCodexModels();
    }
    this.sem.setLimit(s.maxConcurrent);
    this.changed();
  }

  /** Model/cost configuration locked into a mission when it starts. */
  resolveConfig({ preset, model } = {}) {
    const s = this.state.settings;
    const provider = s.provider === 'chatgpt' ? 'chatgpt' : 'claude';
    const presets = this.presetsFor(provider);
    const p = presets[preset] ?? presets[s.preset] ?? presets.balanced;
    const choose = (...vals) => {
      for (const v of vals) {
        const m = modelFor(provider, typeof v === 'string' ? v.trim() : '');
        if (m) return m;
      }
      return '';
    };
    const workerModel = choose(model, s.workerModel, p.workerModel);
    return {
      simulation: s.simulation,
      provider,
      preset: presets[preset] ? preset : s.preset,
      planningModel: choose(s.planningModel, p.planningModel),
      workerModel,
      teamModels: Object.fromEntries(TEAM_IDS.map((t) => [t, choose(model, s.teamModels[t], workerModel)])),
      effort: choose(s.effort, p.effort),
      maxPerTeam: p.maxPerTeam,
      lean: p.lean,
      approveBlueprints: s.approveBlueprints,
      allowBash: s.allowBash,
      restrictFiles: s.restrictFiles,
    };
  }

  toolsFor(team, cfg, agentId) {
    const bash = cfg.allowBash ? ['Bash'] : [];
    switch (team) {
      case 'research': return ['WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep', 'Write'];
      case 'execution': return ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch', ...bash];
      case 'quality': return ['Read', 'Glob', 'Grep', ...bash];
      case 'docs': return ['Read', 'Write', 'Edit', 'Glob'];
      case 'design': return ['Read', 'Write', 'Glob', 'WebFetch'];
      case 'assistant': return agentId === 'nora' ? ['WebSearch'] : [];
      default: return [];
    }
  }

  // ---------- questions to the CEO and replies from the CEO ----------

  /** Pauses the asking agent until the CEO answers. Resolves with the answer text. */
  askCeo(m, from, question, signal) {
    const q = { id: newId('q'), from, question: clip(String(question).trim(), 600), answer: null, t: Date.now(), answeredAt: null, resume: m.status };
    (m.questions ??= []).push(q);
    m.status = 'needs_input';
    this.sendMessage(m.id, from, 'ceo', 'question', q.question);
    this.notify(`${agentById[from]?.name ?? 'Someone'} has a question`, q.question);
    this.addLog(from, { kind: 'system', text: `Asked you: ${q.question}` });
    this.changed();
    return new Promise((resolve, reject) => {
      this.answerWaiters.set(q.id, resolve);
      signal?.addEventListener('abort', () => {
        this.answerWaiters.delete(q.id);
        reject(new AbortError());
      }, { once: true });
    });
  }

  answerQuestion(missionId, questionId, answer) {
    const m = this.state.missions.find((x) => x.id === missionId);
    const q = m?.questions?.find((x) => x.id === questionId);
    if (!q) throw Object.assign(new Error('That question is gone.'), { status: 404 });
    const text = String(answer ?? '').trim().slice(0, 2000);
    if (!text) throw Object.assign(new Error('Write an answer'), { status: 400 });
    if (q.answer) return { ok: true };
    q.answer = text;
    q.answeredAt = Date.now();
    this.activity.add('job', `You answered ${agentById[q.from]?.name ?? q.from}: ${clip(q.question, 100)}`, { missionId: m.id });
    this.sendMessage(m.id, 'ceo', q.from, 'chat', text);
    if (m.status === 'needs_input' && !m.questions.some((x) => !x.answer)) m.status = q.resume === 'needs_input' ? 'in_progress' : q.resume;
    const resolve = this.answerWaiters.get(q.id);
    this.answerWaiters.delete(q.id);
    resolve?.(text);
    this.changed();
    return { ok: true };
  }

  /** A reply on a job: answers an open question, adds a note while it runs, or starts a follow-up job once it is finished. */
  replyToMission(missionId, text, opts = {}) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m) throw Object.assign(new Error('No such job'), { status: 404 });
    const said = String(text ?? '').trim().slice(0, 2000);
    if (!said) throw Object.assign(new Error('Write something'), { status: 400 });
    const open = m.questions?.find((q) => !q.answer);
    if (open) return { answered: open.id, ...this.answerQuestion(m.id, open.id, said) };
    if (!['done', 'failed', 'cancelled'].includes(m.status)) {
      (m.ceoNotes ??= []).push({ text: said, t: Date.now() });
      this.sendMessage(m.id, 'ceo', 'maya', 'request', said);
      this.changed();
      return { noted: true };
    }
    return { mission: this.submitMission(said, { ...opts, followUpOf: m.id, skipMemory: true }) };
  }

  // ---------- running one agent task ----------

  async withAgent(agentId, fn) {
    const prev = this.locks.get(agentId) ?? Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    this.locks.set(agentId, prev.then(() => mine));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  /** Runs one Claude call, retrying on another account when the current one is out of usage. */
  notify(title, body) {
    if (this.state.settings.notify !== false) macNotify(title, body);
  }

  /** Estimated model spend today, from every finished task. */
  spentToday() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.state.tasks.reduce((n, t) => n + ((t.finishedAt ?? 0) >= start.getTime() ? t.costUsd || 0 : 0), 0);
  }

  /**
   * Builds the files the CEO asked for (Word, PowerPoint, PDF, Excel) from the writers' draft, or from
   * the write-up when no draft was saved. Returns the write-up with the file names, or a plain note
   * saying the file could not be made.
   */
  async deliverFiles(m, text) {
    const wanted = wantedFormats(m.prompt);
    if (!wanted.length) return text;
    const title = m.prompt.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ') || 'Document';
    try {
      const files = await makeRequested({ workspace: m.workspace, request: m.prompt, title, fallback: text.replace(/^\*\*Answer\*\*\s*/i, '') });
      m.files = files;
      this.activity.add('job', `Made ${files.join(', ')}`, { missionId: m.id });
      return `${text}\n\n**Your file:** ${files.join(', ')} (in the job folder)`;
    } catch (err) {
      this.addLog('maya', { kind: 'error', text: `Could not make the ${wanted.join(', ')} file: ${err.message}` });
      return `${text}\n\n**The ${wanted.map((f) => f.toUpperCase()).join(' and ')} file could not be made:** ${err.message}. Ask again and it will retry.`;
    }
  }

  /** The finished line as a short write-up, so History and memory have it too. */
  lineReport(m) {
    const r = m.line.ready;
    const v = r.visual ?? {};
    return `**Answer**\nYour ${m.line.name.toLowerCase()} is ready.\n\n${r.full}\n\n**Image:** ${v.concept ?? ''} (${v.size ?? ''}). Text on image: "${v.textOnImage ?? ''}".\n\n**Sources:** ${r.sources.map((s) => s.source).join('; ')}`;
  }

  lineJob(missionId) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m?.line) throw Object.assign(new Error('No such post'), { status: 404 });
    m.line.media ??= [];
    return m;
  }

  /**
   * The owner's own pictures (logo, main picture, product photos) go into the job's images/ folder, so the
   * team builds with the real files. Pictures that are not in the office's store are dropped.
   */
  stageBriefImages(brief, workspace) {
    const c = brief?.content;
    if (!c) return;
    const dir = path.join(workspace, 'images');
    const put = (file, name, max) => {
      const f = file ? this.images.open(file) : null;
      if (!f) return null;
      return `images/${optimizeForWeb(f.file, dir, name, { max })}`;
    };
    let gallery = 0;
    c.images = c.images.map((i) => ({ ...i, path: put(i.file, i.role === 'gallery' ? `gallery-${++gallery}` : i.role, { logo: 600, hero: 1600, gallery: 1400 }[i.role]) })).filter((i) => i.path);
    c.items = c.items.map((it, i) => {
      const imagePath = put(it.image, `product-${i + 1}`, 1000);
      const { imagePath: _old, ...rest } = it;
      return imagePath ? { ...rest, imagePath } : rest;
    });
  }

  /**
   * Works out what someone most likely means by a short website request, so they can confirm or tweak it
   * before any work starts. Other requests go straight through. A failed model call still gives a usable
   * brief, so the sheet always appears and they can always skip it.
   */
  async understand(prompt) {
    const text = String(prompt ?? '').trim();
    if (!looksLikeSite(text)) return { needed: false };
    const cfg = this.resolveConfig({});
    if (cfg.simulation) return { needed: true, brief: heuristicBrief(text), source: 'quick' };
    try {
      const res = await this.callModel({ prompt: intakePrompt(text), system: INTAKE_SYSTEM, lean: true, tools: [], model: 'haiku', schema: BRIEF_SCHEMA, cwd: this.workspaceDir }, cfg, () => {}, 'maya');
      const raw = parseStructured(res);
      if (!raw?.sections?.length) throw new Error('empty brief');
      return { needed: true, brief: normalizeBrief(raw, heuristicBrief(text)), source: 'ai', costUsd: res.costUsd ?? 0 };
    } catch {
      return { needed: true, brief: heuristicBrief(text), source: 'quick' };
    }
  }

  /**
   * A Careers desk action becomes a job of its own: no planning, one agent running career-ops in your
   * career-ops data folder, with the career-ops code folder added. You clicked it, so files, web and
   * commands are allowed for that run.
   */
  startCareer(actionId, input = {}) {
    const req = this.careers.request(actionId, input);
    const config = this.resolveConfig({});
    const m = {
      id: newId('mission'),
      prompt: req.detail && req.action.input !== 'count' ? `${req.label}\n\n${clip(req.detail, 4000)}` : req.label,
      status: 'in_progress',
      createdAt: Date.now(),
      finishedAt: null,
      workspace: req.dataRoot,
      scratch: false,
      plan: { summary: req.action.about, assignments: [{ id: 'career', team: this.agent(req.action.agent)?.team ?? 'research', squad: 'Career desk', objective: req.label, dependsOn: [], members: [{ assignee: req.action.agent, title: req.label, instructions: req.action.about }], status: 'pending', report: null }] },
      blueprint: null,
      finalReport: null,
      error: null,
      costUsd: 0,
      calls: 0,
      config,
      simulation: config.simulation,
      notes: {},
      source: null,
      attachmentIds: [],
      attachments: [],
      carriedFrom: null,
      followUpOf: null,
      playbookId: null,
      repoId: null,
      repo: null,
      line: null,
      career: { action: req.action.id, mode: req.action.mode, label: req.label, input: { text: String(input.text ?? '').slice(0, 2000), report: input.report ?? null, count: input.count ?? null } },
      questions: [],
      ceoNotes: [],
      broughtForward: false,
    };
    this.state.missions.push(m);
    this.activity.add('job', `Careers: ${req.label}`, { who: 'you', missionId: m.id });
    this.changed();
    this.runMission(m);
    return m;
  }

  async runCareer(m, base) {
    const req = this.careers.request(m.career.action, m.career.input);
    const a = m.plan.assignments[0];
    a.status = 'running';
    this.changed();
    const res = await this.runTask(a.members[0].assignee, {
      ...base,
      cwd: req.dataRoot,
      addDirs: [req.projectRoot],
      lean: false,
      kind: 'work',
      title: req.label,
      system: CAREER_SYSTEM,
      prompt: careerPrompt(req),
      tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebFetch', 'WebSearch'],
      toolDecision: { web: true, files: true, bash: true },
      effort: m.config.effort || 'high',
    });
    a.status = 'done';
    a.report = res.text;
    m.finalReport = res.text;
    const stop = /^needs_confirmation:\s*(\S+)\s*(.*)$/m.exec(res.text ?? '');
    m.career.needs = stop ? { gate: stop[1], detail: stop[2] } : null;
    m.result = careerCard(res.text, m.career.needs);
    m.status = 'done';
    this.sendMessage(m.id, a.members[0].assignee, 'ceo', 'report', clip(res.text, 1500));
  }

  /**
   * You confirmed "Post to Instagram". The pictures become Instagram-ready JPEGs, go up to your Vercel
   * or Netlify so Instagram can fetch them, and the post is published with the finished caption.
   */
  postToInstagram(missionId, { again = false } = {}) {
    const m = this.lineJob(missionId);
    if (m.line.id !== 'instagram_post') throw new Error('Only Instagram posts can go to Instagram');
    const r = m.line.ready;
    if (!r) throw new Error('The post is not finished yet');
    const pub = (m.line.publish ??= { busy: null, error: null, post: null, picsSite: null, picsHost: null });
    if (pub.busy) throw new Error('Already posting');
    if (pub.post && !again) throw new Error('This post is already on Instagram');
    const acct = this.social.publicState().networks.find((n) => n.id === 'instagram');
    if (!acct.connected) throw new Error('Connect Instagram first');
    const hosts = this.deploys.publicState().hosts.filter((h) => h.kind === 'host' && h.connected).map((h) => h.id);
    const host = hosts.includes(pub.picsHost) ? pub.picsHost : hosts[0];
    if (!host) throw new Error('Instagram fetches pictures from a public link. Connect Netlify or Vercel first (free).');
    const pictures = m.line.media.map((x) => this.images.open(x.file)).filter(Boolean);
    const caption = r.full;
    const problems = checkPost({ caption, pictures });
    if (problems.length) throw new Error(problems.join(' '));
    pub.busy = { step: 'Getting the pictures ready' };
    pub.error = null;
    this.changed();
    const step = (t) => {
      if (pub.busy) pub.busy.step = t;
      this.changed();
    };
    const dir = path.join(os.tmpdir(), 'mirage-labs-instagram', m.id);
    (async () => {
      fs.rmSync(dir, { recursive: true, force: true });
      await preparePictures(pictures.map((p) => p.file), dir);
      step('Putting the pictures online for Instagram');
      const name = pub.picsSite ?? siteName(`${clip(m.prompt, 40)} pics`);
      const site = await this.deploys.hostFiles(host, { folder: dir, name, previous: pub.picsHost === host && pub.picsSite ? { siteId: pub.picsSite } : null, onStep: () => {} });
      pub.picsSite = site.siteId;
      pub.picsHost = host;
      const token = await this.social.freshToken('instagram');
      const urls = pictures.map((_, i) => `${site.url.replace(/\/$/, '')}/${i + 1}.jpg`);
      return publishInstagram({ token, caption, imageUrls: urls, onStep: step });
    })()
      .then((post) => {
        pub.post = { id: post.id, permalink: post.permalink, username: post.username, pictures: pictures.length, at: Date.now() };
        this.activity.add('job', `Posted to Instagram as @${post.username}: ${post.permalink}`, { missionId: m.id, who: 'you' });
        this.notify('Posted to Instagram', `@${post.username}`);
      })
      .catch((err) => {
        pub.error = clip(err.message, 800);
        this.activity.add('job', `Posting to Instagram failed: ${clip(err.message, 140)}`, { missionId: m.id, who: 'you' });
      })
      .finally(() => {
        pub.busy = null;
        fs.rmSync(dir, { recursive: true, force: true });
        this.changed();
      });
    return { ok: true };
  }

  mediaChanged(m, text) {
    if (m.line.ready) m.result = lineCard(m.line);
    this.activity.add('job', text, { missionId: m.id });
    this.changed();
  }

  /** A photo you uploaded for a post. */
  addMedia(missionId, buf) {
    const m = this.lineJob(missionId);
    if (m.line.media.length >= 10) throw new Error('Instagram allows up to 10 pictures in one post');
    const file = this.images.upload(buf);
    m.line.media.push({ file, source: 'upload', prompt: null, at: Date.now() });
    this.mediaChanged(m, 'You added a photo to the post');
    return { file };
  }

  /** Makes a picture for a post from a prompt (Mei's, or yours). */
  async generateMedia(missionId, prompt) {
    const m = this.lineJob(missionId);
    if (m.line.media.length >= 10) throw new Error('Instagram allows up to 10 pictures in one post');
    const v = m.line.stations.find((s) => s.id === 'visual')?.output ?? {};
    const { file, service } = await this.images.generate({ prompt, size: v.size, palette: v.palette, text: v.textOnImage, practice: m.simulation });
    m.line.media.push({ file, source: 'ai', service, prompt: String(prompt).slice(0, 3000), at: Date.now() });
    this.mediaChanged(m, `Made a picture for the post with ${service === 'practice' ? 'a practice image' : service}`);
    return { file };
  }

  removeMedia(missionId, file) {
    const m = this.lineJob(missionId);
    const before = m.line.media.length;
    m.line.media = m.line.media.filter((x) => x.file !== file);
    if (m.line.media.length === before) throw Object.assign(new Error('No such picture'), { status: 404 });
    this.images.remove(file);
    this.mediaChanged(m, 'You removed a picture from the post');
    return { ok: true };
  }

  /** You changed a station's card by hand. The finished post updates straight away. */
  editStation(missionId, stationId, output) {
    const m = this.state.missions.find((x) => x.id === missionId);
    const st = m?.line?.stations.find((s) => s.id === stationId);
    if (!st) throw Object.assign(new Error('No such station'), { status: 404 });
    if (!output || typeof output !== 'object') throw Object.assign(new Error('Nothing to save'), { status: 400 });
    st.output = { ...(st.output ?? {}), ...output };
    st.edited = true;
    if (m.line.ready) {
      m.line.ready = assemble(m.line);
      m.result = lineCard(m.line);
    }
    this.activity.add('job', `You edited the ${st.label} card`, { missionId: m.id });
    this.changed();
    return { ok: true };
  }

  /** Sends a station back with your note; it and every station after it run again. */
  redoStation(missionId, stationId, note) {
    const m = this.state.missions.find((x) => x.id === missionId);
    const line = m?.line;
    if (!line?.stations.some((s) => s.id === stationId)) throw Object.assign(new Error('No such station'), { status: 404 });
    if (!['done', 'failed', 'cancelled'].includes(m.status)) throw Object.assign(new Error('Wait until the line stops, then send it back'), { status: 409 });
    let reset = false;
    for (const st of line.stations) {
      if (st.id === stationId) reset = true;
      if (!reset) continue;
      st.status = st.id === stationId ? 'rework' : 'waiting';
      st.note = st.id === stationId ? String(note || 'Try a different approach.').slice(0, 600) : null;
    }
    line.ready = null;
    line.reworks = Math.max(line.reworks, 1);
    m.status = 'in_progress';
    m.error = null;
    m.finishedAt = null;
    this.activity.add('job', `You sent ${stationId} back: ${clip(note || '', 100)}`, { missionId: m.id });
    this.changed();
    this.runMission(m);
    return { ok: true };
  }

  /** Stops a call before it starts when a spending limit is reached. */
  checkBudget(spec) {
    const s = this.state.settings;
    if (s.dailyBudgetUsd > 0) {
      const spent = this.spentToday();
      if (spent >= s.dailyBudgetUsd) {
        const err = new Error(`Today's spending limit of $${s.dailyBudgetUsd.toFixed(2)} is reached (about $${spent.toFixed(2)} used). Raise it in Settings, or wait until tomorrow.`);
        err.code = 'BUDGET';
        throw err;
      }
    }
    const m = spec.missionId ? this.state.missions.find((x) => x.id === spec.missionId) : null;
    if (m && s.jobBudgetUsd > 0 && (m.costUsd || 0) >= s.jobBudgetUsd) {
      const err = new Error(`This job reached its spending limit of $${s.jobBudgetUsd.toFixed(2)}. Raise it in Settings to let it continue.`);
      err.code = 'BUDGET';
      throw err;
    }
  }

  /** The Claude API key for the Mirage harness: the Keychain, or ANTHROPIC_API_KEY for headless setups. */
  harnessKey() {
    if (this._harnessKey !== undefined) return this._harnessKey;
    let key = keychain.available ? keychain.getSecret('harness.apiKey') : null;
    if (!key && !keychain.available) {
      try {
        key = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'harness.json'), 'utf8')).apiKey ?? null;
      } catch {}
    }
    this._harnessKey = key || process.env.ANTHROPIC_API_KEY || null;
    return this._harnessKey;
  }

  /** Saves (or with an empty key, removes) the harness's Claude API key. Removing it switches back to Claude Code. */
  setHarnessKey(key) {
    const k = String(key ?? '').trim();
    if (k && !/^sk-ant-/.test(k)) throw new Error('That does not look like a Claude API key (it starts with sk-ant-)');
    if (keychain.available) {
      if (k) keychain.setSecret('harness.apiKey', k);
      else keychain.deleteSecret('harness.apiKey');
    } else {
      const f = path.join(this.dataDir, 'harness.json');
      if (k) fs.writeFileSync(f, JSON.stringify({ apiKey: k }), { mode: 0o600 });
      else fs.rmSync(f, { force: true });
    }
    this._harnessKey = undefined;
    if (!this.harnessKey() && this.state.settings.engine === 'harness') this.state.settings.engine = 'cli';
    this.changed();
    return { ok: true, hasKey: Boolean(this.harnessKey()) };
  }

  /** One tiny call to check the key works. Costs a fraction of a cent. */
  async testHarness() {
    const res = await runHarness({ prompt: 'Reply with exactly: OK', system: 'Reply with exactly OK.', model: 'haiku', cwd: this.workspaceDir, apiKey: this.harnessKey() });
    return { ok: /\bOK\b/.test(res.text), model: res.model, durationMs: res.durationMs, costUsd: res.costUsd };
  }

  /** Claude tasks go to the Mirage harness when it is switched on. The browser (Chrome) still needs Claude Code. */
  usesHarness(spec, provider) {
    return provider === 'claude' && this.state.settings.engine === 'harness' && !spec.chrome && !spec.addDirs?.length && Boolean(this.harnessKey());
  }

  async callModel(spec, cfg, onEvent, agentId) {
    const settings = this.state.settings;
    if (cfg.simulation) return runMock({ ...spec, onEvent });
    if (spec.missionId) await this.holdAtCap(spec.missionId, spec.signal);
    this.checkBudget(spec);
    const provider = cfg.provider || settings.provider || 'claude';
    if (this.usesHarness(spec, provider)) return runHarness({ ...spec, apiKey: this.harnessKey(), onEvent });
    const run = provider === 'chatgpt' ? runCodex : runClaude;
    const tried = [];
    let effort = provider === 'claude' && isHaiku(spec.model) ? undefined : spec.effort;
    for (;;) {
      const account = this.accounts.pick({ ...settings, provider }, tried);
      if (!account) throw this.lastLimitError ?? new Error(provider === 'chatgpt' ? 'No ChatGPT account available' : 'No Claude account available');
      try {
        const res = await run({ ...spec, effort, account, onEvent });
        this.accounts.clearLimited(account.id);
        return res;
      } catch (err) {
        if (err.code === 'EFFORT' && effort) {
          effort = undefined;
          continue;
        }
        if (err.code !== 'USAGE_LIMIT') throw err;
        this.accounts.markLimited(account.id, err.message);
        this.lastLimitError = err;
        tried.push(account.id);
        if (settings.accountMode !== 'rotate') throw err;
        this.addLog(agentId, { kind: 'system', text: `${account.label} is out of usage — trying another account` });
      }
    }
  }

  async runTask(agentId, spec) {
    const agent = this.agent(agentId);
    const mission = spec.missionId ? this.state.missions.find((m) => m.id === spec.missionId) : null;
    const cfg = mission?.config ?? spec.config;
    const task = {
      id: newId('t'),
      missionId: spec.missionId ?? null,
      agentId,
      kind: spec.kind,
      title: spec.title,
      status: 'queued',
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      output: '',
      error: null,
      toolCalls: [],
      costUsd: 0,
      model: null,
      requestedModel: spec.model || 'CLI default',
    };
    // A question to someone mid-job runs beside the job: no queue, and their status stays on the job.
    const quiet = spec.quiet ?? (spec.kind === 'chat' && (agent.status !== 'idle' || agent.pending > 0));
    task.quiet = quiet;
    this.state.tasks.push(task);
    if (!quiet) {
      agent.pending++;
      if (agent.status === 'idle') agent.status = 'queued';
    }
    this.changed();

    const lane = quiet ? (_id, fn) => fn() : (id, fn) => this.withAgent(id, fn);
    return lane(agentId, async () => {
      if (!quiet) {
        await this.sem.acquire();
        agent.pending--;
      }
      try {
        if (mission?.repo) spec = { ...spec, disallow: AGENT_GIT_DENY };
        const servers = {};
        const mcpAllow = [];
        if (agent.team === 'assistant') {
          const file = this.assistant.writeMcpConfig(agentId);
          Object.assign(servers, JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers ?? {});
          mcpAllow.push(...ASSISTANT_TOOLS);
          spec = { ...spec, chrome: agentId === 'ava' };
        }
        if (spec.connectors?.length && !cfg?.simulation) {
          const r = this.connectors.resolve(spec.connectors, { url: `http://127.0.0.1:${this.port}/api/internal/assistant`, token: this.assistant.token, agentId });
          Object.assign(servers, r.servers);
          mcpAllow.push(...r.allow);
          if (r.used.length) this.addLog(agentId, { kind: 'system', text: `Connected apps for this job: ${r.used.join(', ')}` });
        }
        if (Object.keys(servers).length) {
          const file = path.join(this.dataDir, `mcp-${agentId}.json`);
          fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
          fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }, null, 2), { mode: 0o600 });
          spec = { ...spec, mcpConfig: file, mcpAllow };
        }
        task.startedAt = Date.now();
        if (!quiet) agent.currentTaskId = task.id;
        spec.taskId = task.id;
        agent.lastError = null;
        this.addLog(agentId, { kind: 'task_start', taskId: task.id, text: spec.title });

        for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
          try {
            if (spec.signal?.aborted) throw new AbortError();
            if (attempt > 1) await pause(1200 * (attempt - 1), spec.signal);
            task.status = 'running';
            if (!quiet) {
              agent.status = spec.kind === 'work' || spec.kind === 'chat' ? 'working' : 'thinking';
              agent.activity = attempt === 1
                ? ({ plan: 'Planning the work…', blueprint: 'Sketching the blueprint…', final: 'Writing the CEO briefing…', chat: 'Answering your question…' }[spec.kind] ?? 'Getting started…')
                : `Trying again (${attempt} of ${MAX_TRIES})…`;
              agent.activityTool = null;
            }
            this.changed();

            const prepared = await this.prepareTools(agent, spec);
            const res = await this.callModel(
              { ...spec, tools: prepared.tools, chrome: prepared.chrome, restricted: cfg.restrictFiles && prepared.tools.length > 0 },
              cfg,
              (ev) => this.onRunEvent(agent, task, ev),
              agentId,
            );
            await this.assistant.awaitPendingForTask(task.id, spec.signal);
            const decided = this.assistant.actions.filter((a) => a.taskId === task.id && a.decidedAt);
            if (decided.length) {
              const lines = decided.map((a) => `- ${a.kind === 'purchase' ? 'Checkout' : 'Send'}: ${a.status}${a.amountUsd != null ? ` ($${Number(a.amountUsd).toFixed(2)})` : ''}`);
              res.text = `${res.text || ''}\n\nYour decisions:\n${lines.join('\n')}`;
            }

            task.status = 'done';
            task.output = res.text;
            task.costUsd = res.costUsd;
            task.model = res.model ?? task.model;
            // Tokens, how full the model's context got, and the per-model split, for the Usage screen.
            task.tokens = res.tokens ?? null;
            task.perModel = res.perModel ?? null;
            task.peakContext = res.peakContext ?? null;
            task.contextWindow = res.contextWindow ?? null;
            agent.costUsd += res.costUsd;
            agent.tasksDone.push(task.id);
            if (mission) {
              mission.costUsd += res.costUsd;
              mission.calls += 1;
            }
            this.addLog(agentId, { kind: 'task_done', taskId: task.id, text: `Finished: ${spec.title}` });
            return res;
          } catch (err) {
            const cancelled = err instanceof AbortError || spec.signal?.aborted;
            if (!cancelled && mission) mission.calls += 1;
            if (!cancelled && attempt < MAX_TRIES && shouldRetry(err, spec.signal)) {
              agent.lastError = err.message;
              this.addLog(agentId, { kind: 'system', taskId: task.id, text: `Trying again (${attempt + 1} of ${MAX_TRIES}). ${err.message}` });
              this.changed();
              continue;
            }
            const message = !cancelled && attempt > 1 ? `${err.message} (tried ${attempt} times)` : err.message;
            task.status = cancelled ? 'cancelled' : 'failed';
            task.error = message;
            if (!cancelled) agent.lastError = message;
            this.addLog(agentId, { kind: cancelled ? 'system' : 'error', taskId: task.id, text: cancelled ? `Cancelled: ${spec.title}` : message });
            if (message !== err.message) err.message = message;
            throw err;
          }
        }
      } finally {
        task.finishedAt = Date.now();
        if (!quiet) {
          this.sem.release();
          agent.currentTaskId = null;
          agent.activity = '';
          agent.activityTool = null;
          agent.status = agent.pending > 0 ? 'queued' : 'idle';
        }
        this.changed();
      }
    });
  }

  /** The plan's usage windows, as the Claude CLI last reported them. Kept so the Usage screen can show them between runs. */
  recordLimits(info) {
    const next = parseLimits(info);
    if (!next) return;
    this.limits = { ...this.limits, ...next, fiveHour: next.fiveHour ?? this.limits?.fiveHour ?? null, sevenDay: next.sevenDay ?? this.limits?.sevenDay ?? null };
    try {
      fs.writeFileSync(this.limitsFile, JSON.stringify(this.limits), { mode: 0o600 });
    } catch {}
    this.changed();
  }

  usageSummary() {
    return summarize({ tasks: this.state.tasks, missions: this.state.missions, settings: this.state.settings, limits: this.limits });
  }

  /** One tiny Claude call (a fraction of a cent) so the limits are fresh even when nothing has run lately. */
  async refreshLimits() {
    if (this.state.settings.simulation) throw new Error('Simulation is on, so there are no real limits to read');
    const account = this.accounts.pick({ ...this.state.settings, provider: 'claude' }, []);
    if (!account) throw new Error('No Claude account available');
    const before = this.limits?.seenAt ?? 0;
    try {
      await runClaude({ prompt: 'Reply with exactly: OK', system: 'Reply with exactly OK.', model: 'haiku', cwd: this.workspaceDir, account, onEvent: (ev) => ev.kind === 'limits' && this.recordLimits(ev.info) });
    } catch (err) {
      // A refused call still reports the limits first; only a missing report is a real failure.
      if ((this.limits?.seenAt ?? 0) <= before) throw err;
    }
    return this.limits;
  }

  onRunEvent(agent, task, ev) {
    if (ev.kind === 'limits') {
      this.recordLimits(ev.info);
      return;
    }
    if (task.quiet) {
      // Side questions log to the agent's screen but never overwrite what their job is showing.
      if (ev.kind === 'tool_use' || ev.kind === 'text') this.addLog(agent.id, { kind: ev.kind, taskId: task.id, name: ev.name, text: ev.kind === 'text' ? clip(ev.text, 6000) : describeTool(ev.name, ev.input) });
      this.changed();
      return;
    }
    if (ev.kind === 'tool_use') {
      const summary = describeTool(ev.name, ev.input);
      if (ev.name !== 'StructuredOutput') {
        task.toolCalls.push({ id: ev.id, name: ev.name, summary, input: clip(JSON.stringify(ev.input, null, 2), 3000), status: 'running', result: null, t: Date.now() });
        agent.toolCallCount++;
      }
      agent.activity = summary;
      agent.activityTool = ev.name;
      this.addLog(agent.id, { kind: 'tool_use', taskId: task.id, toolUseId: ev.id, name: ev.name, text: summary, input: clip(JSON.stringify(ev.input, null, 2), 3000) });
      const mission = this.state.missions.find((m) => m.id === task.missionId);
      if (mission?.config?.simulation) {
        const signal = task.missionId ? this.controllers.get(task.missionId)?.signal : null;
        this.assistant.captureSimTool(this, agent, task, ev.name, ev.input ?? {}, signal);
      }
    } else if (ev.kind === 'tool_result') {
      const call = task.toolCalls.find((c) => c.id === ev.toolUseId);
      if (call) {
        call.status = ev.isError ? 'error' : 'done';
        call.result = clip(ev.text, 4000);
      }
      this.addLog(agent.id, { kind: 'tool_result', taskId: task.id, toolUseId: ev.toolUseId, name: call?.name, text: clip(ev.text, 2000), isError: ev.isError });
    } else if (ev.kind === 'text') {
      agent.activity = clip(ev.text.replace(/\s+/g, ' '), 90);
      agent.activityTool = null;
      this.addLog(agent.id, { kind: 'text', taskId: task.id, text: clip(ev.text, 6000) });
    } else {
      if (ev.model) {
        task.model = ev.model;
        agent.model = ev.model;
      }
      this.addLog(agent.id, { kind: ev.kind, taskId: task.id, text: clip(ev.text, 3000) });
    }
    this.changed();
  }

  // ---------- model tests ----------

  async testModel(model) {
    const key = model || 'default';
    this.modelTests[key] = { status: 'running', t: Date.now() };
    this.changed();
    try {
      const provider = this.state.settings.provider === 'chatgpt' ? 'chatgpt' : 'claude';
      if (this.usesHarness({}, provider)) {
        const res = await runHarness({ prompt: 'Reply with exactly: OK', system: 'Reply with exactly OK.', model: model || undefined, cwd: this.workspaceDir, apiKey: this.harnessKey() });
        this.modelTests[key] = { status: 'ok', resolved: res.model, durationMs: res.durationMs, t: Date.now() };
        this.changed();
        return this.modelTests[key];
      }
      const run = provider === 'chatgpt' ? runCodex : runClaude;
      const account = this.accounts.pick(this.state.settings);
      const usable = modelFor(provider, model);
      const res = await run({
        prompt: 'Reply with exactly: OK',
        system: 'Reply with exactly OK.',
        lean: true,
        tools: [],
        model: usable || undefined,
        cwd: this.workspaceDir,
        account,
      });
      this.modelTests[key] = { status: 'ok', resolved: res.model, durationMs: res.durationMs, t: Date.now() };
    } catch (err) {
      this.modelTests[key] = { status: 'error', error: err.message, t: Date.now() };
    }
    this.changed();
    return this.modelTests[key];
  }

  // ---------- missions ----------

  /**
   * `source` is set for missions sent from a paired phone; with `holdForMac` they wait
   * in `awaiting_mac_approval` until someone approves them on the Mac itself.
   */
  /** The CEO's words plus any documents they attached. The saved prompt stays short. */
  missionRequest(m) {
    const parts = [m.prompt];
    const about = this.studio?.data.aboutMe;
    if (about) parts.push(`About the CEO (use this to tailor the work):\n${about}`);
    if (m?.repo) parts.push(`The CEO's project "${m.repo.name}" is checked out at ./code on its own branch ${m.repo.branch} (started from ${m.repo.base}). Read and change code only inside ./code. Do not commit, push, merge, reset or switch branches: the CEO reviews every change and commits it. Say which files you changed and why.`);
    if (m?.brief) parts.push(siteBriefText(m.brief));
    const docs = this.documents.block(m?.attachmentIds);
    if (docs) parts.push(docs);
    const note = this.carriedNote(m);
    if (note) parts.push(note);
    const answered = (m?.questions ?? []).filter((q) => q.answer);
    if (answered.length) parts.push(`The CEO answered these questions:\n${answered.map((q) => `- ${agentById[q.from]?.name ?? q.from} asked: ${q.question}\n  CEO: ${q.answer}`).join('\n')}`);
    if (m?.ceoNotes?.length) parts.push(`The CEO added while the job was running (follow these):\n${m.ceoNotes.map((n) => `- ${n.text}`).join('\n')}`);
    return parts.filter(Boolean).join('\n\n');
  }

  /** Plain one-line outcome, safe to show a person. */
  happenedLine(m) {
    if (!m) return '';
    if (m.status === 'failed') return 'That one did not finish.';
    if (m.status !== 'done') return 'That one is still in progress.';
    const text = String(m.finalReport ?? '');
    const match = text.match(/\*\*What happened\*\*\s*([\s\S]*?)(?=\n\*\*|$)/);
    const body = (match ? match[1] : text).replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
    return body ? body.slice(0, 320) : 'It finished.';
  }

  jobFileNames(m) {
    const names = [];
    const root = path.resolve(this.workspaceDir);
    const dir = m?.workspace ? path.resolve(m.workspace) : '';
    if (dir && dir !== root && isInside(root, dir) && fs.existsSync(dir)) {
      const walk = (d, depth) => {
        if (depth > 2 || names.length >= 6) return;
        let entries = [];
        try { entries = fs.readdirSync(d); } catch { return; }
        for (const n of entries) {
          if (n.startsWith('.') || names.length >= 6) continue;
          const p = path.join(d, n);
          let st;
          try { st = fs.lstatSync(p); } catch { continue; }
          if (st.isSymbolicLink()) continue;
          if (st.isDirectory()) walk(p, depth + 1);
          else names.push(path.relative(dir, p));
        }
      };
      walk(dir, 0);
    }
    for (const n of m?.attachments ?? []) {
      if (names.length >= 6) break;
      if (!names.some((f) => f === n || f.endsWith(`/${n}`))) names.unshift(n);
    }
    return names.slice(0, 6);
  }

  /** Newest jobs for one person, in everyday words, with the folder name and the files. */
  recentWork(agentId) {
    const involved = (m) => (m.plan?.assignments ?? []).some((a) => (a.members ?? []).some((x) => x.assignee === agentId));
    let list = [...this.state.missions].reverse().filter(involved).slice(0, 3);
    const own = list.length > 0;
    if (!own) list = [...this.state.missions].reverse().slice(0, 1);
    if (!list.length) return 'No finished work yet.';
    const lines = list.map((m, i) => {
      const when = new Date(m.createdAt).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' });
      const files = this.jobFileNames(m);
      const folder = m.workspace ? path.basename(m.workspace) : '';
      const label = i === 0 ? 'Newest' : 'Before that';
      return `${label} (${when}): They asked "${clip(m.prompt, 140)}". ${this.happenedLine(m)}${files.length ? ` Files: ${files.join(', ')}.` : ''}${folder ? ` Mirage Labs folder: ${folder}.` : ''}`;
    });
    return [
      own
        ? 'Work this person actually did, newest first. A follow-up means this list, not an older chat.'
        : 'This person was not on the recent jobs. The newest job in the office:',
      ...lines,
      'If they ask where a file is, name the Mirage Labs folder above and say they can open it from the mission panel. Do not give a full computer path. If the newest attempt says the file was missing, the file listed on the earlier job is the one they mean.',
    ].join('\n');
  }

  carriedNote(m) {
    if (!m?.carriedFrom) return '';
    const prev = this.state.missions.find((x) => x.id === m.carriedFrom);
    if (!prev) return 'This follows an earlier request. The earlier files are already in this folder, under from-earlier-job. Read them. Do not ask the CEO to send the same file again.';
    if (prev.scratch) return `This follows an earlier request: "${clip(prev.prompt, 140)}". ${this.happenedLine(prev)}${prev.finalReport ? ` What the team reported last time:\n---\n${clip(prev.finalReport, 1500)}\n---\n` : ''}`;
    const result = m.followUpOf && prev.finalReport ? ` What the team reported last time:\n---\n${clip(prev.finalReport, 1500)}\n---\n` : '';
    if (hasSite(prev)) return `This follows an earlier request: "${clip(prev.prompt, 140)}". ${this.happenedLine(prev)}${result} The site the team built then is already at the top of this folder: its pages, styles, scripts and pictures. Change those files in place and keep every link relative to the top of this folder. Never link to anything inside from-earlier-job: it is not published, so a picture there would be missing on the live site. from-earlier-job only has notes: TEAM-NOTES.md (each squad's full report, such as a reviewer's issue list) and the earlier blueprint. Do not say the folder is empty, and do not ask the CEO to send the files again.`;
    return `This follows an earlier request: "${clip(prev.prompt, 140)}". ${this.happenedLine(prev)}${result} The earlier files are already in this folder, under from-earlier-job (TEAM-NOTES.md there has each squad's full report, such as a reviewer's issue list). Read them before you answer. Do not say the folder is empty, and do not ask the CEO to send the same file again. If you change or rebuild them, save the finished files at the top of this folder (not inside from-earlier-job), so the CEO gets the new version.`;
  }

  /** Copies the earlier job's write-up and files into the new folder so the team can open them. */
  copyEarlierFiles(prev, workspace, skipNames = []) {
    if (!prev?.workspace) return [];
    const root = path.resolve(this.workspaceDir);
    const src = path.resolve(prev.workspace);
    const destRoot = path.resolve(workspace);
    if (!isInside(root, src) || src === root || !isInside(root, destRoot) || src === destRoot) return [];
    const dest = path.join(destRoot, 'from-earlier-job');
    fs.mkdirSync(dest, { recursive: true });
    // A website is edited in place: its files go to the top of the folder, where publishing looks. Only the
    // notes stay in from-earlier-job, which is never published (a page linking into it ships broken pictures).
    const site = hasSite(prev);
    const skip = new Set(skipNames);
    const copied = [];
    // `rel` may keep sub-folders (a site's assets/), but never climbs out of either folder.
    const take = (from, rel, into = dest) => {
      const abs = path.resolve(from);
      const parts = String(rel ?? '').split(/[\\/]+/).filter((x) => x && x !== '.' && x !== '..');
      const safe = parts.join('/');
      if (!safe || parts.some((x) => x.startsWith('.')) || skip.has(safe) || copied.includes(safe) || copied.length >= 60) return;
      if (!isInside(src, abs) || !fs.existsSync(abs)) return;
      let st;
      try { st = fs.lstatSync(abs); } catch { return; }
      if (!st.isFile() || st.isSymbolicLink() || st.size > 20 * 1024 * 1024) return;
      const to = path.join(into, ...parts);
      if (!isInside(into, to) || fs.existsSync(to)) return;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(abs, to);
      copied.push(safe);
    };
    for (const name of ['DOCUMENT.md', 'ANSWER.md', 'BLUEPRINT.md']) take(path.join(src, name), name);
    // Everything the earlier job made (a page, its CSS, a spreadsheet), so a follow-up can change it.
    for (const rel of prev.files ?? []) take(path.join(src, rel), rel, site && !/\.md$/i.test(rel) ? destRoot : dest);
    const att = path.join(src, 'attachments');
    if (fs.existsSync(att)) {
      for (const n of fs.readdirSync(att)) take(path.join(att, n), n);
    }
    // What each squad reported (a reviewer's full issue list), so "fix what Diego found" has the list.
    const notes = this.state.tasks
      .filter((t) => t.missionId === prev.id && t.kind === 'work' && t.status === 'done' && t.output)
      .map((t) => `## ${this.agent(t.agentId)?.name ?? 'Team'}: ${t.title}\n\n${clip(t.output, 20000)}`);
    if (notes.length && !skip.has('TEAM-NOTES.md')) {
      fs.writeFileSync(path.join(dest, 'TEAM-NOTES.md'), `# What the team reported last time\n\n${notes.join('\n\n')}\n`);
      copied.push('TEAM-NOTES.md');
    }
    return copied;
  }

  submitMission(prompt, { preset, model, source, holdForMac, skipMemory, attachments, followUpOf, playbookId, repoId, lineId, brief } = {}) {
    // Only plain text is a request. An object here used to become "[object Object]" and go to Maya as a real job.
    if (prompt != null && typeof prompt !== 'string') throw Object.assign(new Error('The request has to be text.'), { status: 400 });
    let docs = this.documents.load(attachments);
    const asked = String(prompt ?? '').trim() || (docs.length ? 'Please use the attached documents.' : '');
    if (!asked) throw Object.assign(new Error('Tell the manager what you need'), { status: 400 });
    const follow = isFollowUp(asked);
    if (!skipMemory && !brief && !docs.length && !follow && !lineId && !lineFor(asked) && !wantedFormats(asked).length) {
      const hit = this.memory.search(asked, { agentId: 'maya' });
      if (hit) return this.missionFromMemory(asked, hit, { preset, model, source });
    }
    const earlier = followUpOf ? this.state.missions.find((x) => x.id === followUpOf) ?? null : !docs.length && follow ? pickEarlierJob(this.state.missions, asked) : null;
    if (earlier) docs = this.documents.load(earlier.attachmentIds);
    const created = new Date();
    const slug = asked.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mission';
    const stamp = created.toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const playbook = playbookId ? (this.studio.data.playbooks ?? []).find((p) => p.id === playbookId) : null;
    // A confirmed website brief always keeps its files: the site is the whole point of the job.
    const scratch = !brief && !(earlier && hasSite(earlier)) && !keepsFiles(asked, { repoId, playbookText: playbook ? JSON.stringify(playbook.squads ?? []) : '' });
    const workspace = path.join(scratch ? SCRATCH : this.workspaceDir, `${stamp}-${slug}`);
    fs.mkdirSync(workspace, { recursive: true });
    this.documents.copyInto(docs, workspace);
    const confirmedBrief = brief ? normalizeBrief(brief) : null;
    if (confirmedBrief) this.stageBriefImages(confirmedBrief, workspace);
    const brought = earlier ? this.copyEarlierFiles(earlier, workspace, docs.map((d) => d.name)) : [];
    const config = this.resolveConfig({ preset, model });
    const mission = {
      id: newId('mission'),
      prompt: asked,
      status: 'planning',
      createdAt: created.getTime(),
      finishedAt: null,
      workspace,
      scratch,
      plan: null,
      blueprint: null,
      finalReport: null,
      error: null,
      costUsd: 0,
      calls: 0,
      config,
      simulation: config.simulation,
      notes: {},
      source: source ?? null,
      attachmentIds: docs.map((d) => d.id),
      attachments: docs.length ? docs.map((d) => d.name) : brought.filter((n) => !/^DOCUMENT\.md$|^ANSWER\.md$/i.test(n)),
      carriedFrom: earlier?.id ?? null,
      followUpOf: followUpOf ?? null,
      playbookId: playbookId ?? null,
      repoId: repoId && this.repos.get(repoId) ? repoId : null,
      repo: null,
      line: null,
      questions: [],
      ceoNotes: [],
      broughtForward: Boolean(earlier),
      brief: confirmedBrief,
    };
    // Content the office has a production line for goes down that line instead of a free-form plan.
    const ed = this.studio.edition();
    const line = LINES[lineId] ? lineId : !playbookId && !mission.repoId && !followUpOf && (!ed || ed === 'everything' || ed === 'marketing') ? lineFor(asked) : null;
    if (line) mission.line = newLine(line);
    mission.isFix = Boolean(earlier) && isFixRequest(asked);
    const loop = loopCheck(this.state.missions, earlier, asked);
    if (loop) {
      mission.loopCheck = loop;
      mission.status = 'awaiting_loop_check';
    } else if (source && holdForMac) mission.status = 'awaiting_mac_approval';
    this.state.missions.push(mission);
    this.activity.add('job', `Job started: ${clip(asked, 160)}`, { who: source || 'you', missionId: mission.id });
    this.changed();
    if (mission.status === 'awaiting_loop_check') this.notify('Check this fix before it runs', loop.text);
    if (!HELD_STATES.includes(mission.status)) this.runMission(mission);
    return mission;
  }

  /** Starts the same request again. A failed step already tried itself 3 times; this is a fresh job. */
  retryMission(id, { source, holdForMac } = {}) {
    const m = this.state.missions.find((x) => x.id === id);
    if (!m) throw Object.assign(new Error('No such job'), { status: 404 });
    if (m.status !== 'failed') throw Object.assign(new Error('Only a failed job can be tried again'), { status: 400 });
    return this.submitMission(m.prompt, {
      preset: m.config?.preset,
      model: m.config?.workerModel,
      source: source ?? m.source ?? null,
      holdForMac,
      skipMemory: true,
      attachments: m.attachmentIds,
      brief: m.brief ?? undefined,
    });
  }

  /** A finished job that repeats an answer the office already stored. No model call. */
  missionFromMemory(prompt, hit, { preset, model, source } = {}) {
    const hitDir = hit.workspace ? path.resolve(hit.workspace) : '';
    const root = path.resolve(this.workspaceDir);
    let workspace = hitDir && hitDir !== root && isInside(root, hitDir) && fs.existsSync(hitDir) ? hit.workspace : '';
    if (!workspace && keepsFiles(prompt)) {
      const created = new Date();
      const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mission';
      const stamp = created.toISOString().slice(0, 16).replace(/[:T]/g, '-');
      workspace = path.join(this.workspaceDir, `${stamp}-${slug}`);
      fs.mkdirSync(workspace, { recursive: true });
    }
    const mission = {
      id: newId('mission'),
      prompt,
      status: 'done',
      createdAt: Date.now(),
      finishedAt: Date.now(),
      workspace,
      plan: { summary: 'Answered from what the office already knows.', assignments: [] },
      blueprint: null,
      finalReport: spoken(hit),
      error: null,
      costUsd: 0,
      calls: 0,
      fromMemory: true,
      config: this.resolveConfig({ preset, model }),
      simulation: false,
      notes: {},
      source: source ?? null,
    };
    this.state.missions.push(mission);
    this.saveAnswerFile(mission);
    this.sendMessage(mission.id, 'maya', 'ceo', 'report', 'Answered from what the office already knows');
    this.changed();
    return mission;
  }

  /**
   * The phone only sees files on disk. A finished job whose answer lived only in the
   * mission panel otherwise opens as an empty folder. Writes ANSWER.md when the job
   * folder itself has no files yet.
   */
  saveAnswerFile(m) {
    const report = typeof m?.finalReport === 'string' ? m.finalReport.trim() : '';
    if (!report || m.status !== 'done' || !m.workspace || m.scratch) return;
    const root = path.resolve(this.workspaceDir);
    const dir = path.resolve(m.workspace);
    if (dir === root || !isInside(root, dir)) return;
    let names;
    try {
      if (!fs.statSync(dir).isDirectory()) return;
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    if (names.some((n) => n && !n.startsWith('.'))) return;
    const body = `# ${String(m.prompt ?? 'Answer').trim().slice(0, 160)}\n\n${report}\n`;
    fs.writeFileSync(path.join(dir, 'ANSWER.md'), body);
  }

  learnMission(m) {
    // Career runs are about your own job search: kept in career-ops, never in the office's memory.
    if (m.career || !worthRemembering(m)) return;
    this.memory.remember({
      agentId: 'maya',
      kind: 'briefing',
      question: m.prompt,
      text: briefText(m.finalReport),
      missionId: m.id,
      workspace: m.workspace,
      at: m.finishedAt || Date.now(),
    });
  }

  respondMacApproval(id, action) {
    const m = this.state.missions.find((x) => x.id === id);
    if (!m || m.status !== 'awaiting_mac_approval') throw new Error('This mission is not waiting for approval on the Mac');
    if (action === 'approve') {
      m.status = 'planning';
      m.createdAt = Date.now();
      this.changed();
      this.runMission(m);
    } else {
      m.status = 'cancelled';
      m.error = 'Rejected on the Mac';
      m.finishedAt = Date.now();
      this.changed();
    }
  }

  cancelMission(id) {
    const held = this.state.missions.find((m) => m.id === id && HELD_STATES.includes(m.status));
    if (held) {
      held.status = 'cancelled';
      held.error = 'Cancelled before it started';
      held.finishedAt = Date.now();
      this.changed();
      return true;
    }
    const ctrl = this.controllers.get(id);
    if (!ctrl) return false;
    ctrl.userCancelled = true;
    ctrl.abort();
    this.approvals.get(id)?.({ action: 'cancel' });
    this.capWaits.get(id)?.resolve('stop');
    this.assistant.cancelMission(id);
    return true;
  }

  /** The CEO's answer to a held fix: a stronger model, the same way anyway, or not at all. */
  respondLoopCheck(id, action) {
    const m = this.state.missions.find((x) => x.id === id);
    if (!m || m.status !== 'awaiting_loop_check') throw new Error('This job is not waiting for a fix check');
    if (action === 'stop') {
      m.status = 'cancelled';
      m.error = 'Stopped before it ran, to avoid another fix that changes nothing';
      m.finishedAt = Date.now();
      this.changed();
      return;
    }
    if (action === 'stronger') {
      m.config = this.resolveConfig({ preset: 'quality' });
      m.simulation = m.config.simulation;
    }
    m.loopCheck = { ...m.loopCheck, decision: action };
    m.status = 'planning';
    m.createdAt = Date.now();
    this.changed();
    this.runMission(m);
  }

  /** The CEO's answer to a quote above their limit. */
  respondQuote(id, action) {
    const m = this.state.missions.find((x) => x.id === id);
    if (!m || m.status !== 'awaiting_quote') throw new Error('This job is not waiting for a price OK');
    const resolve = this.approvals.get(id);
    if (!resolve) throw new Error('This job is not waiting for a price OK');
    this.approvals.delete(id);
    // Turning down the price is the CEO stopping the job, not the job failing.
    const ctrl = this.controllers.get(id);
    if (action !== 'approve' && ctrl) ctrl.userCancelled = true;
    resolve({ action });
  }

  /** The CEO's answer at the price cap: allow a little more, or stop and keep what is done. */
  respondCap(id, action) {
    const wait = this.capWaits.get(id);
    if (!wait) throw new Error('This job is not paused at its price cap');
    wait.resolve(action);
  }

  /**
   * Waits while a job is at its price cap. Calls already running finish; no new call starts until the
   * CEO says to keep going (the cap rises by half the quote) or to stop (the job ends, work kept).
   */
  async holdAtCap(missionId, signal) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m?.capUsd || m.config?.simulation || (m.costUsd || 0) < m.capUsd) return;
    let wait = this.capWaits.get(m.id);
    if (!wait) {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      wait = { promise, resolve };
      this.capWaits.set(m.id, wait);
      const resume = m.status;
      m.status = 'over_cap';
      this.sendMessage(m.id, 'maya', 'ceo', 'review', `We've reached this job's price cap of $${m.capUsd.toFixed(2)}. Keep going, or stop and keep what's done?`);
      this.notify('Job paused at its price cap', `${clip(m.prompt, 80)}: $${(m.costUsd || 0).toFixed(2)} spent`);
      this.changed();
      promise.then((action) => {
        this.capWaits.delete(m.id);
        if (action === 'raise') {
          const more = capRaise(m.quote);
          m.capUsd = Math.round(((m.costUsd || 0) + more) * 100) / 100;
          m.capRaisedUsd = Math.round(((m.capRaisedUsd || 0) + more) * 100) / 100;
          m.status = resume;
          this.sendMessage(m.id, 'ceo', 'maya', 'approval', `Keep going: the cap is now $${m.capUsd.toFixed(2)}.`);
        } else {
          const ctrl = this.controllers.get(m.id);
          if (ctrl) {
            ctrl.capStop = true;
            ctrl.abort();
          }
          this.approvals.get(m.id)?.({ action: 'cancel' });
        }
        this.changed();
      });
    }
    const action = await new Promise((resolve, reject) => {
      const onAbort = () => reject(new AbortError());
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      wait.promise.then((a) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(a);
      });
    });
    if (action !== 'raise') throw new AbortError();
  }

  respondBlueprint(id, action, feedback) {
    const resolve = this.approvals.get(id);
    if (!resolve) throw new Error('This mission is not waiting for a blueprint review');
    if (action === 'revise' && !feedback?.trim()) throw new Error('Say what should change');
    this.approvals.delete(id);
    resolve({ action, feedback: feedback?.trim() });
  }

  async runMission(m) {
    const ctrl = new AbortController();
    this.controllers.set(m.id, ctrl);
    const signal = ctrl.signal;
    const cfg = m.config;
    if (m.scratch) fs.mkdirSync(m.workspace, { recursive: true });
    const base = { missionId: m.id, cwd: m.workspace, signal, lean: cfg.lean, effort: cfg.effort };

    try {
      // Code jobs work in their own checkout on a new branch, never in your project folder.
      if (m.repoId && !m.repo) {
        const slug = path.basename(m.workspace).replace(/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-/, '');
        m.repo = await this.repos.startJob(m.repoId, m.workspace, slug);
        this.addLog('maya', { kind: 'system', text: `Checked out ${m.repo.name} on a new branch ${m.repo.branch}` });
        this.changed();
      }
      this.sendMessage(m.id, 'ceo', 'maya', 'request', m.prompt);
      if (m.career) {
        await this.runCareer(m, base);
        return;
      }
      if (m.line) {
        m.status = 'in_progress';
        this.changed();
        await runLine(this, m, { request: this.missionRequest(m), signal, parse: parseStructured });
        m.finalReport = this.lineReport(m);
        m.result = lineCard(m.line);
        m.status = 'done';
        this.sendMessage(m.id, 'maya', 'ceo', 'report', `${m.line.name} is written. It needs a picture: upload yours or generate one.`);
        return;
      }
      if (m.carriedFrom) this.digests.set(m.id, digestFolder(m.workspace));
      let raw;
      let assignments = [];
      const connectorIds = this.connectors.enabled().map((c) => c.id);
      const staffIds = P.STAFF.map((x) => x.id);
      // A playbook already says who does what, so it skips Maya's planning call.
      const pb = m.playbookId ? this.studio.playbook(m.playbookId) : null;
      if (pb) {
        const fixed = this.studio.planFor(pb, m);
        raw = fixed.raw;
        assignments = fixed.assignments;
        this.addLog('maya', { kind: 'system', text: `Running your playbook "${pb.name}" — no planning needed.` });
      }
      for (let round = 0; round < 3 && !pb; round++) {
      for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        const planRes = await this.runTask('maya', {
          ...base,
          lean: true,
          kind: 'plan',
          title: attempt === 1 ? 'Plan & staff the mission' : `Plan again (${attempt} of ${MAX_TRIES})`,
          system: P.managerPlanSystem({ maxPerTeam: cfg.maxPerTeam, connectors: this.connectors.describeForPlanner(), skills: this.skills.describeForPlanner(), teams: P.WORK_TEAMS, edition: this.studio.edition() && this.studio.edition() !== 'everything' ? EDITIONS[this.studio.edition()] : null }),
          prompt: P.managerPlanPrompt(this.missionRequest(m)),
          tools: [],
          schema: P.planSchema(connectorIds, P.WORK_TEAMS, this.skills.enabled().map((s) => s.id)),
          model: cfg.planningModel,
          effort: 'low',
          mock: mock.managerPlan(this.missionRequest(m), connectorIds),
        });
        try {
          raw = parseStructured(planRes);
        } catch (err) {
          if (attempt === MAX_TRIES) throw err;
          this.addLog('maya', { kind: 'system', text: `The plan could not be read. Trying again (${attempt + 1} of ${MAX_TRIES}).` });
          continue;
        }
        assignments = (raw.assignments ?? [])
        .filter((a) => P.WORK_TEAMS.includes(a.team) && a.objective)
        .slice(0, 6)
        .map((a, i) => ({
          id: String(a.id || `a${i + 1}`),
          team: a.team,
          objective: a.objective,
          dependsOn: a.dependsOn ?? [],
          squad: typeof a.squad === 'string' && a.squad.trim() ? a.squad.trim().slice(0, 40) : TEAMS[a.team].name,
          connectors: (a.connectors ?? []).filter((id) => connectorIds.includes(id)),
          skills: (a.skills ?? []).filter((id) => this.skills.get(id)?.enabled).slice(0, 4),
          members: (a.members ?? [])
            .filter((x) => staffIds.includes(x.assignee) && x.instructions)
            .filter((x, i, arr) => arr.findIndex((y) => y.assignee === x.assignee) === i)
            .slice(0, cfg.maxPerTeam),
          status: 'pending',
          report: null,
        }));
        if (assignments.length || raw.directAnswer?.trim() || raw.question?.trim()) break;
        if (attempt === MAX_TRIES) throw new Error('The manager produced an empty plan');
        this.addLog('maya', { kind: 'system', text: `The plan came back empty. Trying again (${attempt + 1} of ${MAX_TRIES}).` });
      }
      // Maya would rather ask than guess: pause for the CEO's answer, then plan again with it.
      if (!assignments.length && raw.question?.trim() && round < 2) {
        await this.askCeo(m, 'maya', raw.question, signal);
        m.status = 'planning';
        continue;
      }
      if (!assignments.length && raw.question?.trim() && !raw.directAnswer?.trim()) raw.directAnswer = raw.question;
      break;
      }
      // The CEO named an app a connector covers but Maya gave it to nobody: hand it to every squad.
      const named = this.connectors.mentionedIn(m.prompt);
      if (named.length && !assignments.some((a) => a.connectors.length)) {
        for (const a of assignments) a.connectors = [...named];
        this.addLog('maya', { kind: 'system', text: `Gave ${named.join(', ')} to the squads because the request mentions it.` });
      }
      for (const a of assignments) {
        if (!a.members.length) a.members = [{ assignee: TEAMS[a.team].lead, title: a.objective, instructions: a.objective }];
      }
      m.depth = ['quick', 'standard', 'deep'].includes(raw.depth) ? raw.depth : 'standard';
      m.projectType = raw.projectType ?? 'other';

      if (!assignments.length) {
        if (!raw.directAnswer?.trim()) throw new Error('The manager produced an empty plan');
        m.plan = { summary: raw.summary ?? '', assignments: [] };
        m.finalReport = await this.deliverFiles(m, raw.directAnswer.trim());
        m.status = 'done';
        this.sendMessage(m.id, 'maya', 'ceo', 'report', raw.directAnswer.trim());
        return;
      }
      m.plan = { summary: raw.summary ?? '', assignments };
      this.addLog('maya', { kind: 'text', text: `Plan: ${m.plan.summary}` });
      await this.priceJob(m, assignments, signal);
      m.status = 'in_progress';
      this.changed();

      const reports = {};
      await runDag(assignments, async (a) => {
        const lead = TEAMS[a.team].lead;
        this.sendMessage(m.id, 'maya', lead, 'assignment', `${a.squad ? `[${a.squad}] ` : ''}${a.objective}`);
        const upstream = [];
        for (const dep of a.dependsOn) {
          const src = assignments.find((x) => x.id === dep);
          if (!src || reports[dep] == null) continue;
          const from = TEAMS[src.team].lead;
          if (from !== lead) this.talkAbout(m.id, from, lead, reports[dep]);
          upstream.push({ team: src.team, objective: src.objective, text: reports[dep] });
        }
        a.status = 'running';
        this.changed();
        try {
          reports[a.id] = a.team === 'design' && BLUEPRINT_TYPES.includes(m.projectType) ? await this.runDesign(m, a, upstream, base) : await this.runTeam(m, a, upstream, base);
          a.status = 'done';
          a.report = reports[a.id];
        } catch (err) {
          a.status = 'failed';
          throw err;
        }
        if (lead !== 'maya') this.talkAbout(m.id, lead, 'maya', reports[a.id]);
      }, signal);

      m.status = 'finalizing';
      this.changed();
      const final = await this.runTask('maya', {
        ...base,
        lean: true,
        kind: 'final',
        title: 'Tell the CEO what happened',
        system: P.resultSystem(),
        prompt: P.finalPrompt({ mission: this.missionRequest(m), assignments, reports }),
        tools: [],
        schema: P.RESULT_SCHEMA,
        // The wrap-up decides what the CEO reads, so it gets the working model, not the cheap planner.
        model: cfg.workerModel,
        effort: 'medium',
        mock: mock.final(m.prompt, assignments, m.workspace),
      });
      m.result = readResult(final);
      const text = m.result ? P.resultMarkdown(m.result) : final.text;
      m.finalReport = await this.deliverFiles(m, text);
      m.status = 'done';
      const told = m.result?.headline || text.split('\n').map((line) => line.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim()).find(Boolean) || 'Here is what happened.';
      this.sendMessage(m.id, 'maya', 'ceo', 'report', told);
    } catch (err) {
      if (!signal.aborted) ctrl.abort();
      this.approvals.delete(m.id);
      m.status = ctrl.userCancelled || ctrl.capStop ? 'cancelled' : 'failed';
      m.error = ctrl.capStop ? `Stopped at the price cap of $${(m.capUsd || 0).toFixed(2)}. Everything finished so far is kept.` : ctrl.userCancelled ? 'Cancelled by CEO' : err.message;
      for (const a of m.plan?.assignments ?? []) if (a.status === 'running' || a.status === 'pending') a.status = m.status;
    } finally {
      m.finishedAt = Date.now();
      this.controllers.delete(m.id);
      this.capWaits.delete(m.id);
      this.noteChanges(m);
      this.activity.add('job', `Job ${m.status === 'done' ? 'finished' : m.status}: ${clip(m.prompt, 140)}${m.error && m.status !== 'done' ? ` (${clip(m.error, 120)})` : ''}`, { missionId: m.id });
      if (m.status === 'done' || m.status === 'failed') this.notify(m.status === 'done' ? 'Job finished' : 'Job failed', clip(m.prompt, 120));
      if (m.status === 'done' && !m.scratch && !m.line) m.files = this.madeFiles(m);
      if (m.status === 'done') this.offerGoLive(m);
      if (!m.scratch) this.storeReplay(m);
      this.learnMission(m);
      this.clearScratch(m);
      this.saveAnswerFile(m);
      this.changed();
    }
  }

  /**
   * Prices the planned job and fixes its cap. Above the CEO's limit, the squads wait for an OK first.
   * Practice runs are free, so they get no quote.
   */
  async priceJob(m, assignments, signal) {
    const cfg = m.config;
    if (cfg.simulation) return;
    const history = costHistory(this.state.tasks, (id) => agentById[id]?.team);
    m.quote = quoteJob({ assignments, cfg, history, spentUsd: m.costUsd || 0, blueprint: BLUEPRINT_TYPES.includes(m.projectType) });
    m.capUsd = m.quote.capUsd;
    const q = m.quote;
    this.sendMessage(m.id, 'maya', 'ceo', 'report', `Price: about $${q.estimateUsd.toFixed(2)} (most likely $${q.lowUsd.toFixed(2)}–$${q.highUsd.toFixed(2)}). It will not go past $${q.capUsd.toFixed(2)} without asking you.`);
    const limit = this.state.settings.quoteAskAboveUsd ?? DEFAULT_SETTINGS.quoteAskAboveUsd;
    if (!(limit > 0) || q.estimateUsd <= limit) return;
    m.status = 'awaiting_quote';
    this.notify('A job needs your OK on the price', `${clip(m.prompt, 80)}: about $${q.estimateUsd.toFixed(2)}`);
    this.changed();
    const reply = await new Promise((resolve) => this.approvals.set(m.id, resolve));
    if (reply.action !== 'approve' || signal.aborted) throw new AbortError();
    this.sendMessage(m.id, 'ceo', 'maya', 'approval', `Price OK: up to $${q.capUsd.toFixed(2)}.`);
  }

  /** After a follow-up: how many files it actually changed. A fix that changed nothing says so plainly. */
  noteChanges(m) {
    const before = this.digests.get(m.id);
    this.digests.delete(m.id);
    if (!before || m.status !== 'done') return;
    m.changedFiles = countChanges(before, digestFolder(m.workspace));
    if (m.isFix && m.changedFiles === 0) {
      this.sendMessage(m.id, 'maya', 'ceo', 'report', 'Heads up: this fix finished without changing any files. If the problem is still there, tell me exactly what you see, or try it on the Quality preset.');
    }
  }

  /**
   * A finished website or app job offers to go online. A follow-up keeps the earlier job's sites and repo,
   * so going live again updates the same address.
   */
  offerGoLive(m) {
    if (m.scratch || m.line || m.repoId || !m.workspace || !isInside(path.resolve(this.workspaceDir), path.resolve(m.workspace))) return;
    const project = inspectProject(m.workspace);
    if (!project.kind) return;
    const prev = m.carriedFrom ? this.state.missions.find((x) => x.id === m.carriedFrom)?.deploy : null;
    m.deploy = { project, sites: { ...prev?.sites }, code: prev?.code ?? null, name: prev?.name ?? null, busy: null, error: null };
  }

  /** The story of a job for Office Replay, from what the office saved. No model calls. */
  replayOf(missionId) {
    const m = this.state.missions.find((x) => x.id === missionId);
    const saved = loadReplay(this.dataDir, missionId);
    if (!m) {
      if (saved) return saved;
      throw Object.assign(new Error('No such job'), { status: 404 });
    }
    if (!['done', 'failed', 'cancelled'].includes(m.status)) throw new Error('The replay is ready once the job ends');
    const people = Object.fromEntries(this.state.agents.map((a) => [a.id, { name: a.name, role: a.role, team: a.team, shirt: a.look?.shirt }]));
    const fresh = buildReplay({ mission: m, tasks: this.state.tasks, messages: this.state.messages, people, teams: TEAMS, cta: this.state.settings.replayCtaUrl || undefined });
    // Old messages get trimmed from the office; the copy saved when the job ended keeps them.
    const talk = (r) => r.events.filter((e) => e.type === 'say').length;
    return saved && talk(saved) > talk(fresh) ? { ...saved, liveUrl: fresh.liveUrl ?? saved.liveUrl, cta: fresh.cta } : fresh;
  }

  /** The replay page and badge that ride along when a site goes live, unless the CEO turned them off. */
  replayExtras(m) {
    if (m.shareReplay === false) return {};
    try {
      return { extras: [{ rel: REPLAY_FILE, text: this.replayHtml(m.id) }], transformIndex: addBadge };
    } catch {
      return {};
    }
  }

  replayHtml(missionId) {
    return renderReplayHtml(this.replayOf(missionId));
  }

  storeReplay(m) {
    try {
      saveReplay(this.dataDir, this.replayOf(m.id));
    } catch {}
  }

  /** Whether going live adds the replay page and a "watch how it was built" badge to the site. On unless turned off. */
  setReplayShare(missionId, on) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m) throw Object.assign(new Error('No such job'), { status: 404 });
    m.shareReplay = on === true;
    this.activity.add('job', on ? 'The live site will carry its Office Replay' : 'The live site will not carry its Office Replay', { missionId: m.id, who: 'you' });
    this.changed();
    return { ok: true, shareReplay: m.shareReplay };
  }

  deployJob(missionId) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m) throw Object.assign(new Error('No such job'), { status: 404 });
    if (m.status === 'done' && !m.deploy) this.offerGoLive(m);
    if (!m.deploy?.project?.ok) throw new Error(m.deploy?.project?.reason ?? 'This job has no website to put online');
    if (m.deploy.busy) throw new Error('Already working on it');
    // Re-read the folder: you may have changed the files since the job finished.
    m.deploy.project = inspectProject(m.workspace);
    if (!m.deploy.project.ok) throw new Error(m.deploy.project.reason);
    m.deploy.name ??= siteName(this.projectTitle(m));
    return m;
  }

  /** The name a site or repo gets: the package name, else the first job's blueprint title or request (a follow-up's says "fixes"). */
  projectTitle(m) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(m.workspace, m.deploy?.project?.dir ?? '', 'package.json'), 'utf8'));
      if (pkg.name && !/^(vite|my|app|react|vue)(-|$)/.test(pkg.name)) return pkg.name;
    } catch {}
    let first = m;
    for (let i = 0; i < 20 && first.carriedFrom; i++) first = this.state.missions.find((x) => x.id === first.carriedFrom) ?? first;
    return String(first.blueprint?.title ?? first.prompt).replace(/\b(blueprint|landing page|website|page|build|create|make|me|a|an|the|for|of)\b/gi, ' ');
  }

  /** Runs one go-live action in the background; the mission panel follows `deploy.busy`. */
  runDeploy(m, label, work, done) {
    m.deploy.busy = { what: label, step: 'Starting' };
    m.deploy.error = null;
    this.changed();
    work((step) => {
      if (m.deploy.busy) m.deploy.busy.step = step;
      this.changed();
    })
      .then((res) => done(res))
      .catch((err) => {
        m.deploy.error = clip(err.message, 1500);
        this.activity.add('job', `${label} failed: ${clip(err.message, 140)}`, { missionId: m.id, who: 'you' });
      })
      .finally(() => {
        m.deploy.busy = null;
        this.changed();
      });
    return { ok: true };
  }

  /**
   * Nothing goes live until the site was tried on a real phone, and not if it changed since. Failed automatic
   * checks stop it too, unless you choose to go ahead. Agents reviewing their own work miss the dull things
   * (forms, slow connections, a real thumb), so a person has to look first.
   */
  liveGate(m, { force }) {
    const d = m.deploy;
    if (!d.phone) throw new Error('Try it on a real phone first: run the test, open the preview on your phone, then tick that you checked it.');
    if (d.phone.fingerprint !== fingerprint(m.workspace, d.project)) throw new Error('The site changed since you tested it. Test it again before it goes live.');
    const fails = d.report?.summary?.fail ?? 0;
    if (fails && !force) throw new Error(`${fails} check${fails === 1 ? '' : 's'} failed. Fix ${fails === 1 ? 'it' : 'them'}, or choose Deploy anyway.`);
  }

  /**
   * Builds the site if it needs building, puts it on your wifi for a phone, and runs the automatic checks:
   * forms, a slow connection, page weight, links and pictures, phone fit and tap sizes, and secret keys or
   * plain-http links in the published files.
   */
  testSite(missionId) {
    const m = this.deployJob(missionId);
    return this.runDeploy(m, 'Testing the site', async (onStep) => {
      const root = path.join(m.workspace, m.deploy.project.dir ?? '');
      const siteDir = m.deploy.project.kind === 'app' ? await buildProject(root, { onStep }) : root;
      const print = fingerprint(m.workspace, m.deploy.project);
      onStep('Getting the files ready');
      const staged = stageSite(siteDir, m.id);
      const preview = await this.previews.start(m.id, staged, { spa: m.deploy.project.spa });
      const report = await checkSite({ url: preview.localUrl, onStep });
      onStep('Looking for keys and insecure links');
      report.checks.push(...checkSecurity(siteDir, m.deploy.project.kind === 'app' ? 'all' : 'site'));
      for (const k of ['pass', 'warn', 'fail']) report.summary[k] = report.checks.filter((c) => c.status === k).length;
      return { preview, report, print };
    }, ({ preview, report, print }) => {
      m.deploy.preview = { url: preview.url, qr: preview.qr, expiresAt: preview.expiresAt, fingerprint: print };
      m.deploy.report = report;
      m.deploy.phone = null;
      this.activity.add('job', `Tested the site: ${report.summary.fail} failed, ${report.summary.warn} to look at, ${report.summary.pass} passed`, { missionId: m.id, who: 'you' });
    });
  }

  /** You tried it on a real phone (or took that back). Only counts for the version that was tested. */
  confirmPhone(missionId, checked) {
    const m = this.state.missions.find((x) => x.id === missionId);
    if (!m?.deploy) throw Object.assign(new Error('No such job'), { status: 404 });
    if (!checked) {
      m.deploy.phone = null;
    } else {
      if (!m.deploy.report) throw new Error('Run the test first, then try the preview on your phone.');
      if (m.deploy.preview?.fingerprint !== fingerprint(m.workspace, m.deploy.project)) throw new Error('The site changed since the test. Run the test again.');
      m.deploy.phone = { at: Date.now(), fingerprint: m.deploy.preview.fingerprint };
      this.activity.add('job', 'Confirmed the site works on a real phone', { missionId: m.id, who: 'you' });
    }
    this.changed();
    return { ok: true };
  }

  /** You clicked Deploy on Vercel or Netlify. Builds when needed, uploads, and keeps the live link. */
  goLive(missionId, host, { force = false } = {}) {
    const m = this.deployJob(missionId);
    this.liveGate(m, { force });
    const hostInfo = this.deploys.publicState().hosts.find((h) => h.id === host && h.kind === 'host');
    if (!hostInfo) throw new Error('Pick Vercel or Netlify');
    if (!hostInfo.connected) throw new Error(`Connect ${hostInfo.name} first`);
    return this.runDeploy(m, `Putting it on ${hostInfo.name}`, (onStep) => this.deploys.goLive(host, { folder: m.workspace, project: m.deploy.project, name: m.deploy.name, previous: m.deploy.sites[host], onStep, ...this.replayExtras(m) }), (res) => {
      m.deploy.sites[host] = { siteId: res.siteId, url: res.url, manageUrl: res.manageUrl, files: res.files, at: Date.now() };
      this.activity.add('job', `Put it online on ${hostInfo.name}: ${res.url}`, { missionId: m.id, who: 'you' });
      this.notify('Your site is live', res.url);
    });
  }

  /** You clicked Save to GitHub. Saves the source to a private repo, the same one again for a follow-up. */
  saveCode(missionId) {
    const m = this.deployJob(missionId);
    if (!this.deploys.token('github')) throw new Error('Connect GitHub first');
    const live = Object.values(m.deploy.sites).sort((a, b) => b.at - a.at)[0]?.url ?? null;
    return this.runDeploy(m, 'Saving the code to GitHub', (onStep) => this.deploys.saveCode({ folder: m.workspace, project: m.deploy.project, name: m.deploy.name, description: clip(m.blueprint?.summary ?? m.prompt, 280), liveUrl: live, previous: m.deploy.code, onStep }), (res) => {
      m.deploy.code = { repo: res.repo, url: res.url, files: res.files, at: Date.now() };
      this.activity.add('code', `Saved the code to GitHub: ${res.repo}`, { missionId: m.id, who: 'you' });
    });
  }

  /**
   * What the team made in the job folder, for the file cards: the files asked for first, then
   * pages, code and other results. Working files (drafts, blueprint data, copies of earlier files,
   * a project checkout) are left out.
   */
  madeFiles(m) {
    const root = path.resolve(m.workspace || '');
    if (!m.workspace || !isInside(path.resolve(this.workspaceDir), root)) return m.files ?? [];
    const skipDir = new Set(['.drafts', 'node_modules', 'from-earlier-job', 'code', '.git', 'dist', 'build']);
    const skipFile = /^(blueprint\.json|ANSWER\.md|DOCUMENT\.md|\..*|package-lock\.json)$/i;
    const found = [];
    const walk = (dir, depth) => {
      if (depth > 2 || found.length >= 40) return;
      let names = [];
      try {
        names = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of names) {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) {
          if (!skipDir.has(d.name) && !d.name.startsWith('.')) walk(full, depth + 1);
        } else if (d.isFile() && !skipFile.test(d.name)) {
          found.push(path.relative(root, full));
        }
      }
    };
    walk(root, 0);
    const rank = (f) => (/\.html?$/i.test(f) ? (/(^|\/)index\.html?$/i.test(f) ? 0 : 1) : /\.(docx|pptx|pdf|xlsx|csv)$/i.test(f) ? 0 : /\.(css|js|ts|tsx|jsx|json|py)$/i.test(f) ? 2 : /\.md$/i.test(f) ? 4 : 3);
    const asked = m.files ?? [];
    const rest = found.filter((f) => !asked.includes(f)).sort((a, b) => rank(a) - rank(b) || a.split('/').length - b.split('/').length || a.localeCompare(b));
    return [...asked, ...rest].slice(0, 20);
  }

  /** A job that didn't ask for a file leaves nothing behind: its working folder goes when it ends. */
  clearScratch(m) {
    if (!m?.scratch || !m.workspace) return;
    const dir = path.resolve(m.workspace);
    if (!isInside(SCRATCH, dir) || dir === SCRATCH) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* already gone */
    }
  }

  /**
   * The skills a squad works with: the ones Maya picked, or the best matches for its job.
   * Copies them into the job folder and returns the note for the agent and a tool list with Read.
   */
  squadSkills(m, a, tools) {
    if (!a.skills?.length && !a.skillsUsed) a.skills = this.skills.match(`${m.prompt} ${a.objective}`, a.team);
    const { note, used } = this.skills.install(a.skills ?? [], m.workspace);
    if (used.length) a.skillsUsed = used;
    return { note, tools: used.length && !tools.includes('Read') ? [...tools, 'Read'] : tools };
  }

  async runDesign(m, a, upstream, base) {
    const cfg = m.config;
    const st = a.members[0];
    const designer = this.agent(st.assignee);
    const skill = this.squadSkills(m, a, []);
    if (st.assignee !== TEAMS.design.lead) this.sendMessage(m.id, TEAMS.design.lead, st.assignee, 'assignment', st.title);
    let previous = null;
    let feedback = null;
    for (let round = 1; round <= 5; round++) {
      const res = await this.runTask(designer.id, {
        ...base,
        lean: true,
        kind: 'blueprint',
        title: round === 1 ? `Blueprint: ${st.title}` : `Revise blueprint (v${round})`,
        system: P.blueprintSystem(designer) + skill.note,
        prompt: P.blueprintPrompt({ mission: this.missionRequest(m), objective: `${a.objective}\n${st.instructions}`, upstream, previous, feedback }),
        tools: skill.tools,
        schema: P.BLUEPRINT_SCHEMA,
        model: cfg.teamModels.design,
        mock: mock.blueprint(m.prompt),
      });
      const bp = parseStructured(res);
      bp.pages = Array.isArray(bp.pages) ? bp.pages : [];
      bp.architecture = Array.isArray(bp.architecture) ? bp.architecture : [];
      bp.version = round;
      bp.author = designer.id;
      m.blueprint = bp;
      const md = P.blueprintMarkdown(bp);
      fs.writeFileSync(path.join(m.workspace, 'BLUEPRINT.md'), md);
      fs.writeFileSync(path.join(m.workspace, 'blueprint.json'), JSON.stringify(bp, null, 2));
      this.changed();

      if (!cfg.approveBlueprints) return md;
      m.status = 'awaiting_approval';
      this.sendMessage(m.id, designer.id, 'ceo', 'review', 'Blueprint is ready for your review');
      const reply = await new Promise((resolve) => this.approvals.set(m.id, resolve));
      if (reply.action === 'cancel' || base.signal.aborted) throw new AbortError();
      m.status = 'in_progress';
      if (reply.action === 'approve') {
        this.sendMessage(m.id, 'ceo', designer.id, 'approval', 'Blueprint approved — build it!');
        return md;
      }
      this.sendMessage(m.id, 'ceo', designer.id, 'request', reply.feedback);
      previous = bp;
      feedback = reply.feedback;
    }
    return P.blueprintMarkdown(m.blueprint);
  }

  extractNotes(m, from, text) {
    for (const match of text.matchAll(/^\s*@([A-Za-z]+):\s*(.+)$/gm)) {
      const to = P.STAFF.find((a) => a.name.toLowerCase() === match[1].toLowerCase());
      if (!to || to.id === from) continue;
      (m.notes[to.id] ??= []).push({ from, text: clip(match[2].trim(), 300) });
      this.sendMessage(m.id, from, to.id, 'chat', match[2].trim());
    }
  }

  async runWorker(m, a, st, upstream, base, canRequestResearch) {
    const cfg = m.config;
    const member = this.agent(st.assignee);
    const extra = m.blueprint && a.team !== 'design' && !upstream.some((u) => u.team === 'design')
      ? [{ team: 'design', objective: 'Approved blueprint', text: P.blueprintMarkdown(m.blueprint) }]
      : [];
    const skill = this.squadSkills(m, a, this.toolsFor(a.team, cfg, member.id));
    const res = await this.runTask(member.id, {
      ...base,
      kind: 'work',
      title: st.title,
      system: (a.team === 'assistant' ? P.assistantSystem(member) : P.workerSystem(member, { depth: m.depth, canRequestResearch }))
        + P.squadNote(a, this.connectors.enabled())
        + P.formatNote(wantedFormats(m.prompt))
        + (m.scratch ? P.SCRATCH_NOTE : '')
        + skill.note,
      prompt: P.workPrompt({ mission: this.missionRequest(m), objective: a.objective, subtask: st, upstream: [...upstream, ...extra], notes: m.notes[member.id] }),
      tools: skill.tools,
      connectors: [...new Set([...(a.connectors ?? []), ...(member.connectors ?? [])])],
      model: (member.preferredModel && modelFor(cfg.provider || 'claude', member.preferredModel)) || cfg.teamModels[a.team],
      mock: mock.work(member, st.title, this.missionRequest(m), { team: a.team, connectors: a.connectors ?? [] }),
    });
    return res.text;
  }

  async runTeam(m, a, upstream, base) {
    const cfg = m.config;
    const lead = TEAMS[a.team].lead;
    const results = await Promise.all(
      a.members.map(async (st) => {
        if (st.assignee !== lead) this.sendMessage(m.id, lead, st.assignee, 'assignment', st.title);
        const canAsk = a.team === 'execution' && !upstream.some((u) => u.team === 'research');
        let text = await this.runWorker(m, a, st, upstream, base, canAsk);
        const need = canAsk && text.match(/^NEED_RESEARCH:\s*(.+)$/m);
        if (need) {
          const question = need[1].trim();
          const researcher = this.agent('lena');
          this.sendMessage(m.id, st.assignee, researcher.id, 'request', question);
          const r = await this.runTask(researcher.id, {
            ...base,
            kind: 'work',
            title: `Quick research for ${agentById[st.assignee].name}`,
            system: P.workerSystem(researcher, { depth: 'quick' }),
            prompt: P.workPrompt({ mission: this.missionRequest(m), objective: question }),
            tools: this.toolsFor('research', cfg, researcher.id),
            model: cfg.teamModels.research,
            mock: mock.work(researcher, question),
          });
          this.talkAbout(m.id, researcher.id, st.assignee, r.text);
          text = await this.runWorker(m, a, st, [...upstream, { team: 'research', objective: question, text: r.text }], base, false);
        }
        const ask = text.match(/^\s*ASK_CEO:\s*(.+)$/m);
        if (ask) {
          const answer = await this.askCeo(m, st.assignee, ask[1], base.signal);
          (m.notes[st.assignee] ??= []).push({ from: 'ceo', text: clip(`You asked: ${ask[1].trim()} The CEO answered: ${answer}`, 600) });
          text = await this.runWorker(m, a, st, upstream, base, false);
        }
        text = text.replace(/^\s*ASK_CEO:.*$/gm, '').trim();
        this.extractNotes(m, st.assignee, text);
        if (st.assignee !== lead) this.talkAbout(m.id, st.assignee, lead, text);
        return { ...st, text };
      }),
    );
    if (results.length >= 2) this.talkAbout(m.id, results[0].assignee, results[1].assignee, results[0].text, results[1].text);
    if (results.length === 1) return results[0].text;
    return results.map((r) => `### ${agentById[r.assignee].name} — ${r.title}\n${r.text}`).join('\n\n');
  }

  // ---------- direct questions to one agent ----------

  missionsSummary(limit = 6) {
    const recent = this.state.missions.slice(-limit).reverse();
    if (!recent.length) return 'Staff notes (do not read these aloud): no requests yet.';
    const plainStatus = {
      awaiting_mac_approval: 'waiting for approval on this Mac',
      planning: 'still being planned',
      in_progress: 'still being worked on',
      awaiting_approval: 'waiting for the CEO to approve the design',
      finalizing: 'the result is being written up',
      done: 'finished',
      failed: 'did not finish',
      cancelled: 'was stopped',
    };
    return ['Staff notes for you only. Do not quote this wording back. Recent requests, newest first:', ...recent.map((m) => {
      const people = [...new Set(m.plan?.assignments.flatMap((a) => a.members?.map((x) => agentById[x.assignee]?.name).filter(Boolean) ?? []) )].slice(0, 4);
      const when = new Date(m.createdAt).toLocaleString();
      const problem = m.error ? ' It stopped before it finished.' : '';
      return `- ${when}: "${clip(m.prompt, 120)}" — ${plainStatus[m.status] ?? m.status}.${people.length ? ` People: ${people.join(', ')}.` : ''}${problem}`;
    })].join('\n');
  }

  /** Runs one lightweight Claude call as `agentId` and records the Q&A in that agent's conversation. */
  async askAgent(agentId, question, { from = 'Mac', attachments } = {}) {
    const agent = this.agent(agentId);
    if (!agent) throw new Error('Unknown agent');
    const docs = this.documents.load(attachments);
    const q = question.trim().slice(0, 2000) || (docs.length ? 'Please read the attached documents and explain them in plain language.' : '');
    if (!q) throw new Error('Ask a question');
    const list = (this.state.conversations[agentId] ??= []);
    const follow = isFollowUp(q);
    const history = list.filter((c) => c.status === 'done' && c.answer).slice(-6).map((c) => ({
      question: c.question,
      answer: String(c.answer).replace(/\n+_From the office memory[\s\S]*$/, '').slice(0, 500),
    }));
    const remembered = docs.length || follow ? null : this.memory.search(q, { agentId });
    const entry = {
      id: newId('c'),
      question: q,
      attachments: docs.map((d) => d.name),
      answer: remembered ? spoken(remembered) : null,
      status: remembered ? 'done' : 'pending',
      source: remembered ? 'memory' : null,
      error: null,
      from,
      t: Date.now(),
      answeredAt: remembered ? Date.now() : null,
      taskId: null,
    };
    list.push(entry);
    if (list.length > MAX_CONVERSATION) list.splice(0, list.length - MAX_CONVERSATION);
    this.changed();
    if (remembered) return entry;

    const isDev = agentId === 'dev';
    // Dev's file tools are rooted at the workspace; never hand them out if data/ (credentials) lives inside it.
    const rel = path.relative(this.workspaceDir, this.dataDir);
    const dataInsideWorkspace = rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
    const canInspectFiles = isDev && !dataInsideWorkspace;
    const needsStats = isDev || agentId === 'victor';
    const stats = needsStats ? await this.dataCenter.stats() : null;
    const job = agent.currentTaskId ? this.state.tasks.find((t) => t.id === agent.currentTaskId) : null;
    const now = job ? `Right now you are in the middle of: "${job.title}". Your latest step: ${agent.activity || 'thinking'}. Answer from that; you are not starting new work.` : '';
    const about = this.studio.data.aboutMe ? `About the CEO: ${clip(this.studio.data.aboutMe, 1200)}` : '';
    const context = [now, about, stats && DataCenter.summary(stats), this.recentWork(agentId), follow ? '' : this.missionsSummary(isDev ? 4 : 6)].filter(Boolean).join('\n\n');
    const s = this.state.settings;

    const run = async () => {
      try {
        const res = await this.runTask(agentId, {
          config: { simulation: s.simulation, restrictFiles: true },
          kind: 'chat',
          title: `Question: ${clip(q, 60)}`,
          system: P.chatSystem(agent, { canInspectFiles, context, hasDocuments: docs.length > 0, followUp: follow }),
          prompt: P.chatPrompt(q, history, this.documents.block(docs.map((d) => d.id)), follow),
          tools: canInspectFiles ? ['Read', 'Glob', 'Grep'] : [],
          cwd: this.workspaceDir,
          lean: true,
          model: 'haiku',
          effort: 'low',
          mock: mock.chat(agent, q, { stats, missions: this.state.missions, attachments: docs.map((d) => d.name) }),
        });
        entry.answer = res.text?.trim() || '(no answer)';
        entry.status = 'done';
        entry.source = 'model';
        if (!s.simulation && !docs.length && !follow) this.memory.remember({ agentId, kind: 'answer', question: q, text: entry.answer, at: Date.now() });
      } catch (err) {
        entry.status = 'failed';
        entry.error = err.message;
      } finally {
        entry.answeredAt = Date.now();
        entry.taskId = this.state.tasks.findLast((t) => t.kind === 'chat' && t.agentId === agentId)?.id ?? null;
        this.changed();
      }
    };
    run();
    return entry;
  }
}
