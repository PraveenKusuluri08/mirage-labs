import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Accounts } from './accounts.js';
import { Office } from './orchestrator.js';
import { CLAUDE_BIN } from './claudeRunner.js';
import { COOKIE, Remote, isLocalHostHeader, isLoopbackAddr, lanAddresses, parseCookies } from './remote.js';
import { Files, isInside } from './files.js';
import { agentById } from './roster.js';
import { ClaudeSessions } from './sessions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.OFFICE_DATA || path.join(ROOT, 'data');
const LEGACY_WORKSPACE = path.join(ROOT, 'workspace');
const WORKSPACE_DIR = process.env.OFFICE_WORKSPACE || path.join(os.homedir(), 'Mirage Labs');
const PORT = Number(process.env.PORT || 4317);
const HOST = '127.0.0.1';
const REMOTE_HOST = '0.0.0.0';

/** Moves mission folders out of the repo into the separate Mirage Labs folder. */
function relocateWorkspace(from, to) {
  if (path.resolve(from) === path.resolve(to) || !fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const src = path.join(from, name);
    const dest = path.join(to, name);
    if (fs.existsSync(dest)) {
      fs.rmSync(src, { recursive: true, force: true });
      continue;
    }
    try {
      fs.renameSync(src, dest);
    } catch {
      fs.cpSync(src, dest, { recursive: true });
      fs.rmSync(src, { recursive: true, force: true });
    }
  }
  if (fs.readdirSync(from).length === 0) fs.rmdirSync(from);
}

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
if (!process.env.OFFICE_WORKSPACE) relocateWorkspace(LEGACY_WORKSPACE, WORKSPACE_DIR);

const accounts = new Accounts(DATA_DIR);
const office = new Office({ dataDir: DATA_DIR, workspaceDir: WORKSPACE_DIR, legacyWorkspace: LEGACY_WORKSPACE, accounts, port: PORT });
const remote = new Remote(DATA_DIR);
const files = new Files({ dataDir: DATA_DIR, workspaceDir: WORKSPACE_DIR });
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
// Your own Claude Code sessions. The office's jobs (its workspace and scratch folders) are left out.
const sessions = new ClaudeSessions({ claudeBin: CLAUDE_BIN, hide: [WORKSPACE_DIR, os.tmpdir(), realOr(WORKSPACE_DIR), realOr(os.tmpdir()), LEGACY_WORKSPACE] });
accounts.refreshAll();

let claudeVersion = null;
execFile(CLAUDE_BIN, ['--version'], (err, out) => {
  claudeVersion = err ? null : out.trim();
});

// ---------- who is calling ----------

/**
 * The Mac itself (a loopback connection whose Host header is localhost) is trusted without login.
 * Anyone else must present a paired device token, and only while remote access is on.
 * Checking Host on loopback stops DNS-rebinding pages from posing as the Mac.
 */
function identify(req) {
  const addr = req.socket.remoteAddress;
  if (isLoopbackAddr(addr) && isLocalHostHeader(req.headers.host)) return { role: 'mac' };
  if (!remote.settings.enabled) return null;
  const device = remote.deviceForToken(parseCookies(req.headers.cookie)[COOKIE]);
  if (!device) return null;
  remote.touch(device, addr);
  return { role: 'device', device };
}

/** Requests from a web page must come from this app: a local page on the Mac, or a page whose origin is the host it talks to. */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(u.protocol)) return false;
  if (isLoopbackAddr(req.socket.remoteAddress) && isLocalHostHeader(u.host) && isLocalHostHeader(req.headers.host)) return true;
  return u.host === req.headers.host;
}

const can = (viewer, perm) => viewer?.role === 'mac' || (viewer?.role === 'device' && Boolean(viewer.device.permissions[perm]));

function viewerInfo(viewer) {
  if (viewer.role === 'mac') return { role: 'mac', name: 'This Mac', permissions: { view: true, missions: true, ask: true, settings: true } };
  const p = viewer.device.permissions;
  return { role: 'device', deviceId: viewer.device.id, name: viewer.device.name, permissions: { view: true, missions: p.missions, ask: p.ask, settings: false } };
}

function remoteState(viewer) {
  const shares = files.publicShares({ withPaths: viewer.role === 'mac' }).map((s) => ({ ...s, access: files.access(viewer, files.share(s.id)) }));
  if (viewer.role !== 'mac') return { enabled: true, requireMacApproval: remote.settings.requireMacApproval, shares };
  return {
    ...remote.settings,
    listening: remote.listening,
    listenError: remote.listenError,
    port: PORT,
    addresses: lanAddresses().map((a) => ({ ...a, url: `http://${a.address}:${PORT}` })),
    pairing: remote.pairing && remote.pairing.expiresAt > Date.now() ? { code: remote.pairing.code, expiresAt: remote.pairing.expiresAt, url: remote.pairing.url, bad: remote.pairing.bad } : null,
    devices: remote.publicDevices(),
    shares,
    fileLog: files.log.slice(-60).reverse(),
  };
}

function stateFor(viewer, base = office.publicState()) {
  const s = { ...base, viewer: viewerInfo(viewer), remote: remoteState(viewer) };
  if (viewer.role !== 'mac') {
    // Phones see which accounts exist and whether they work, never config dirs or login output.
    s.accounts = base.accounts.map((a) => ({ id: a.id, label: a.label, provider: a.provider, configDir: null, status: a.status ? { loggedIn: a.status.loggedIn } : null, limit: a.limit, login: null, loginCommand: '' }));
    s.workspaceDir = '';
    s.connectors = { catalog: [], connected: base.connectors.connected.map((c) => ({ ...c, values: {} })) };
  }
  return s;
}

