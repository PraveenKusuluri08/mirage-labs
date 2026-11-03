import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, TEAMS, agentById } from './roster.js';
import { WORK_TEAMS, refreshStaff } from './prompts.js';

/**
 * The Studio is how one person shapes the office for their own life: who they are (About me),
 * what each agent does and how they look, what each team is for, and playbooks — saved squad
 * workflows like "Daily LinkedIn post" that run on a click or on a schedule without a planning call.
 * Everything lives in data/studio.json and is applied on top of the built-in roster.
 */

const newId = (p) => `${p}_${crypto.randomBytes(4).toString('hex')}`;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : undefined);
const HEX = /^#[0-9a-f]{6}$/i;
const HAIR = ['bun', 'short', 'long', 'curly', 'afro', 'ponytail', 'spiky', 'hijab'];
const ACCESSORY = ['', 'blazer', 'glasses', 'beard', 'headphones', 'cap'];
const SKINS = ['#f5d0b0', '#e8b98a', '#e0ac69', '#c68642', '#a16e4b', '#8d5524', '#5c3a21'];
const SHIRTS = ['#0ea5e9', '#14b8a6', '#a855f7', '#f97316', '#22c55e', '#e11d48', '#eab308', '#6366f1'];

/** What the office is for. Each edition picks the teams Maya may staff, the templates and the suggested connectors. */
export const EDITIONS = {
  everything: { label: 'Everything', icon: '✦', teams: null, about: 'All teams are available for any kind of job.' },
  marketing: { label: 'Marketing', icon: '📣', teams: ['research', 'design', 'docs', 'assistant'], about: 'Content, social posts, campaigns, brand and audience research. Nothing is posted without the CEO approving it.' },
  assistant: { label: 'Assistant', icon: '🤝', teams: ['assistant', 'research', 'docs'], about: 'Personal help: web research, email, ordering and everyday tasks on the web. Sending and buying always wait for the CEO.' },
  developer: { label: 'Developer', icon: '🛠️', teams: ['research', 'design', 'execution', 'quality', 'docs'], about: 'Software: planning, writing and reviewing code, tests and docs. Changes are shown to the CEO before anything is committed or pushed.' },
};

