import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MCP_PATH = path.join(ROOT, 'server', 'mcp', 'assistant-mcp.js');
const KEYCHAIN_SERVICE = 'mirage-office-gmail';
const WAIT_MS = 30 * 60 * 1000;

const newId = (prefix) => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
const clip = (s, n) => (typeof s === 'string' && s.length > n ? `${s.slice(0, n)}…` : s);

const SIM_INBOX = [
  { id: 'sim-1', from: 'Priya <priya@miragelabs.local>', to: 'you@gmail.com', date: 'Today 9:14', unread: true, subject: 'Weekly docs draft for your review', snippet: 'The CEO briefing template is ready. Could you glance at section 3 before Friday?' },
  { id: 'sim-2', from: 'Amazon <auto-confirm@amazon.com>', to: 'you@gmail.com', date: 'Today 8:02', unread: true, subject: 'Your order has shipped', snippet: 'A package with 2 items is on the way. Track it with the link inside.' },
  { id: 'sim-3', from: 'DoorDash <no-reply@doordash.com>', to: 'you@gmail.com', date: 'Yesterday', unread: true, subject: 'Receipt for last night', snippet: 'You paid $28.40 at the neighborhood Thai place. Rate your dasher?' },
  { id: 'sim-4', from: 'Elena <elena@miragelabs.local>', to: 'you@gmail.com', date: 'Yesterday', unread: false, subject: 'Board packet', snippet: 'Nothing urgent — the packet is in the shared drive when you have a moment.' },
];

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function runSecurity(args) {
  return execFileAsync('security', args, { timeout: 8000 }).then((r) => r.stdout.trim());
}