// ---------- HTTP ----------

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const internal = req.path === '/api/internal/assistant' && isLoopbackAddr(req.socket.remoteAddress);
  if (internal) {
    req.viewer = { role: 'mac' };
    req.internalAssistant = true;
    return next();
  }
  if (!originAllowed(req)) return res.status(403).json({ error: 'Forbidden origin' });
  req.viewer = identify(req);
  const isApi = req.path.startsWith('/api/');
  // A custom header can't be sent cross-site without a CORS preflight we never approve: CSRF defence.
  if (isApi && !['GET', 'HEAD'].includes(req.method) && req.headers['x-office-request'] !== '1') {
    return res.status(403).json({ error: 'Missing X-Office-Request header' });
  }
  if (req.viewer) return next();
  const isLoop = isLoopbackAddr(req.socket.remoteAddress);
  if (!remote.settings.enabled && !isLoop) return res.status(403).send('Remote access is off');
  const publicPath = req.path === '/pair' || req.path.startsWith('/assets/') || req.path === '/favicon.ico'
    || (req.path === '/api/pair' && req.method === 'POST') || req.path === '/api/session';
  if (publicPath) return next();
  if (isApi) return res.status(401).json({ error: 'This device is not paired with the Mac' });
  return res.redirect(302, '/pair');
});
app.use(express.json({ limit: '1mb' }));

/** Writes a plain-English line to the activity log for every successful change made from the app. */
function auditLabel(req) {
  const p = req.path;
  const b = req.body ?? {};
  const del = req.method === 'DELETE';
  if (p === '/api/connectors') return ['connector', `Connected an app: ${b.catalogId}`];
  if (/^\/api\/connectors\/[^/]+\/test$/.test(p)) return null;
  if (/^\/api\/connectors\/[^/]+$/.test(p)) {
    const id = p.split('/').pop();
    if (del) return ['connector', `Removed the ${id} connector`];
    const what = [b.enabled === true && 'turned it on', b.enabled === false && 'turned it off', b.readOnly === true && 'set it to read only', b.readOnly === false && 'allowed writing', b.values && 'changed its settings'].filter(Boolean).join(', ');
    return ['connector', `Changed the ${id} connector${what ? `: ${what}` : ''}`];
  }
  if (p === '/api/images/settings') return ['settings', `Picture service set to ${b.service}${typeof b.key === 'string' ? (b.key.trim() ? ' (key saved)' : ' (key removed)') : ''}`];
  if (p === '/api/harness/key') return ['settings', String(req.body?.key ?? '').trim() ? 'Saved a Claude API key for the Mirage harness' : 'Removed the Claude API key'];
  if (p === '/api/skills/import') return ['studio', `Imported skills from Claude${b.ids?.length ? `: ${b.ids.join(', ')}` : ''}`];
  if (p === '/api/skills') return ['studio', `Created the ${b.name} skill`];
  if (p === '/api/careers/run') return ['job', `Careers: started ${b.action}`];
  if (/^\/api\/social\/[^/]+$/.test(p)) return ['settings', `${del || !String(b.token ?? '').trim() ? 'Disconnected' : 'Connected'} ${p.split('/').pop()} for posting`];
  if (/^\/api\/missions\/[^/]+\/line\/instagram$/.test(p)) return ['job', 'Asked to post a finished post to Instagram'];
  if (/^\/api\/deploy\/hosts\/[^/]+$/.test(p)) return ['settings', `${del || !String(b.token ?? '').trim() ? 'Disconnected' : 'Connected'} ${p.split('/').pop()} for going live`];
  if (/^\/api\/missions\/[^/]+\/test-site$/.test(p)) return ['job', 'Started the pre-launch checks on a site'];
  if (/^\/api\/missions\/[^/]+\/quote$/.test(p)) return ['job', b.action === 'approve' ? 'Approved a job’s price' : 'Turned down a job’s price'];
  if (/^\/api\/missions\/[^/]+\/cap$/.test(p)) return ['job', b.action === 'raise' ? 'Let a job spend past its price cap' : 'Stopped a job at its price cap'];
  if (/^\/api\/missions\/[^/]+\/loop-check$/.test(p)) return ['job', `Decided on a repeated fix: ${b.action}`];
  if (/^\/api\/missions\/[^/]+\/phone-checked$/.test(p)) return null;
  if (/^\/api\/sessions\/[^/]+\/message$/.test(p)) return ['job', `Sent a message to a Claude Code session: ${String(b.text ?? '').slice(0, 120)}`];
  if (/^\/api\/sessions\/[^/]+\/stop$/.test(p)) return ['job', 'Stopped a Claude Code session'];
  if (/^\/api\/missions\/[^/]+\/deploy$/.test(p)) return ['job', `Asked to put a job online on ${b.host}`];
  if (/^\/api\/missions\/[^/]+\/save-code$/.test(p)) return ['code', 'Asked to save a job’s code to GitHub'];
  if (/^\/api\/skills\/[^/]+$/.test(p)) return ['studio', del ? `Removed the ${p.split('/').pop()} skill` : `Changed the ${p.split('/').pop()} skill`];
  if (p === '/api/settings') return ['settings', `Changed settings: ${Object.keys(b).join(', ')}`];
  if (p === '/api/repos') return ['code', `Connected a project: ${b.path}`];
  if (/^\/api\/repos\/[^/]+$/.test(p)) return ['code', del ? 'Removed a project' : 'Changed a project’s check command'];
  if (p === '/api/studio/about') return ['studio', 'Updated About me'];
  if (p === '/api/studio/edition') return ['studio', `Switched the office to the ${b.edition} edition`];
  if (p === '/api/studio/agents' && !del) return ['studio', `Hired ${b.name || 'someone'}`];
  if (/^\/api\/studio\/agents\/[^/]+\/reset$/.test(p)) return ['studio', `Reset ${p.split('/')[4]} to original`];
  if (/^\/api\/studio\/agents\/[^/]+$/.test(p)) return ['studio', del ? `Removed ${p.split('/').pop()}` : `Edited ${p.split('/').pop()}`];
  if (/^\/api\/studio\/teams\//.test(p)) return ['studio', `Edited the ${p.split('/').pop()} team`];
  if (/^\/api\/studio\/playbooks\/[^/]+\/run$/.test(p)) return null;
  if (/^\/api\/studio\/playbooks/.test(p)) return ['studio', del ? 'Deleted a playbook' : `Saved a playbook${b.name ? `: ${b.name}` : b.template ? `: ${b.template}` : ''}`];
  if (p === '/api/office/room') return ['room', b.running ? 'Opened the break room' : 'Paused the break room'];
  if (p === '/api/office/talk') return ['room', `Started a talk: ${String(b.topic || '').slice(0, 80)}`];
  if (p.startsWith('/api/accounts')) return ['security', del ? 'Removed an account' : 'Changed an account'];
  if (p === '/api/remote' || p.startsWith('/api/remote/pairing')) return ['security', 'Changed remote access'];
  if (p.startsWith('/api/devices')) return ['security', del ? 'Removed a paired device' : 'Changed a device’s permissions'];
  if (p.startsWith('/api/shares')) return ['security', del ? 'Removed a shared folder' : 'Changed a shared folder'];
  if (p.startsWith('/api/assistant/gmail')) return ['security', del ? 'Disconnected Gmail' : 'Connected Gmail'];
  if (p === '/api/assistant/spend') return ['settings', 'Changed the shopping spending cap'];
  return null;
}
app.use((req, res, next) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const label = auditLabel(req);
    if (!label) return;
    const who = req.viewer?.role === 'device' ? req.viewer.device?.name || 'a paired device' : 'you';
    office.activity.add(label[0], label[1], { who });
  });
  next();
});