/** Starter playbooks. {about} is replaced with the person's About me when the job runs. */
export const TEMPLATES = [
  {
    key: 'linkedin', name: 'Daily LinkedIn post', icon: '📣', projectType: 'document', editions: ['marketing'],
    description: 'Finds a timely topic in your field and writes a ready-to-post LinkedIn update in your voice.',
    prompt: 'Write today\'s LinkedIn post for me.',
    schedule: { enabled: false, time: '08:30', days: [1, 2, 3, 4, 5] },
    squads: [
      { squad: 'Topic Scouts', team: 'research', members: ['lena'], connectors: [], dependsOn: [],
        instructions: 'Find 3 timely, specific topics from the last 48 hours that fit the person described in "About the CEO". For each: one-line angle, why it matters now, and a source link. Recommend the strongest one.' },
      { squad: 'Post Writer', team: 'docs', members: ['priya'], connectors: [], dependsOn: [0],
        instructions: 'Write one LinkedIn post on the recommended topic, in the CEO\'s voice: a scroll-stopping first line, 3 short paragraphs, one concrete insight or number, a question to invite comments, and 3 relevant hashtags. Under 220 words. Save it as DOCUMENT.md with the post first, then two alternative opening lines. Do not publish anything.' },
    ],
  },
  {
    key: 'jobs', name: 'Job search', icon: '💼', projectType: 'research', editions: ['assistant'],
    description: 'Searches for fresh roles that match your profile, ranks them by fit, and drafts a tailored pitch for the best ones.',
    prompt: 'Find new jobs that fit me.',
    schedule: { enabled: false, time: '09:00', days: [1, 3, 5] },
    squads: [
      { squad: 'Job Scouts', team: 'research', members: ['ravi', 'lena'], connectors: [], dependsOn: [],
        instructions: 'Search job boards and company career pages (LinkedIn Jobs, Greenhouse, Lever, Ashby, Wellfound) for roles posted in the last 7 days that match the CEO\'s profile in "About the CEO". Collect title, company, location/remote, link and posting date. Save the list as jobs.csv.' },
      { squad: 'Fit Analysts', team: 'research', members: ['zara'], connectors: [], dependsOn: [0],
        instructions: 'Read jobs.csv. Score each role 1-10 for fit against the CEO\'s profile and say why in one line. Keep the top 10, best first.' },
      { squad: 'Application Kit', team: 'docs', members: ['priya'], connectors: [], dependsOn: [1],
        instructions: 'For the top 5 roles, write a 3-sentence tailored pitch and the 3 resume points to lead with. Save everything as DOCUMENT.md with a table of the top 10 at the top.' },
    ],
  },
  {
    key: 'build', name: 'Build a product', icon: '🛠️', projectType: 'app', editions: ['developer'],
    description: 'Designs the product first (you approve the blueprint), then builds it and checks that it works.',
    prompt: 'Build this product for me: ',
    schedule: { enabled: false, time: '10:00', days: [] },
    squads: [
      { squad: 'Architects', team: 'design', members: ['noah'], connectors: [], dependsOn: [],
        instructions: 'Design the product: pages or screens, components, data and the simplest tech that works. Keep scope to a first version that can ship today.' },
      { squad: 'Builders', team: 'execution', members: ['kenji', 'aisha'], connectors: [], dependsOn: [0],
        instructions: 'Build the approved blueprint in the mission folder. Split work cleanly between you and keep it runnable.' },
      { squad: 'QA', team: 'quality', members: ['diego'], connectors: [], dependsOn: [1],
        instructions: 'Run it and review it. List anything broken and what to fix, in plain words.' },
    ],
  },
  {
    key: 'instagram', name: 'Instagram content week', icon: '📸', projectType: 'other', editions: ['marketing'],
    description: 'Trend research and your references feed a week of post concepts, a calendar and captions.',
    prompt: 'Plan my Instagram content for this week.',
    schedule: { enabled: false, time: '09:00', days: [1] },
    squads: [
      { squad: 'Trend Scouts', team: 'research', members: ['lena', 'omar'], connectors: [], dependsOn: [],
        instructions: 'Find the formats, hooks and topics performing best this week for the CEO\'s niche.' },
      { squad: 'Content Planners', team: 'design', members: ['mei'], connectors: [], dependsOn: [0],
        instructions: 'Turn the findings into 5 post concepts (reels and carousels) with a visual direction and a posting calendar.' },
      { squad: 'Caption Writers', team: 'docs', members: ['priya'], connectors: [], dependsOn: [1],
        instructions: 'Write the captions, hooks and hashtags for each concept. Save as DOCUMENT.md.' },
    ],
  },
];