export class Assistant {
  constructor({ dataDir, port, onChange, onActivity }) {
    this.dataDir = dataDir;
    this.port = port;
    this.onChange = onChange;
    this.onActivity = onActivity ?? (() => {});
    this.onNeedsYou = null;
    this.token = crypto.randomBytes(24).toString('hex');
    this.file = path.join(dataDir, 'assistant.json');
    this.mcpFile = path.join(dataDir, 'mcp-assistant.json');
    this.actions = [];
    this.waiters = new Map();
    this.settings = { gmailAddress: '', spendingCapUsd: 100, spentTodayUsd: 0, spentDate: todayKey() };
    this.load();
    this.writeMcpConfig();
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.settings = {
        gmailAddress: typeof saved.gmailAddress === 'string' ? saved.gmailAddress : '',
        spendingCapUsd: Number.isFinite(saved.spendingCapUsd) ? Math.max(0, saved.spendingCapUsd) : 100,
        spentTodayUsd: Number.isFinite(saved.spentTodayUsd) ? saved.spentTodayUsd : 0,
        spentDate: saved.spentDate || todayKey(),
      };
    } catch {}
    this.rollSpend();
  }

  persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify(this.settings, null, 2), { mode: 0o600 });
  }

  writeMcpConfig(agentId = '') {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const dest = agentId ? path.join(this.dataDir, `mcp-assistant-${agentId}.json`) : this.mcpFile;
    const cfg = {
      mcpServers: {
        assistant: {
          command: process.execPath,
          args: [MCP_PATH],
          env: {
            OFFICE_ASSISTANT_URL: `http://127.0.0.1:${this.port}/api/internal/assistant`,
            OFFICE_ASSISTANT_TOKEN: this.token,
            OFFICE_ASSISTANT_AGENT: agentId,
          },
        },
      },
    };
    fs.writeFileSync(dest, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    return dest;
  }

  rollSpend() {
    const day = todayKey();
    if (this.settings.spentDate !== day) {
      this.settings.spentDate = day;
      this.settings.spentTodayUsd = 0;
      this.persist();
    }
  }

  remainingUsd() {
    this.rollSpend();
    return Math.max(0, this.settings.spendingCapUsd - this.settings.spentTodayUsd);
  }

  async gmailConnected() {
    if (!this.settings.gmailAddress) return false;
    try {
      await this.keychainPassword();
      return true;
    } catch {
      return false;
    }
  }

  async publicState() {
    return {
      gmailAddress: this.settings.gmailAddress,
      gmailConnected: await this.gmailConnected(),
      spendingCapUsd: this.settings.spendingCapUsd,
      spentTodayUsd: this.settings.spentTodayUsd,
      remainingUsd: this.remainingUsd(),
      pending: this.actions.filter((a) => a.status === 'pending').map((a) => this.publicAction(a)),
    };
  }

  publicAction(a) {
    return {
      id: a.id,
      kind: a.kind,
      status: a.status,
      agentId: a.agentId,
      missionId: a.missionId,
      title: a.title,
      summary: a.summary,
      to: a.to,
      subject: a.subject,
      body: a.body,
      merchant: a.merchant,
      items: a.items,
      amountUsd: a.amountUsd ?? null,
      createdAt: a.createdAt,
      decidedAt: a.decidedAt,
    };
  }

  setSpendingCap(usd) {
    const n = Number(usd);
    if (!Number.isFinite(n) || n < 0) throw new Error('Spending cap must be a number of dollars');
    this.settings.spendingCapUsd = Math.min(5000, Math.round(n * 100) / 100);
    this.persist();
    this.onChange();
  }

  async connectGmail(email, appPassword) {
    const addr = String(email ?? '').trim().toLowerCase();
    const pass = String(appPassword ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) throw new Error('Enter a valid Gmail address');
    if (pass.length < 8) throw new Error('Paste a Google app password (16 characters, spaces ok)');
    await runSecurity(['add-generic-password', '-a', addr, '-s', KEYCHAIN_SERVICE, '-w', pass, '-U']);
    this.settings.gmailAddress = addr;
    this.persist();
    this.onChange();
    return { gmailAddress: addr, gmailConnected: true };
  }

  async disconnectGmail() {
    const addr = this.settings.gmailAddress;
    if (addr) {
      try { await runSecurity(['delete-generic-password', '-a', addr, '-s', KEYCHAIN_SERVICE]); } catch {}
    }
    this.settings.gmailAddress = '';
    this.persist();
    this.onChange();
  }

  async keychainPassword() {
    const addr = this.settings.gmailAddress;
    if (!addr) throw new Error('Connect Gmail in Settings → Personal assistant first');
    try {
      return await runSecurity(['find-generic-password', '-a', addr, '-s', KEYCHAIN_SERVICE, '-w']);
    } catch {
      throw new Error('Gmail is listed but the Keychain password is missing. Reconnect it in Settings.');
    }
  }

  async withImap(fn) {
    const user = this.settings.gmailAddress;
    const pass = await this.keychainPassword();
    let ImapFlow;
    try {
      ({ ImapFlow } = await import('imapflow'));
    } catch {
      throw new Error('Email library is not installed. Run npm install in agent-office.');
    }
    const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.logout().catch(() => {});
    }
  }

  fmtMsg(env, id, unread) {
    const from = env.from?.length ? env.from.map((a) => a.name ? `${a.name} <${a.address}>` : a.address).join(', ') : 'unknown';
    const date = env.date ? new Date(env.date).toLocaleString() : '';
    return {
      id: String(id),
      from,
      to: env.to?.map((a) => a.address).filter(Boolean).join(', ') || '',
      date,
      unread: Boolean(unread),
      subject: env.subject || '(no subject)',
      snippet: '',
    };
  }

  async listUnread(limit = 12) {
    return this.withImap(async (client) => {
      await client.mailboxOpen('INBOX');
      const uids = await client.search({ seen: false }, { uid: true });
      const pick = (uids ?? []).slice(-Math.min(30, Math.max(1, limit)));
      const out = [];
      for (const uid of pick.reverse()) {
        const msg = await client.fetchOne(uid, { envelope: true, flags: true }, { uid: true });
        if (msg) out.push(this.fmtMsg(msg.envelope, uid, true));
      }
      return { mailbox: this.settings.gmailAddress, count: out.length, messages: out };
    });
  }

  async searchMail(query, limit = 10) {
    const q = String(query ?? '').trim();
    if (!q) throw new Error('Search needs a query');
    return this.withImap(async (client) => {
      await client.mailboxOpen('INBOX');
      let uids;
      try {
        uids = await client.search({ or: [{ subject: q }, { body: q }, { from: q }] }, { uid: true });
      } catch {
        uids = await client.search({ subject: q }, { uid: true });
      }
      const pick = (uids ?? []).slice(-Math.min(20, Math.max(1, limit)));
      const out = [];
      for (const uid of pick.reverse()) {
        const msg = await client.fetchOne(uid, { envelope: true, flags: true }, { uid: true });
        if (msg) out.push(this.fmtMsg(msg.envelope, uid, !(msg.flags ?? new Set()).has('\\Seen')));
      }
      return { query: q, count: out.length, messages: out };
    });
  }

  async readMail(id) {
    const uid = Number(id);
    if (!Number.isFinite(uid)) throw new Error('Pass the numeric message id from email_list or email_search');
    return this.withImap(async (client) => {
      await client.mailboxOpen('INBOX');
      const msg = await client.fetchOne(uid, { envelope: true, source: true, flags: true }, { uid: true });
      if (!msg) throw new Error('That message was not found');
      const base = this.fmtMsg(msg.envelope, uid, !(msg.flags ?? new Set()).has('\\Seen'));
      const raw = msg.source ? msg.source.toString('utf8') : '';
      const textPart = raw.split(/\r?\n\r?\n/).slice(1).join('\n\n');
      const text = textPart.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return { ...base, body: clip(text, 4000) };
    });
  }

  async sendMail({ to, subject, body }) {
    const user = this.settings.gmailAddress;
    const pass = await this.keychainPassword();
    let nodemailer;
    try {
      nodemailer = (await import('nodemailer')).default;
    } catch {
      throw new Error('Mail library is not installed. Run npm install in agent-office.');
    }
    const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
    await transport.sendMail({ from: user, to, subject, text: body });
  }

  contextFor(office, agentId) {
    const agent = office.agent(agentId);
    const task = office.state.tasks.find((t) => t.id === agent?.currentTaskId) ?? null;
    return { agentId, missionId: task?.missionId ?? null, taskId: task?.id ?? null, simulation: Boolean(office.state.settings.simulation) };
  }

  enqueue(kind, payload, ctx) {
    const action = {
      id: newId('act'),
      kind,
      status: 'pending',
      agentId: ctx.agentId,
      missionId: ctx.missionId,
      taskId: ctx.taskId,
      title: kind === 'email_send' ? `Send email to ${payload.to}` : kind === 'connector_action' ? `${payload.connectorName}: ${String(payload.tool).replace(/_/g, ' ')}` : `Buy from ${payload.merchant}`,
      summary: kind === 'email_send'
        ? `${payload.subject || '(no subject)'} → ${payload.to}`
        : kind === 'connector_action'
          ? clip(JSON.stringify(payload.arguments ?? {}), 600)
          : `${payload.items || 'cart'} · $${Number(payload.amountUsd ?? 0).toFixed(2)} at ${payload.merchant}`,
      connectorId: payload.connectorId,
      tool: payload.tool,
      details: payload.arguments ?? null,
      to: payload.to,
      subject: payload.subject,
      body: payload.body,
      merchant: payload.merchant,
      items: payload.items,
      amountUsd: payload.amountUsd == null ? null : Number(payload.amountUsd),
      createdAt: Date.now(),
      decidedAt: null,
    };
    this.actions.push(action);
    if (this.actions.length > 80) this.actions.splice(0, this.actions.length - 80);
    this.onActivity('approval', `Asked for your OK: ${action.title}`, { missionId: action.missionId, who: action.agentId });
    this.onNeedsYou?.(action.title);
    this.onChange();
    return action;
  }

  waitFor(action, signal) {
    const existing = this.waiters.get(action.id);
    if (existing?.promise) return existing.promise;
    const waiter = { resolve: null, reject: null, promise: null };
    waiter.promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.decide(action.id, 'cancelled', 'Timed out waiting for your approval');
      }, WAIT_MS);
      const onAbort = () => this.decide(action.id, 'cancelled', 'Mission stopped');
      signal?.addEventListener('abort', onAbort, { once: true });
      waiter.resolve = (decision) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(decision);
      };
      waiter.reject = reject;
    });
    this.waiters.set(action.id, waiter);
    return waiter.promise;
  }

  async decide(id, status, note) {
    const action = this.actions.find((a) => a.id === id);
    if (!action) throw new Error('Unknown approval');
    if (action.status !== 'pending') return this.publicAction(action);
    if (!['approved', 'declined', 'cancelled'].includes(status)) throw new Error('Unknown decision');
    action.status = status;
    action.decidedAt = Date.now();
    action.note = note || '';
    this.onActivity('approval', `${status === 'approved' ? 'Approved' : status === 'declined' ? 'Declined' : 'Cancelled'}: ${action.title}${note ? ` (${note})` : ''}`, { missionId: action.missionId });
    const waiter = this.waiters.get(id);
    this.waiters.delete(id);
    this.onChange();
    waiter?.resolve({ status, action, note: action.note });
    return this.publicAction(action);
  }

  cancelMission(missionId) {
    for (const a of this.actions.filter((x) => x.missionId === missionId && x.status === 'pending')) {
      this.decide(a.id, 'cancelled', 'Mission stopped').catch(() => {});
    }
  }

  pendingForTask(taskId) {
    return this.actions.filter((a) => a.taskId === taskId && a.status === 'pending');
  }

  awaitPendingForTask(taskId, signal) {
    const open = this.pendingForTask(taskId);
    if (!open.length) return Promise.resolve();
    return Promise.all(open.map((a) => {
      const existing = this.waiters.get(a.id);
      if (existing?.promise) return existing.promise;
      return this.waitFor(a, signal);
    }));
  }

  /** Simulation: create a pending action from a mocked tool call. */
  captureSimTool(office, agent, task, name, input, signal) {
    const short = name.includes('__') ? name.split('__').pop() : name;
    if (short === 'email_request_send') {
      const action = this.enqueue('email_send', {
        to: input.to || 'someone@example.com',
        subject: input.subject || '(no subject)',
        body: input.body || '',
      }, { agentId: agent.id, missionId: task.missionId, taskId: task.id, simulation: true });
      this.waitFor(action, signal);
      return action;
    }
    if (short === 'purchase_request_approval') {
      const action = this.enqueue('purchase', {
        merchant: input.merchant || 'a shop',
        items: input.items || 'items in cart',
        amountUsd: Number(input.amountUsd ?? input.total ?? 0),
      }, { agentId: agent.id, missionId: task.missionId, taskId: task.id, simulation: true });
      this.waitFor(action, signal);
      return action;
    }
    return null;
  }

  async dispatch(method, params, office) {
    const agentId = String(params?.agentId || '');
    const ctx = this.contextFor(office, agentId);
    const sim = office.state.settings.simulation;

    if (method === 'email_list') {
      if (sim) return { mailbox: this.settings.gmailAddress || 'simulated@gmail.com', count: SIM_INBOX.filter((m) => m.unread).length, messages: SIM_INBOX.filter((m) => m.unread) };
      return this.listUnread(params?.limit);
    }
    if (method === 'email_search') {
      if (sim) {
        const q = String(params?.query ?? '').toLowerCase();
        const messages = SIM_INBOX.filter((m) => `${m.subject} ${m.from} ${m.snippet}`.toLowerCase().includes(q));
        return { query: params?.query, count: messages.length, messages };
      }
      return this.searchMail(params?.query, params?.limit);
    }
    if (method === 'email_read') {
      if (sim) {
        const m = SIM_INBOX.find((x) => x.id === String(params?.id));
        if (!m) throw new Error('Simulated message not found');
        return { ...m, body: m.snippet };
      }
      return this.readMail(params?.id);
    }
    if (method === 'connector_action') {
      // A connector write (send, post, delete, push…) asked to run. It waits here for the CEO.
      const tool = String(params?.tool ?? '').slice(0, 120);
      const connectorName = String(params?.connectorName ?? params?.connectorId ?? 'A connected app').slice(0, 80);
      const action = this.enqueue('connector_action', { connectorId: String(params?.connectorId ?? ''), connectorName, tool, arguments: params?.arguments ?? {} }, ctx);
      const decision = await this.waitFor(action);
      if (decision.status === 'approved') {
        this.onActivity('connector', `${connectorName} ran ${tool} after your approval`, { missionId: action.missionId, who: action.agentId });
        return { approved: true };
      }
      return { approved: false, reason: decision.status === 'declined' ? 'The CEO declined this action. Do not try it another way.' : 'The request was cancelled.' };
    }
    if (method === 'email_request_send') {
      const to = String(params?.to ?? '').trim();
      const subject = String(params?.subject ?? '').trim();
      const body = String(params?.body ?? '').trim();
      if (!to || !subject || !body) throw new Error('Draft needs to, subject and body');
      const action = this.enqueue('email_send', { to, subject, body }, ctx);
      const decision = await this.waitFor(action);
      if (decision.status !== 'approved') return { sent: false, reason: decision.status === 'declined' ? 'The CEO declined this send.' : 'Send was cancelled.' };
      if (sim) return { sent: true, simulated: true, to, subject };
      await this.sendMail({ to, subject, body });
      return { sent: true, to, subject };
    }
    if (method === 'purchase_request_approval') {
      const merchant = String(params?.merchant ?? '').trim() || 'the shop';
      const items = String(params?.items ?? '').trim() || 'items in the cart';
      const amountUsd = Number(params?.amountUsd ?? params?.total);
      if (!Number.isFinite(amountUsd) || amountUsd < 0) throw new Error('amountUsd is required (the checkout total)');
      this.rollSpend();
      if (amountUsd > this.remainingUsd()) {
        return {
          approved: false,
          reason: `This $${amountUsd.toFixed(2)} checkout is over today's remaining cap of $${this.remainingUsd().toFixed(2)} (cap $${this.settings.spendingCapUsd}). Empty the cart and stop.`,
        };
      }
      const action = this.enqueue('purchase', { merchant, items, amountUsd }, ctx);
      const decision = await this.waitFor(action);
      if (decision.status !== 'approved') {
        return { approved: false, reason: 'The CEO declined. Empty the cart, do not checkout, and stop.' };
      }
      this.rollSpend();
      this.settings.spentTodayUsd = Math.round((this.settings.spentTodayUsd + amountUsd) * 100) / 100;
      this.persist();
      this.onChange();
      return {
        approved: true,
        simulated: sim,
        amountUsd,
        merchant,
        instruction: sim
          ? 'Simulated: checkout was not placed. Report the cart to the CEO.'
          : 'The CEO approved this amount. You may click the merchant checkout button now. Do not store card numbers. Stop after the confirmation page and report the order number.',
      };
    }
    throw new Error(`Unknown assistant method ${method}`);
  }
}