const wrap = (fn) => async (req, res) => {
  try {
    res.json((await fn(req, res)) ?? { ok: true });
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message });
  }
};
const deny = (status, message) => Object.assign(new Error(message), { status });
const macOnly = (req, _res, next) => (req.viewer?.role === 'mac' ? next() : next(deny(403, 'Only allowed on the Mac itself')));
const need = (perm) => (req, _res, next) => (can(req.viewer, perm) ? next() : next(deny(403, `This device doesn't have the "${perm}" permission`)));

app.get('/api/health', wrap(() => ({ ok: true, claudeVersion, claudeBin: CLAUDE_BIN })));
app.get('/api/session', wrap((req) => (req.viewer ? viewerInfo(req.viewer) : { role: 'none', remoteEnabled: remote.settings.enabled })));
app.get('/api/state', wrap((req) => stateFor(req.viewer)));

// A short website request gets a "here's what I understood" brief to confirm before the team starts.
app.post('/api/intake', need('missions'), wrap((req) => office.understand(req.body?.prompt)));
app.post('/api/missions', need('missions'), wrap((req) => {
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 3) : [];
  const prompt = String(req.body?.prompt ?? '').trim().slice(0, 8000);
  if (!prompt && !attachments.length) throw new Error('Tell the manager what you need');
  const preset = typeof req.body?.preset === 'string' ? req.body.preset : undefined;
  const model = typeof req.body?.model === 'string' ? req.body.model.trim().slice(0, 80) : undefined;
  const fromPhone = req.viewer.role === 'device';
  return office.submitMission(prompt, {
    preset,
    model,
    source: fromPhone ? req.viewer.device.name : null,
    holdForMac: fromPhone && remote.settings.requireMacApproval,
    attachments: Array.isArray(req.body?.attachments) ? req.body.attachments : attachments,
    repoId: !fromPhone && typeof req.body?.repoId === 'string' ? req.body.repoId : undefined,
    lineId: typeof req.body?.lineId === 'string' ? req.body.lineId : undefined,
    brief: req.body?.brief && typeof req.body.brief === 'object' ? req.body.brief : undefined,
  });
}));
app.post('/api/missions/:id/reply', need('missions'), wrap((req) => office.replyToMission(req.params.id, req.body?.text, { preset: typeof req.body?.preset === 'string' ? req.body.preset : undefined, source: req.viewer.role === 'mac' ? null : req.viewer.device.name, holdForMac: req.viewer.role === 'device' && remote.settings.requireMacApproval })));
app.post('/api/missions/:id/questions/:qid', need('missions'), wrap((req) => office.answerQuestion(req.params.id, req.params.qid, req.body?.answer)));
app.post('/api/missions/:id/cancel', need('missions'), wrap((req) => ({ ok: office.cancelMission(req.params.id) })));
app.post('/api/missions/:id/retry', need('missions'), wrap((req) => {
  const fromPhone = req.viewer.role === 'device';
  return office.retryMission(req.params.id, {
    source: fromPhone ? req.viewer.device.name : null,
    holdForMac: fromPhone && remote.settings.requireMacApproval,
  });
}));