export class Studio {
  constructor({ dataDir, onChange }) {
    this.file = path.join(dataDir, 'studio.json');
    this.dataDir = dataDir;
    this.onChange = onChange;
    this.office = null;
    this.data = { aboutMe: '', agents: {}, hired: [], teams: {}, playbooks: [] };
    this.base = Object.fromEntries(AGENTS.map((a) => [a.id, structuredClone({ name: a.name, role: a.role, bio: a.bio, look: a.look })]));
    this.baseTeams = Object.fromEntries(Object.values(TEAMS).map((t) => [t.id, { name: t.name, color: t.color }]));
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...this.data, ...saved };
    } catch {}
    this.applyRoster();
  }

  attach(office) {
    this.office = office;
    for (const a of AGENTS) this.syncAgent(a.id);
    this.timer = setInterval(() => this.tick(), 30_000);
    this.timer.unref?.();
  }

  persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    this.onChange?.();
  }

  /* -------------------------------------------------- roster */

  /** Writes hires and edits into the shared roster objects every module reads. */
  applyRoster() {
    for (const h of this.data.hired) {
      if (agentById[h.id] || !TEAMS[h.team]) continue;
      const a = { id: h.id, name: h.name, role: h.role, team: h.team, bio: h.bio, look: h.look, hired: true };
      AGENTS.push(a);
      agentById[a.id] = a;
      if (!TEAMS[h.team].members.includes(a.id)) TEAMS[h.team].members.push(a.id);
    }
    for (const [id, o] of Object.entries(this.data.agents)) {
      const a = agentById[id];
      if (!a) continue;
      Object.assign(a, pickAgent(o));
    }
    for (const [id, o] of Object.entries(this.data.teams)) {
      const t = TEAMS[id];
      if (!t) continue;
      if (o.name) t.name = o.name;
      if (o.color) t.color = o.color;
      t.about = o.about || '';
    }
    refreshStaff();
  }

  /** Copies the roster entry into the live office state (adding hires the office has not seen yet). */
  syncAgent(id) {
    const office = this.office;
    const a = agentById[id];
    if (!office || !a) return;
    let live = office.state.agents.find((x) => x.id === id);
    if (!live) {
      live = { ...a, status: 'idle', activity: '', activityTool: null, currentTaskId: null, pending: 0, tasksDone: [], toolCallCount: 0, costUsd: 0, lastError: null, model: null };
      office.state.agents.push(live);
      office.logs[id] ??= [];
    }
    Object.assign(live, { name: a.name, role: a.role, bio: a.bio, look: a.look, team: a.team, instructions: a.instructions ?? '', preferredModel: a.preferredModel ?? '', connectors: a.connectors ?? [], hired: Boolean(a.hired) });
  }

  updateAbout(text) {
    this.data.aboutMe = str(text, 4000) ?? '';
    this.persist();
    return { ok: true };
  }

  updateAgent(id, patch = {}) {
    const a = agentById[id];
    if (!a) throw Object.assign(new Error('No such person'), { status: 404 });
    const o = (this.data.agents[id] ??= {});
    Object.assign(o, pickAgent(patch, true));
    if (patch.look) o.look = cleanLook({ ...a.look, ...patch.look });
    if (a.hired) {
      const h = this.data.hired.find((x) => x.id === id);
      if (h) Object.assign(h, { name: o.name ?? h.name, role: o.role ?? h.role, bio: o.bio ?? h.bio, look: o.look ?? h.look });
    }
    Object.assign(a, pickAgent(o));
    this.syncAgent(id);
    this.persist();
    return { ok: true };
  }

  resetAgent(id) {
    const a = agentById[id];
    if (!a) throw Object.assign(new Error('No such person'), { status: 404 });
    delete this.data.agents[id];
    const b = this.base[id];
    if (b) Object.assign(a, structuredClone(b));
    a.instructions = '';
    a.preferredModel = '';
    a.connectors = [];
    this.syncAgent(id);
    this.persist();
    return { ok: true };
  }

  hire({ team, name, role, bio, instructions, look } = {}) {
    if (!WORK_TEAMS.includes(team)) throw Object.assign(new Error('Pick a team for them'), { status: 400 });
    const n = str(name, 30);
    if (!n) throw Object.assign(new Error('Give them a name'), { status: 400 });
    let id = n.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 16) || 'agent';
    for (let k = 2; agentById[id]; k++) id = `${id.replace(/\d+$/, '')}${k}`;
    const h = {
      id, team, name: n, role: str(role, 60) || 'Specialist', bio: str(bio, 600) || `Works in ${TEAMS[team].name}.`,
      look: cleanLook(look ?? { skin: SKINS[id.length % SKINS.length], hair: '#2b1a10', hairStyle: HAIR[id.charCodeAt(0) % 7], shirt: SHIRTS[id.charCodeAt(0) % SHIRTS.length], pants: '#1f2937' }),
    };
    this.data.hired.push(h);
    if (instructions) this.data.agents[id] = { instructions: str(instructions, 3000) };
    this.applyRoster();
    this.syncAgent(id);
    this.persist();
    return { id };
  }

  fire(id) {
    const a = agentById[id];
    if (!a?.hired) throw Object.assign(new Error('Only people you hired can be removed'), { status: 400 });
    if (this.office?.state.agents.find((x) => x.id === id)?.status !== 'idle') throw Object.assign(new Error(`${a.name} is busy right now`), { status: 409 });
    this.data.hired = this.data.hired.filter((h) => h.id !== id);
    delete this.data.agents[id];
    const i = AGENTS.findIndex((x) => x.id === id);
    if (i >= 0) AGENTS.splice(i, 1);
    delete agentById[id];
    const t = TEAMS[a.team];
    t.members = t.members.filter((m) => m !== id);
    if (this.office) this.office.state.agents = this.office.state.agents.filter((x) => x.id !== id);
    refreshStaff();
    for (const pb of this.data.playbooks) for (const s of pb.squads) s.members = s.members.filter((m) => m !== id);
    this.persist();
    return { ok: true };
  }

  updateTeam(id, patch = {}) {
    const t = TEAMS[id];
    if (!t) throw Object.assign(new Error('No such team'), { status: 404 });
    const o = (this.data.teams[id] ??= {});
    if (str(patch.name, 40)) o.name = str(patch.name, 40);
    if (HEX.test(patch.color ?? '')) o.color = patch.color;
    if (typeof patch.about === 'string') o.about = str(patch.about, 600);
    if (patch.reset) {
      delete this.data.teams[id];
      Object.assign(t, this.baseTeams[id], { about: '' });
    }
    this.applyRoster();
    this.persist();
    return { ok: true };
  }

  /* -------------------------------------------------- playbooks */

  playbook(id) {
    return this.data.playbooks.find((p) => p.id === id) ?? null;
  }

  savePlaybook(input = {}) {
    const existing = input.id ? this.playbook(input.id) : null;
    const name = str(input.name, 60);
    if (!name) throw Object.assign(new Error('Give the playbook a name'), { status: 400 });
    const squads = (Array.isArray(input.squads) ? input.squads : []).slice(0, 6).map((s, i, all) => ({
      squad: str(s.squad, 40) || `Squad ${i + 1}`,
      team: WORK_TEAMS.includes(s.team) ? s.team : 'research',
      members: (Array.isArray(s.members) ? s.members : []).filter((m) => agentById[m] && WORK_TEAMS.includes(agentById[m].team)).slice(0, 3),
      connectors: (Array.isArray(s.connectors) ? s.connectors : []).filter((c) => typeof c === 'string').slice(0, 6),
      dependsOn: (Array.isArray(s.dependsOn) ? s.dependsOn : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d < i && d < all.length),
      instructions: str(s.instructions, 3000) || '',
    }));
    if (!squads.length) throw Object.assign(new Error('Add at least one squad'), { status: 400 });
    for (const s of squads) if (!s.members.length) s.members = [TEAMS[s.team].lead];
    const sched = input.schedule ?? {};
    const pb = {
      id: existing?.id ?? newId('pb'),
      name,
      icon: str(input.icon, 4) || '⚡',
      description: str(input.description, 300) || '',
      prompt: str(input.prompt, 2000) || name,
      projectType: ['website', 'app', 'ai_agent', 'research', 'document', 'personal', 'other'].includes(input.projectType) ? input.projectType : 'other',
      squads,
      schedule: {
        enabled: Boolean(sched.enabled),
        time: /^\d{2}:\d{2}$/.test(sched.time ?? '') ? sched.time : '09:00',
        days: (Array.isArray(sched.days) ? sched.days : []).map(Number).filter((d) => d >= 0 && d <= 6),
      },
      lastRunDate: existing?.lastRunDate ?? null,
      lastMissionId: existing?.lastMissionId ?? null,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    if (existing) Object.assign(existing, pb);
    else this.data.playbooks.push(pb);
    this.persist();
    return pb;
  }

  addTemplate(key) {
    const t = TEMPLATES.find((x) => x.key === key);
    if (!t) throw Object.assign(new Error('Unknown template'), { status: 404 });
    return this.savePlaybook(structuredClone(t));
  }

  deletePlaybook(id) {
    this.data.playbooks = this.data.playbooks.filter((p) => p.id !== id);
    this.persist();
    return { ok: true };
  }

  run(id, extra = '', opts = {}) {
    const pb = this.playbook(id);
    if (!pb) throw Object.assign(new Error('No such playbook'), { status: 404 });
    const prompt = [pb.prompt, String(extra || '').trim()].filter(Boolean).join(' ').slice(0, 4000);
    const m = this.office.submitMission(prompt, { ...opts, playbookId: pb.id, skipMemory: true });
    pb.lastMissionId = m.id;
    this.persist();
    return m;
  }

  /** The assignments a playbook stands for, in the shape runMission uses. */
  planFor(pb, m) {
    const ids = pb.squads.map((_, i) => `s${i + 1}`);
    return {
      raw: { summary: `Playbook "${pb.name}": ${pb.squads.map((s) => s.squad).join(' → ')}.`, directAnswer: '', depth: 'standard', projectType: pb.projectType },
      assignments: pb.squads.map((s, i) => ({
        id: ids[i],
        team: s.team,
        squad: s.squad,
        connectors: s.connectors.filter((c) => this.office?.connectors.get(c)?.enabled),
        objective: `${s.instructions}\n\nThe request: ${m.prompt}`.trim(),
        dependsOn: s.dependsOn.map((d) => ids[d]).filter(Boolean),
        members: s.members.filter((x) => agentById[x]).map((x) => ({ assignee: x, title: s.squad, instructions: s.instructions || s.squad })),
        status: 'pending',
        report: null,
      })),
    };
  }

  /** Runs scheduled playbooks once per day at their time, on their days. */
  tick() {
    if (!this.office) return;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    for (const pb of this.data.playbooks) {
      const s = pb.schedule;
      if (!s?.enabled || !s.days.includes(now.getDay()) || hm < s.time || pb.lastRunDate === today) continue;
      pb.lastRunDate = today;
      try {
        this.run(pb.id, '', { source: 'Schedule' });
      } catch (err) {
        console.error(`Scheduled playbook ${pb.name} failed to start: ${err.message}`);
      }
    }
  }

  /** The chosen edition, or null until the CEO picks one on first run. */
  edition() {
    return EDITIONS[this.data.edition] ? this.data.edition : null;
  }

  setEdition(edition) {
    if (!EDITIONS[edition]) throw Object.assign(new Error('Unknown edition'), { status: 400 });
    this.data.edition = edition;
    this.persist();
    return { ok: true, edition };
  }

  /** Teams Maya may staff in this edition. */
  allowedTeams() {
    return EDITIONS[this.edition() ?? 'everything'].teams ?? WORK_TEAMS;
  }

  publicState() {
    const ed = this.edition();
    return {
      edition: ed,
      editions: Object.entries(EDITIONS).map(([id, e]) => ({ id, label: e.label, icon: e.icon, about: e.about, teams: e.teams ?? WORK_TEAMS })),
      aboutMe: this.data.aboutMe,
      playbooks: this.data.playbooks,
      templates: TEMPLATES.filter((t) => !ed || ed === 'everything' || t.editions.includes(ed)).map((t) => ({ key: t.key, name: t.name, icon: t.icon, description: t.description })),
      edited: Object.keys(this.data.agents),
    };
  }
}

