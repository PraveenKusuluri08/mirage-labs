import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_BIN, claudeEnv } from './claudeRunner.js';
import { CODEX_BIN, codexEnv } from './codexRunner.js';

/**
 * Each account is a separate Claude Code config directory, so every Claude
 * subscription you own can be signed in side by side. The "default" account
 * is whatever `claude` on this machine is already logged into.
 */
export class Accounts extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'accounts.json');
    this.list = [{ id: 'default', label: 'Default Claude login', provider: 'claude', configDir: null }];
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved) && saved.length) this.list = saved;
    } catch {}
    this.list = this.list.map((a) => ({ ...a, provider: a.provider === 'chatgpt' ? 'chatgpt' : 'claude' }));
    if (!this.list.some((a) => a.id === 'chatgpt')) {
      this.list.push({ id: 'chatgpt', label: 'ChatGPT subscription', provider: 'chatgpt', configDir: null });
      this.save();
    }
    this.status = {};
    this.logins = {};
    this.limits = {};
    this.rr = 0;
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.list, null, 2));
  }

  get(id) {
    return this.list.find((a) => a.id === id);
  }

  add(label, provider = 'claude') {
    const engine = provider === 'chatgpt' ? 'chatgpt' : 'claude';
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'account';
    let id = base;
    for (let i = 2; this.get(id); i++) id = `${base}-${i}`;
    const configDir = path.join(this.dataDir, engine === 'chatgpt' ? 'codex-accounts' : 'claude-accounts', id);
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const account = { id, label, provider: engine, configDir };
    this.list.push(account);
    this.save();
    this.emit('change');
    this.refresh(id);
    return account;
  }

  remove(id) {
    if (id === 'default' || id === 'chatgpt') throw new Error('That account cannot be removed');
    this.logins[id]?.child?.kill();
    this.list = this.list.filter((a) => a.id !== id);
    delete this.status[id];
    delete this.logins[id];
    this.save();
    this.emit('change');
  }

  refresh(id) {
    const account = this.get(id);
    if (!account) return Promise.resolve();
    if (account.provider === 'chatgpt') return this.refreshCodex(account);
    return new Promise((resolve) => {
      let out = '';
      const child = spawn(CLAUDE_BIN, ['auth', 'status'], { env: claudeEnv(account) });
      child.stdout.on('data', (d) => (out += d));
      child.on('error', (err) => {
        this.status[id] = { loggedIn: false, error: err.message, checkedAt: Date.now() };
        this.emit('change');
        resolve();
      });
      child.on('close', () => {
        try {
          const s = JSON.parse(out);
          this.status[id] = {
            loggedIn: Boolean(s.loggedIn),
            authMethod: s.authMethod,
            email: s.email ?? s.account?.email ?? s.emailAddress ?? null,
            subscription: s.subscriptionType ?? s.plan ?? null,
            checkedAt: Date.now(),
          };
        } catch {
          this.status[id] = { loggedIn: false, error: out.trim().slice(0, 300) || 'Could not read status', checkedAt: Date.now() };
        }
        this.emit('change');
        resolve();
      });
    });
  }

  refreshAll() {
    return Promise.all(this.list.map((a) => this.refresh(a.id)));
  }

  refreshCodex(account) {
    return new Promise((resolve) => {
      let out = '';
      let err = '';
      const child = spawn(CODEX_BIN, ['login', 'status'], { env: codexEnv(account) });
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => {
        this.status[account.id] = {
          loggedIn: false,
          error: e.code === 'ENOENT' ? 'Codex CLI is not installed. Run: npm i -g @openai/codex' : e.message,
          checkedAt: Date.now(),
        };
        this.emit('change');
        resolve();
      });
      child.on('close', (code) => {
        const text = `${out}\n${err}`.trim();
        this.status[account.id] = {
          loggedIn: code === 0,
          authMethod: /api key/i.test(text) ? 'api' : 'chatgpt',
          email: text.match(/[\w.+-]+@[\w.-]+/)?.[0] ?? null,
          subscription: code === 0 ? 'ChatGPT' : null,
          error: code === 0 ? undefined : (text.slice(0, 300) || 'Not signed in'),
          checkedAt: Date.now(),
        };
        this.emit('change');
        resolve();
      });
    });
  }

  startLogin(id) {
    const account = this.get(id);
    if (!account) throw new Error('Unknown account');
    if (account.provider === 'chatgpt') return this.startCodexLogin(account);
    this.logins[id]?.child?.kill();
    const session = { output: '', running: true, child: null };
    this.logins[id] = session;
    const child = spawn(CLAUDE_BIN, ['auth', 'login', '--claudeai'], { env: claudeEnv(account) });
    session.child = child;
    const append = (d) => {
      session.output = (session.output + d.toString()).slice(-6000);
      this.emit('change');
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (err) => append(`\n${err.message}\n`));
    child.on('close', (code) => {
      session.running = false;
      session.output += `\n[login process exited with code ${code}]`;
      this.refresh(id);
    });
    this.emit('change');
  }

  startCodexLogin(account) {
    this.logins[account.id]?.child?.kill();
    const session = { output: '', running: true, child: null };
    this.logins[account.id] = session;
    const child = spawn(CODEX_BIN, ['login'], { env: codexEnv(account) });
    session.child = child;
    const append = (d) => {
      session.output = (session.output + d.toString()).slice(-6000);
      this.emit('change');
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (err) => append(err.code === 'ENOENT' ? '\nCodex CLI is not installed. Run: npm i -g @openai/codex\n' : `\n${err.message}\n`));
    child.on('close', (code) => {
      session.running = false;
      session.output += `\n[login process exited with code ${code}]`;
      this.refresh(account.id);
    });
    this.emit('change');
  }

  sendLoginInput(id, text) {
    const session = this.logins[id];
    if (!session?.running) throw new Error('No login in progress');
    session.child.stdin.write(`${text}\n`);
  }

  markLimited(id, message) {
    this.limits[id] = { message, at: Date.now() };
    this.emit('change');
  }

  clearLimited(id) {
    if (!this.limits[id]) return;
    delete this.limits[id];
    this.emit('change');
  }

  isLimited(id) {
    const l = this.limits[id];
    return Boolean(l && Date.now() - l.at < 20 * 60 * 1000);
  }

  /** Account to use for the next Claude call; `exclude` skips accounts that already failed this call. */
  pick(settings, exclude = []) {
    const provider = settings.provider === 'chatgpt' ? 'chatgpt' : 'claude';
    const pool = this.list.filter((a) => a.provider === provider);
    if (settings.accountMode === 'rotate') {
      const ready = pool.filter((a) => this.status[a.id]?.loggedIn && !exclude.includes(a.id) && !this.isLimited(a.id));
      if (ready.length) return ready[this.rr++ % ready.length];
      if (exclude.length) return null;
    }
    if (exclude.length) return null;
    const chosen = this.get(settings.accountId);
    if (chosen?.provider === provider) return chosen;
    return pool[0] ?? chosen ?? this.list[0];
  }

  publicList() {
    return this.list.map((a) => ({
      id: a.id,
      label: a.label,
      provider: a.provider,
      configDir: a.configDir,
      status: this.status[a.id] ?? null,
      limit: this.isLimited(a.id) ? this.limits[a.id].message : null,
      login: this.logins[a.id] ? { output: this.logins[a.id].output, running: this.logins[a.id].running } : null,
      loginCommand: a.provider === 'chatgpt'
        ? (a.configDir ? `CODEX_HOME="${a.configDir}" ${CODEX_BIN} login` : `${CODEX_BIN} login`)
        : (a.configDir ? `CLAUDE_CONFIG_DIR="${a.configDir}" ${CLAUDE_BIN} auth login` : `${CLAUDE_BIN} auth login`),
    }));
  }
}