app.post('/api/office/note', macOnly, wrap((req) => office.postNote(req.body?.text)));
app.post('/api/office/debate', macOnly, wrap((req) => office.openDebate(String(req.body?.topic || ''))));
app.post('/api/office/hire', macOnly, wrap((req) => office.bringIn(req.body?.missionId, req.body?.personId)));
app.post('/api/office/proposals/:id/accept', macOnly, wrap((req) => office.acceptProposal(req.params.id, req.body?.prompt)));
app.post('/api/office/proposals/:id/revise', macOnly, wrap((req) => office.reviseProposal(req.params.id, req.body?.prompt)));
app.post('/api/office/summon', macOnly, wrap((req) => office.summon(req.body?.personId, req.body?.parentId)));
app.post('/api/office/command', macOnly, wrap((req) => office.command(req.body?.personId, req.body?.text, req.body?.send === true)));
app.post('/api/office/stop', macOnly, wrap((req) => office.stopPerson(req.body?.personId)));
app.post('/api/office/talk', macOnly, wrap((req) => office.startTalk({ people: Array.isArray(req.body?.people) ? req.body.people.map(String) : [], topic: String(req.body?.topic || ''), rounds: req.body?.rounds })));
app.post('/api/office/room', macOnly, wrap((req) => office.setRoom(req.body?.running === true)));
app.post('/api/office/room/say', macOnly, wrap((req) => office.sayInRoom(req.body?.text)));
app.post('/api/office/talk/say', macOnly, wrap((req) => office.sayInTalk(req.body?.text)));
app.post('/api/office/talk/stop', macOnly, wrap(() => office.stopTalk()));
app.post('/api/office/gates', macOnly, wrap((req) => office.createGate(req.body || {})));
app.post('/api/office/gates/:id', macOnly, wrap((req) => office.decideGate(req.params.id, req.body?.action)));
/** Opens one of the job's finished files (the Word, PowerPoint, PDF or Excel you asked for) in its app. */
app.post('/api/missions/:id/open-file', macOnly, wrap((req) => new Promise((resolve, reject) => {
  if (process.platform !== 'darwin') return reject(deny(400, 'Opening files only works on the Mac running the office'));
  const m = office.state.missions.find((x) => x.id === req.params.id);
  const name = String(req.body?.name || '');
  if (!m?.workspace || !(m.files ?? []).includes(name)) return reject(deny(404, 'That file is not part of this job'));
  let real;
  try {
    real = fs.realpathSync(path.join(m.workspace, name));
  } catch {
    return reject(deny(404, 'That file is not on this Mac anymore'));
  }
  if (!isInside(fs.realpathSync(WORKSPACE_DIR), real)) return reject(deny(403, 'That file is outside Mirage Labs'));
  execFile('open', [real], (err) => (err ? reject(err) : resolve({ ok: true })));
})));
app.post('/api/missions/:id/open-folder', macOnly, wrap((req) => new Promise((resolve, reject) => {
  if (process.platform !== 'darwin') return reject(deny(400, 'Opening a folder in Finder only works on the Mac running the office'));
  const m = office.state.missions.find((x) => x.id === req.params.id);
  if (!m) return reject(deny(404, 'No such job'));
  if (!m.workspace || m.scratch) return reject(deny(404, 'This job did not save anything to a folder'));
  let root;
  try {
    root = fs.realpathSync(WORKSPACE_DIR);
  } catch {
    return reject(deny(404, 'The Mirage Labs folder is not on this Mac'));
  }
  const target = req.body?.which === 'parent' ? path.dirname(path.resolve(m.workspace)) : path.resolve(m.workspace);
  let real;
  try {
    real = fs.realpathSync(target);
    if (!fs.statSync(real).isDirectory()) throw new Error('not a folder');
  } catch {
    return reject(deny(404, 'That folder is not on this Mac anymore'));
  }
  if (!isInside(root, real)) return reject(deny(403, 'That folder is outside Mirage Labs'));
  execFile('open', [real], (err) => (err ? reject(err) : resolve({ ok: true })));
})));
app.post('/api/missions/:id/blueprint', need('missions'), wrap((req) => {
  const action = req.body?.action;
  if (!['approve', 'revise'].includes(action)) throw new Error('action must be approve or revise');
  office.respondBlueprint(req.params.id, action, String(req.body?.feedback ?? ''));
}));
app.post('/api/missions/:id/quote', need('missions'), wrap((req) => {
  const action = req.body?.action;
  if (!['approve', 'cancel'].includes(action)) throw new Error('action must be approve or cancel');
  office.respondQuote(req.params.id, action);
}));
app.post('/api/missions/:id/cap', need('missions'), wrap((req) => {
  const action = req.body?.action;
  if (!['raise', 'stop'].includes(action)) throw new Error('action must be raise or stop');
  office.respondCap(req.params.id, action);
}));
app.post('/api/missions/:id/loop-check', need('missions'), wrap((req) => {
  const action = req.body?.action;
  if (!['stronger', 'anyway', 'stop'].includes(action)) throw new Error('action must be stronger, anyway or stop');
  office.respondLoopCheck(req.params.id, action);
}));
app.post('/api/missions/:id/mac-approval', macOnly, wrap((req) => {
  const action = req.body?.action;
  if (!['approve', 'reject'].includes(action)) throw new Error('action must be approve or reject');
  office.respondMacApproval(req.params.id, action);
}));