function pickAgent(o, fromUser = false) {
  const out = {};
  if (str(o.name, 30)) out.name = str(o.name, 30);
  if (str(o.role, 60)) out.role = str(o.role, 60);
  if (str(o.bio, 600)) out.bio = str(o.bio, 600);
  if (typeof o.instructions === 'string') out.instructions = str(o.instructions, 3000);
  if (typeof o.preferredModel === 'string') out.preferredModel = str(o.preferredModel, 80);
  if (Array.isArray(o.connectors)) out.connectors = o.connectors.filter((c) => typeof c === 'string').slice(0, 8);
  if (!fromUser && o.look) out.look = o.look;
  return out;
}

function cleanLook(l = {}) {
  const color = (v, d) => (HEX.test(v ?? '') ? v : d);
  return {
    skin: color(l.skin, '#e0ac69'),
    hair: color(l.hair, '#2b1a10'),
    hairStyle: HAIR.includes(l.hairStyle) ? l.hairStyle : 'short',
    shirt: color(l.shirt, '#0ea5e9'),
    pants: color(l.pants, '#1f2937'),
    ...(ACCESSORY.includes(l.accessory) && l.accessory ? { accessory: l.accessory } : {}),
    ...(l.hairStyle === 'hijab' ? { hijab: color(l.hijab, '#be123c') } : {}),
  };
}
