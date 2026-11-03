import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Developer edition: your Git projects. Each code job gets its own worktree on a new branch
 * (office/<job>), inside the job folder at ./code, so your own checkout is never touched.
 * Agents may edit files there but cannot commit, push or switch branches; you review the diff,
 * edit, run checks, and commit and push yourself from the Code screen.
 */
const run = promisify(execFile);
const MAX = 40 * 1024 * 1024;
const newId = () => crypto.randomBytes(4).toString('hex');

/** Git commands agents are never allowed to run. Reading (status, diff, log) stays allowed. */
export const AGENT_GIT_DENY = [
  'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(git merge:*)', 'Bash(git rebase:*)', 'Bash(git reset:*)',
  'Bash(git checkout:*)', 'Bash(git switch:*)', 'Bash(git branch:*)', 'Bash(git tag:*)', 'Bash(git worktree:*)',
  'Bash(git remote:*)', 'Bash(git config:*)', 'Bash(git stash:*)', 'Bash(git cherry-pick:*)', 'Bash(git revert:*)', 'Bash(git clean:*)',
  'Bash(gh:*)',
];

async function git(cwd, args, opts = {}) {
  const { stdout } = await run('git', args, { cwd, maxBuffer: MAX, timeout: opts.timeout ?? 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout;
}

const expand = (p) => (String(p).startsWith('~') ? path.join(process.env.HOME || '', String(p).slice(1)) : String(p));

/** A path inside the job's worktree, or an error. Never .git. */
function inside(root, rel) {
  const full = path.resolve(root, String(rel || ''));
  if (full !== root && !full.startsWith(root + path.sep)) throw Object.assign(new Error('That file is outside the project'), { status: 400 });
  if (full.split(path.sep).includes('.git')) throw Object.assign(new Error('Git internals cannot be edited here'), { status: 400 });
  return full;
}

/** GitHub web link to compare a pushed branch, when the remote is on GitHub. */
function compareUrl(remoteUrl, base, branch) {
  const m = String(remoteUrl).match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  return m ? `https://github.com/${m[1]}/${m[2]}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1` : null;
}

export class Repos {
  constructor({ dataDir, onChange, onActivity }) {
    this.file = path.join(dataDir, 'repos.json');
    this.dataDir = dataDir;
    this.onChange = onChange;
    this.onActivity = onActivity ?? (() => {});
    this.list = [];
    this.checks = new Map();
    try {
      this.list = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {}
  }

  persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify(this.list, null, 2), { mode: 0o600 });
    this.onChange?.();
  }

  get(id) {
    return this.list.find((r) => r.id === id) ?? null;
  }

  publicState() {
    return this.list;
  }

  async add({ path: p, checkCommand } = {}) {
    const dir = path.resolve(expand(p || ''));
    if (!p || !fs.existsSync(dir)) throw Object.assign(new Error('That folder does not exist'), { status: 400 });
    let root;
    try {
      root = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    } catch {
      throw Object.assign(new Error('That folder is not a Git repository. Run "git init" in it first.'), { status: 400 });
    }
    if (this.list.some((r) => r.path === root)) throw Object.assign(new Error('That project is already connected'), { status: 400 });
    const branch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'main')).trim();
    const remotes = (await git(root, ['remote']).catch(() => '')).split('\n').filter(Boolean);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0] ?? null;
    const remoteUrl = remote ? (await git(root, ['remote', 'get-url', remote]).catch(() => '')).trim() : '';
    const repo = {
      id: `repo_${newId()}`,
      name: path.basename(root),
      path: root,
      baseBranch: branch === 'HEAD' ? 'main' : branch,
      remote,
      remoteUrl,
      checkCommand: typeof checkCommand === 'string' && checkCommand.trim() ? checkCommand.trim().slice(0, 300) : guessCheck(root),
      addedAt: Date.now(),
    };
    this.list.push(repo);
    this.persist();
    return repo;
  }

  update(id, patch = {}) {
    const r = this.get(id);
    if (!r) throw Object.assign(new Error('No such project'), { status: 404 });
    if (typeof patch.checkCommand === 'string') r.checkCommand = patch.checkCommand.trim().slice(0, 300);
    if (typeof patch.baseBranch === 'string' && patch.baseBranch.trim()) r.baseBranch = patch.baseBranch.trim().slice(0, 120);
    this.persist();
    return r;
  }

  remove(id) {
    this.list = this.list.filter((r) => r.id !== id);
    this.persist();
    return { ok: true };
  }

  /** Makes the job's worktree at <job folder>/code on a fresh branch from the project's base branch. */
  async startJob(repoId, workspace, slug) {
    const repo = this.get(repoId);
    if (!repo) throw new Error('That project is no longer connected');
    const branch = `office/${slug.slice(0, 40).replace(/-+$/, '')}-${newId().slice(0, 4)}`;
    const dir = path.join(workspace, 'code');
    const baseSha = (await git(repo.path, ['rev-parse', repo.baseBranch])).trim();
    await git(repo.path, ['worktree', 'add', '-b', branch, dir, baseSha]);
    return { repoId: repo.id, name: repo.name, branch, base: repo.baseBranch, baseSha, dir, committed: null, pushed: null };
  }

  /** Everything the job changed against where it started, including new files. */
  async changes(job) {
    if (!job?.dir || !fs.existsSync(job.dir)) throw Object.assign(new Error('This job has no code checkout'), { status: 404 });
    await git(job.dir, ['add', '-A']);
    const names = (await git(job.dir, ['diff', '--cached', '--name-status', job.baseSha])).trim().split('\n').filter(Boolean);
    const nums = Object.fromEntries((await git(job.dir, ['diff', '--cached', '--numstat', job.baseSha])).trim().split('\n').filter(Boolean).map((l) => {
      const [a, d, ...f] = l.split('\t');
      return [f.join('\t'), { additions: Number(a) || 0, deletions: Number(d) || 0, binary: a === '-' }];
    }));
    const files = names.map((l) => {
      const [code, ...rest] = l.split('\t');
      const file = rest[rest.length - 1];
      return { path: file, status: code[0], ...(nums[file] ?? { additions: 0, deletions: 0 }) };
    });
    const diff = await git(job.dir, ['diff', '--cached', '--no-color', '-U3', job.baseSha]);
    const head = (await git(job.dir, ['rev-parse', 'HEAD'])).trim();
    return { branch: job.branch, base: job.base, files, diff: diff.length > 1_500_000 ? `${diff.slice(0, 1_500_000)}\n… diff cut off` : diff, ahead: head !== job.baseSha, committed: job.committed, pushed: job.pushed, check: this.checks.get(job.dir) ?? null };
  }

  readFile(job, rel) {
    const full = inside(job.dir, rel);
    if (!fs.existsSync(full)) return { path: rel, content: '', exists: false };
    const buf = fs.readFileSync(full);
    if (buf.length > 2_000_000) throw Object.assign(new Error('That file is too big to edit here'), { status: 400 });
    if (buf.includes(0)) throw Object.assign(new Error('That is a binary file'), { status: 400 });
    return { path: rel, content: buf.toString('utf8'), exists: true };
  }

  writeFile(job, rel, content) {
    const full = inside(job.dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, String(content ?? ''));
    this.onActivity('code', `You edited ${rel} on ${job.branch}`);
    return { ok: true };
  }

  async revertFile(job, rel) {
    inside(job.dir, rel);
    const existed = await git(job.dir, ['cat-file', '-e', `${job.baseSha}:${rel}`]).then(() => true, () => false);
    if (existed) await git(job.dir, ['checkout', job.baseSha, '--', rel]);
    else {
      await git(job.dir, ['rm', '-f', '--cached', '--ignore-unmatch', rel]).catch(() => {});
      fs.rmSync(inside(job.dir, rel), { force: true });
    }
    this.onActivity('code', `You reverted ${rel} on ${job.branch}`);
    return { ok: true };
  }

  /** Runs the project's check command (set by you, never by an agent) in the job's checkout. */
  runChecks(job, command) {
    const cmd = String(command || '').trim();
    if (!cmd) throw Object.assign(new Error('Set a check command for this project first, for example "npm test"'), { status: 400 });
    if (this.checks.get(job.dir)?.status === 'running') throw Object.assign(new Error('Checks are already running'), { status: 409 });
    const state = { command: cmd, status: 'running', output: '', code: null, startedAt: Date.now(), finishedAt: null };
    this.checks.set(job.dir, state);
    this.onChange?.();
    const child = spawn('/bin/zsh', ['-lc', cmd], { cwd: job.dir, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } });
    const add = (d) => {
      state.output = (state.output + d).slice(-60_000);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60 * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      state.code = code;
      state.status = code === 0 ? 'passed' : 'failed';
      state.finishedAt = Date.now();
      this.onActivity('code', `Checks ${state.status} on ${job.branch}: ${cmd}`);
      this.onChange?.();
    });
    return { ok: true };
  }

  async commit(job, message) {
    const msg = String(message || '').trim();
    if (!msg) throw Object.assign(new Error('Write a commit message'), { status: 400 });
    await git(job.dir, ['add', '-A']);
    const staged = (await git(job.dir, ['diff', '--cached', '--name-only'])).trim();
    if (!staged) throw Object.assign(new Error('There is nothing new to commit'), { status: 400 });
    try {
      await git(job.dir, ['commit', '-m', msg]);
    } catch (err) {
      throw Object.assign(new Error(`Git refused the commit: ${String(err.stderr || err.message).trim().slice(0, 300)}`), { status: 400 });
    }
    job.committed = { sha: (await git(job.dir, ['rev-parse', '--short', 'HEAD'])).trim(), message: msg, at: Date.now() };
    this.onActivity('code', `You committed ${job.committed.sha} on ${job.branch}: ${msg.split('\n')[0].slice(0, 100)}`);
    return job.committed;
  }

  async push(job) {
    const repo = this.get(job.repoId);
    if (!repo?.remote) throw Object.assign(new Error('This project has no remote to push to'), { status: 400 });
    if (!job.committed) throw Object.assign(new Error('Commit the changes before pushing'), { status: 400 });
    try {
      await git(job.dir, ['push', '-u', repo.remote, job.branch], { timeout: 120_000 });
    } catch (err) {
      throw Object.assign(new Error(`Push failed: ${String(err.stderr || err.message).trim().slice(0, 400)}`), { status: 400 });
    }
    job.pushed = { remote: repo.remote, at: Date.now(), compareUrl: compareUrl(repo.remoteUrl, job.base, job.branch) };
    this.onActivity('code', `You pushed ${job.branch} to ${repo.remote}`);
    return job.pushed;
  }

  async discard(job) {
    const repo = this.get(job.repoId);
    if (repo && fs.existsSync(job.dir)) await git(repo.path, ['worktree', 'remove', '--force', job.dir]).catch(() => {});
    if (repo && !job.pushed) await git(repo.path, ['branch', '-D', job.branch]).catch(() => {});
    this.onActivity('code', `You discarded ${job.branch}${job.pushed ? ' (the pushed branch stays on the remote)' : ''}`);
    job.discarded = Date.now();
    return { ok: true };
  }
}

function guessCheck(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (pkg.scripts?.test && !/no test specified/.test(pkg.scripts.test)) return 'npm test';
    if (pkg.scripts?.lint) return 'npm run lint';
  } catch {}
  if (fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'pytest.ini'))) return 'pytest -q';
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo test';
  if (fs.existsSync(path.join(root, 'go.mod'))) return 'go test ./...';
  return '';
}