app.post('/api/agents/:id/ask', need('ask'), wrap((req) => {
  if (!agentById[req.params.id]) throw deny(404, 'Unknown agent');
  if (req.params.id === 'samira') throw deny(400, 'Samira can connect you with someone. She does not take questions herself.');
  const from = req.viewer.role === 'mac' ? 'Mac' : req.viewer.device.name;
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
  return office.askAgent(req.params.id, String(req.body?.question ?? ''), { from, attachments });
}));
app.post('/api/uploads', wrap(async (req) => {
  if (!can(req.viewer, 'ask') && !can(req.viewer, 'missions')) throw deny(403, 'This device cannot attach documents');
  const raw = String(req.headers['x-filename'] ?? '');
  let name;
  try {
    name = decodeURIComponent(raw);
  } catch {
    throw deny(400, 'Invalid file name');
  }
  return office.documents.save(name, req);
}));
app.get('/api/datacenter', wrap(async (req) => {
  const s = await office.dataCenter.stats({ fresh: req.query.fresh === '1' });
  return req.viewer.role === 'mac' ? s : { ...s, workspaceDir: '' };
}));

app.post('/api/models/test', macOnly, wrap((req) => office.testModel(String(req.body?.model ?? '').trim().slice(0, 80))));
app.post('/api/settings', macOnly, wrap((req) => {
  office.updateSettings(req.body ?? {});
  return office.state.settings;
}));

app.post('/api/internal/assistant', wrap(async (req) => {
  const auth = String(req.headers.authorization ?? '');
  if (auth !== `Bearer ${office.assistant.token}`) throw deny(403, 'Forbidden');
  const method = String(req.body?.method ?? '');
  const params = req.body?.params ?? {};
  return office.assistant.dispatch(method, params, office);
}));

app.post('/api/assistant/gmail', macOnly, wrap((req) => office.assistant.connectGmail(req.body?.email, req.body?.appPassword)));
app.delete('/api/assistant/gmail', macOnly, wrap(() => office.assistant.disconnectGmail()));
app.post('/api/assistant/spend', macOnly, wrap((req) => {
  office.assistant.setSpendingCap(req.body?.spendingCapUsd);
  return office.assistant.publicState();
}));
app.post('/api/assistant/actions/:id', macOnly, wrap((req) => {
  const action = String(req.body?.action ?? '');
  if (!['approve', 'decline'].includes(action)) throw new Error('action must be approve or decline');
  const status = action === 'approve' ? 'approved' : 'declined';
  return office.assistant.decide(req.params.id, status);
}));

// ---------- Developer edition: projects and each job's code ----------
const codeJob = (id) => {
  const m = office.state.missions.find((x) => x.id === id);
  if (!m?.repo || m.repo.discarded) throw Object.assign(new Error('This job has no code to review'), { status: 404 });
  return m.repo;
};
// Pictures come before /line/:station, which would otherwise read "media" as a station name.
app.post('/api/missions/:id/line/media', macOnly, express.raw({ type: () => true, limit: '21mb' }), wrap((req) => office.addMedia(req.params.id, req.body)));
app.post('/api/missions/:id/line/media/generate', macOnly, wrap((req) => office.generateMedia(req.params.id, req.body?.prompt)));
app.delete('/api/missions/:id/line/media/:file', macOnly, wrap((req) => office.removeMedia(req.params.id, req.params.file)));
app.post('/api/missions/:id/line/instagram', macOnly, wrap((req) => office.postToInstagram(req.params.id, { again: req.body?.again === true })));
app.post('/api/missions/:id/line/:station', macOnly, wrap((req) => office.editStation(req.params.id, req.params.station, req.body?.output)));
app.post('/api/missions/:id/line/:station/redo', macOnly, wrap((req) => office.redoStation(req.params.id, req.params.station, req.body?.note)));
app.post('/api/repos', macOnly, wrap((req) => office.repos.add(req.body ?? {})));
app.post('/api/repos/:id', macOnly, wrap((req) => office.repos.update(req.params.id, req.body ?? {})));
app.delete('/api/repos/:id', macOnly, wrap((req) => office.repos.remove(req.params.id)));
app.get('/api/missions/:id/code', macOnly, wrap((req) => office.repos.changes(codeJob(req.params.id))));
app.get('/api/missions/:id/code/file', macOnly, wrap((req) => office.repos.readFile(codeJob(req.params.id), String(req.query.path || ''))));
app.post('/api/missions/:id/code/file', macOnly, wrap((req) => office.repos.writeFile(codeJob(req.params.id), String(req.body?.path || ''), req.body?.content)));
app.post('/api/missions/:id/code/revert', macOnly, wrap((req) => office.repos.revertFile(codeJob(req.params.id), String(req.body?.path || ''))));
app.post('/api/missions/:id/code/checks', macOnly, wrap((req) => {
  const job = codeJob(req.params.id);
  return office.repos.runChecks(job, office.repos.get(job.repoId)?.checkCommand);
}));
app.post('/api/missions/:id/code/commit', macOnly, wrap(async (req) => {
  const r = await office.repos.commit(codeJob(req.params.id), req.body?.message);
  office.changed();
  return r;
}));
app.post('/api/missions/:id/code/push', macOnly, wrap(async (req) => {
  const r = await office.repos.push(codeJob(req.params.id));
  office.changed();
  return r;
}));
app.post('/api/missions/:id/code/discard', macOnly, wrap(async (req) => {
  const r = await office.repos.discard(codeJob(req.params.id));
  office.changed();
  return r;
}));
app.post('/api/studio/edition', macOnly, wrap((req) => office.studio.setEdition(String(req.body?.edition || ''))));
app.post('/api/studio/about', macOnly, wrap((req) => office.studio.updateAbout(req.body?.text)));
app.post('/api/studio/agents', macOnly, wrap((req) => office.studio.hire(req.body ?? {})));
app.post('/api/studio/agents/:id', macOnly, wrap((req) => office.studio.updateAgent(req.params.id, req.body ?? {})));
app.post('/api/studio/agents/:id/reset', macOnly, wrap((req) => office.studio.resetAgent(req.params.id)));
app.delete('/api/studio/agents/:id', macOnly, wrap((req) => office.studio.fire(req.params.id)));
app.post('/api/studio/teams/:id', macOnly, wrap((req) => office.studio.updateTeam(req.params.id, req.body ?? {})));
app.post('/api/studio/playbooks', macOnly, wrap((req) => (req.body?.template ? office.studio.addTemplate(req.body.template) : office.studio.savePlaybook(req.body ?? {}))));
app.delete('/api/studio/playbooks/:id', macOnly, wrap((req) => office.studio.deletePlaybook(req.params.id)));
app.post('/api/studio/playbooks/:id/run', need('missions'), wrap((req) => office.studio.run(req.params.id, req.body?.extra, { source: req.viewer.role === 'mac' ? null : req.viewer.device.name, holdForMac: req.viewer.role === 'device' && remote.settings.requireMacApproval })));
app.post('/api/connectors', macOnly, wrap((req) => office.connectors.connect(req.body?.catalogId, req.body ?? {})));
// Pictures for a website brief (logo, shop photos, product photos), uploaded before the job starts.
app.post('/api/site-images', need('missions'), express.raw({ type: () => true, limit: '21mb' }), wrap((req) => {
  const file = office.images.upload(req.body);
  return { file, name: file };
}));
app.get('/api/media/:file', (req, res) => {
  const f = office.images.open(req.params.file);
  if (!f) return res.status(404).json({ error: 'No such picture' });
  res.setHeader('Content-Type', f.type);
  // Our own placeholders are SVG; keep any script in them from running.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  fs.createReadStream(f.file).pipe(res);
});
app.get('/api/skills/:id', wrap((req) => office.skills.read(req.params.id)));
// Going live: hosting accounts, and putting a finished job online. Publishing is public, so Mac only.
// Usage: money, tokens, context and plan limits. Money is Mac only.
app.get('/api/usage', macOnly, wrap(() => office.usageSummary()));
app.post('/api/usage/refresh', macOnly, wrap(async () => ({ limits: await office.refreshLimits() })));
// The Careers desk: your career-ops data, and running its modes. Personal, so Mac only.
app.get('/api/careers', macOnly, wrap(() => office.careers.overview()));
app.get('/api/careers/file', macOnly, (req, res) => {
  try {
    const file = office.careers.file(req.query.path);
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    if (file.endsWith('.md')) res.type('text/plain; charset=utf-8');
    res.sendFile(file);
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message });
  }
});
app.post('/api/careers/reveal', macOnly, wrap((req) => new Promise((resolve, reject) => {
  // Shows a career file (the tailored CV) in Finder, so it is one drag away from the application form.
  execFile('open', ['-R', office.careers.file(req.body?.path)], (err) => (err ? reject(err) : resolve({ ok: true })));
})));
app.post('/api/careers/run', macOnly, wrap((req) => office.startCareer(String(req.body?.action ?? ''), req.body ?? {})));
app.post('/api/social/:id', macOnly, wrap((req) => office.social.setToken(req.params.id, req.body?.token).then((r) => (office.changed(), r))));
app.delete('/api/social/:id', macOnly, wrap((req) => office.social.setToken(req.params.id, '').then((r) => (office.changed(), r))));
app.post('/api/deploy/hosts/:id', macOnly, wrap((req) => office.deploys.setToken(req.params.id, req.body?.token).then((r) => (office.changed(), r))));
app.delete('/api/deploy/hosts/:id', macOnly, wrap((req) => office.deploys.setToken(req.params.id, '').then((r) => (office.changed(), r))));
app.post('/api/missions/:id/test-site', macOnly, wrap((req) => office.testSite(req.params.id)));
app.post('/api/missions/:id/phone-checked', macOnly, wrap((req) => office.confirmPhone(req.params.id, req.body?.checked === true)));
app.get('/api/sessions', macOnly, wrap(() => sessions.list()));
app.get('/api/sessions/:id', macOnly, wrap((req) => sessions.feed(req.params.id)));
app.post('/api/sessions/:id/message', macOnly, wrap((req) => sessions.send(req.params.id, req.body?.text)));
app.post('/api/sessions/:id/stop', macOnly, wrap((req) => sessions.stop(req.params.id)));
app.get('/api/missions/:id/replay', need('missions'), wrap((req) => office.replayOf(req.params.id)));
app.post('/api/missions/:id/replay-share', macOnly, wrap((req) => office.setReplayShare(req.params.id, req.body?.on === true)));
// The replay as one page: watch it here, or download it to post anywhere.
app.get('/replay/:id', need('missions'), (req, res, next) => {
  try {
    const html = office.replayHtml(req.params.id);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'");
    if (req.query.download) res.setHeader('Content-Disposition', 'attachment; filename="mirage-replay.html"');
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
});
app.post('/api/missions/:id/deploy', macOnly, wrap((req) => office.goLive(req.params.id, String(req.body?.host ?? ''), { force: req.body?.force === true })));
app.post('/api/missions/:id/save-code', macOnly, wrap((req) => office.saveCode(req.params.id)));
app.post('/api/skills/import', macOnly, wrap((req) => office.skills.importFromClaude(req.body?.ids)));
app.post('/api/skills', macOnly, wrap((req) => office.skills.create(req.body ?? {})));
app.post('/api/skills/:id', macOnly, wrap((req) => office.skills.update(req.params.id, req.body ?? {})));
app.delete('/api/skills/:id', macOnly, wrap((req) => office.skills.remove(req.params.id)));
app.post('/api/harness/key', macOnly, wrap((req) => office.setHarnessKey(req.body?.key)));
app.post('/api/harness/test', macOnly, wrap(() => office.testHarness()));
app.post('/api/images/settings', macOnly, wrap((req) => office.images.configure(req.body ?? {})));
app.post('/api/connectors/:id/signin', macOnly, wrap((req) => office.connectors.signIn(req.params.id)));
app.post('/api/connectors/:id', macOnly, wrap((req) => office.connectors.update(req.params.id, req.body ?? {})));
app.post('/api/connectors/:id/test', macOnly, wrap((req) => office.connectors.test(req.params.id)));
app.delete('/api/connectors/:id', macOnly, wrap((req) => office.connectors.remove(req.params.id)));
app.post('/api/accounts', macOnly, wrap((req) => {
  const label = String(req.body?.label ?? '').trim();
  if (!label) throw new Error('Give the account a name');
  const provider = req.body?.provider === 'chatgpt' ? 'chatgpt' : 'claude';
  return accounts.add(label, provider);
}));
app.delete('/api/accounts/:id', macOnly, wrap((req) => accounts.remove(req.params.id)));
app.post('/api/accounts/:id/refresh', macOnly, wrap((req) => accounts.refresh(req.params.id)));
app.post('/api/accounts/:id/login', macOnly, wrap((req) => accounts.startLogin(req.params.id)));
app.post('/api/accounts/:id/login-input', macOnly, wrap((req) => accounts.sendLoginInput(req.params.id, String(req.body?.text ?? ''))));

// ---------- remote access & devices (Mac only) ----------

app.post('/api/remote', macOnly, wrap((req) => {
  remote.update(req.body ?? {});
  return remote.settings;
}));
app.post('/api/remote/pairing', macOnly, wrap(() => {
  const p = remote.startPairing(PORT);
  return { code: p.code, expiresAt: p.expiresAt, url: p.url };
}));
app.delete('/api/remote/pairing', macOnly, wrap(() => remote.cancelPairing()));
app.post('/api/devices/:id', macOnly, wrap((req) => remote.setPermissions(req.params.id, req.body ?? {}, files.shares.map((s) => s.id))));
app.delete('/api/devices/:id', macOnly, wrap((req) => remote.revoke(req.params.id)));
app.post('/api/shares', macOnly, wrap((req) => files.addShare(req.body ?? {})));
app.post('/api/shares/:id', macOnly, wrap((req) => files.updateShare(req.params.id, req.body ?? {})));
app.delete('/api/shares/:id', macOnly, wrap((req) => files.removeShare(req.params.id)));

app.post('/api/pair', wrap((req, res) => {
  const ip = req.socket.remoteAddress;
  if (!remote.allowPairAttempt(ip)) throw deny(429, 'Too many attempts. Wait a minute and try again.');
  const { device, token } = remote.pair(req.body?.code, req.body?.name, { ip, userAgent: req.headers['user-agent'] });
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 365}`);
  return { ok: true, name: device.name };
}));

// ---------- shared files ----------

function shareAccess(req, wantWrite) {
  const share = files.share(String(req.query.share ?? req.body?.share ?? ''));
  const access = files.access(req.viewer, share);
  if (access === 'none') throw deny(403, 'No access to this folder');
  if (wantWrite && access !== 'readwrite') throw deny(403, 'This folder is read-only for you');
  return share;
}

app.get('/api/files/list', wrap(async (req) => {
  const share = shareAccess(req, false);
  return { share: share.id, access: files.access(req.viewer, share), ...(await files.list(share, req.query.path)) };
}));
app.get('/api/files/download', async (req, res) => {
  try {
    const share = shareAccess(req, false);
    const f = await files.fileFor(share, req.query.path);
    files.record(req.viewer, 'download', share, f.rel, { size: f.size });
    // Always a download, never rendered: uploaded HTML must not run inside this app's origin.
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.download(f.abs, path.basename(f.abs), { dotfiles: 'allow', headers: { 'Content-Type': 'application/octet-stream' } });
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message });
  }
});
app.post('/api/files/upload', wrap(async (req) => {
  const share = shareAccess(req, true);
  const raw = String(req.headers['x-filename'] ?? '');
  let name;
  try {
    name = decodeURIComponent(raw);
  } catch {
    throw deny(400, 'Invalid X-Filename');
  }
  const out = await files.upload(share, req.query.path, name, req);
  files.record(req.viewer, 'upload', share, [String(req.query.path ?? ''), out.name].filter(Boolean).join('/'), { size: out.size });
  return out;
}));
app.post('/api/files/mkdir', wrap(async (req) => {
  const share = shareAccess(req, true);
  await files.mkdir(share, req.body?.path, req.body?.name);
  files.record(req.viewer, 'mkdir', share, [req.body?.path, req.body?.name].filter(Boolean).join('/'));
}));
app.post('/api/files/delete', wrap(async (req) => {
  const share = shareAccess(req, true);
  await files.remove(share, req.body?.path);
  files.record(req.viewer, 'delete', share, String(req.body?.path ?? ''));
}));
app.post('/api/files/to-mission', need('missions'), wrap(async (req) => {
  const share = shareAccess(req, false);
  const missions = office.state.missions;
  const m = req.body?.missionId ? missions.find((x) => x.id === req.body.missionId) : [...missions].reverse().find((x) => !['done', 'failed', 'cancelled'].includes(x.status)) ?? missions[missions.length - 1];
  if (!m) throw deny(404, 'No mission to send it to');
  const out = await files.copyToMission(share, req.body?.path, m.workspace);
  files.record(req.viewer, 'to-mission', share, String(req.body?.path ?? ''), { mission: m.id });
  return { ...out, missionId: m.id };
}));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

/** Where an app's sign-in page sends you back. Only a sign-in this office started (matching state) is accepted. */
app.get('/oauth/callback', macOnly, async (req, res) => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const page = (ok, title, text) => `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:15px -apple-system,system-ui,sans-serif;background:#0b111d;color:#e6ebf5;display:grid;place-items:center;height:100vh;margin:0}
.c{text-align:center;max-width:420px;padding:32px;border-radius:16px;background:#111827;border:1px solid #1f2937}.i{font-size:40px;margin-bottom:10px}p{color:#8a96ab}</style>
<div class="c"><div class="i">${ok ? '✅' : '⚠️'}</div><h2>${esc(title)}</h2><p>${esc(text)}</p></div>
<script>try{window.opener&&window.opener.postMessage({type:'office-connected'},'*')}catch(e){}${ok ? 'setTimeout(()=>window.close(),1500)' : ''}</script>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  try {
    const c = await office.connectors.completeSignIn(req.query);
    office.activity.add('connector', `Signed in to ${c.name}`, { who: 'you' });
    res.send(page(true, `${c.name} is connected`, 'You can close this window and go back to Mirage Labs.'));
  } catch (err) {
    res.status(400).send(page(false, 'Could not connect', err.message));
  }
});
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  res.status(err.status ?? 400).json({ error: err.message });
});

const distDir = path.join(ROOT, 'client', 'dist');
if (fs.existsSync(distDir)) {
  // index.html must never be cached, otherwise a rebuilt app keeps loading old asset hashes
  const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
  app.use(express.static(distDir, { index: false, setHeaders: (res, file) => file.endsWith('.html') && noCache(res) }));
  app.get('*', (_req, res) => {
    noCache(res);
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// ---------- WebSocket ----------

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

function onUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://x');
  const viewer = url.pathname === '/ws' && originAllowed(req) ? identify(req) : null;
  if (!viewer) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.viewer = viewer;
    ws.send(JSON.stringify({ type: 'snapshot', state: stateFor(viewer), logs: office.logs }));
  });
}

const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) if (client.readyState === 1) client.send(data);
};
office.on('state', (state) => {
  for (const client of wss.clients) {
    if (client.readyState !== 1) continue;
    if (client.viewer.role === 'device') {
      const d = remote.devices.find((x) => x.id === client.viewer.device.id);
      if (!d || !remote.settings.enabled) {
        client.close(4401, 'Unpaired');
        continue;
      }
      client.viewer.device = d;
    }
    client.send(JSON.stringify({ type: 'state', state: stateFor(client.viewer, state) }));
  }
});
office.on('log', (e) => broadcast({ type: 'log', ...e }));
remote.on('change', () => office.changed());
files.on('change', () => office.changed());
remote.on('revoked', (id) => {
  for (const c of wss.clients) if (c.viewer.role === 'device' && c.viewer.device.id === id) c.close(4401, 'Revoked');
});

// Lightweight storage summary for the header KPI; the full stats are computed on demand.
async function refreshStorage() {
  try {
    const s = await office.dataCenter.stats({ fresh: true });
    const next = { totalBytes: s.totalBytes, totalFiles: s.totalFiles, callsToday: s.claudeCalls.today, at: s.at };
    const prev = office.storage;
    office.storage = next;
    if (!prev || prev.totalBytes !== next.totalBytes || prev.callsToday !== next.callsToday) office.changed();
  } catch {}
}
refreshStorage();
setInterval(refreshStorage, 20000).unref();

// ---------- listeners ----------

const server = http.createServer(app);
server.on('upgrade', onUpgrade);
server.listen(PORT, HOST, () => {
  console.log(`Agent Office server on http://${HOST}:${PORT}  (simulation: ${office.state.settings.simulation ? 'on' : 'off'})`);
});

/** Second listener on all interfaces, only while remote access is on. Loopback keeps using the first one. */
let lanServer = null;
function syncRemoteListener() {
  if (remote.settings.enabled && !lanServer) {
    const s = http.createServer(app);
    s.on('upgrade', onUpgrade);
    s.on('error', (err) => {
      remote.listening = false;
      remote.listenError = err.message;
      lanServer = null;
      office.changed();
    });
    s.listen(PORT, REMOTE_HOST, () => {
      remote.listening = true;
      remote.listenError = null;
      console.log(`Remote access ON: listening on ${REMOTE_HOST}:${PORT}`);
      office.changed();
    });
    lanServer = s;
  } else if (!remote.settings.enabled && lanServer) {
    const s = lanServer;
    lanServer = null;
    s.close();
    s.closeAllConnections?.();
    remote.listening = false;
    for (const c of wss.clients) if (c.viewer.role === 'device') c.close(4401, 'Remote access turned off');
    console.log('Remote access OFF');
    office.changed();
  }
}
remote.on('settings', syncRemoteListener);
syncRemoteListener();
