import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as keychain from './secrets.js';

/**
 * Going live: puts a finished website or app online (Vercel, Netlify) and saves its code to GitHub.
 * Plain sites upload as they are. React, Vue, Angular, Svelte and other npm projects are built here
 * first (npm install, npm run build) and the built folder is uploaded, so every host gets plain files.
 * Nothing is published until the CEO clicks; tokens live in the Keychain.
 */

export const HOSTS = [
  {
    id: 'vercel', name: 'Vercel', kind: 'host', domain: 'vercel.app',
    tokenUrl: 'https://vercel.com/account/tokens',
    help: 'Click Create Token, give it any name, pick your account as the scope, and paste it here.',
  },
  {
    id: 'netlify', name: 'Netlify', kind: 'host', domain: 'netlify.app',
    tokenUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
    help: 'Click New access token, give it any name, and paste it here.',
  },
  {
    id: 'github', name: 'GitHub', kind: 'code', domain: 'github.com',
    tokenUrl: 'https://github.com/settings/tokens/new?scopes=repo&description=Mirage%20Labs',
    help: 'The link opens a token with the "repo" box already ticked. Click Generate token and paste it here. New repos are private.',
  },
];

const FRAMEWORKS = [
  ['next', 'Next.js'], ['@angular/core', 'Angular'], ['nuxt', 'Nuxt'], ['@sveltejs/kit', 'SvelteKit'], ['astro', 'Astro'],
  ['svelte', 'Svelte'], ['vue', 'Vue'], ['solid-js', 'Solid'], ['preact', 'Preact'], ['react', 'React'], ['vite', 'Vite'],
];
// Never part of the site or the saved code: the office's own notes and copies.
const OFFICE_DIRS = new Set(['node_modules', 'from-earlier-job', 'attachments', '.skills', '.drafts', '.git', '.next', '.angular', '.svelte-kit', '.nuxt', '.cache', 'code']);
const OFFICE_FILES = /^(blueprint\.json|BLUEPRINT\.md|ANSWER\.md|DOCUMENT\.md|TEAM-NOTES\.md|\.DS_Store)$/i;
const WEB_FILE = /\.(html?|css|m?js|json|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|txt|xml|webmanifest|mp4|webm|ogg|mp3|wav|pdf|wasm|glb|gltf)$/i;
const NOT_SITE_FILES = /^(package(-lock)?\.json|tsconfig.*\.json|jsconfig\.json|\.eslintrc.*|.*\.config\.(m?js|ts|json))$/i;
const MAX_FILES = 3000;
const MAX_BYTES = 200 * 1024 * 1024;

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/** What kind of project a folder holds, and whether it can go online. `dir` is where it starts, relative to the folder. */
export function inspectProject(folder) {
  const look = (rel) => {
    const dir = path.join(folder, rel);
    const pkg = readJson(path.join(dir, 'package.json'));
    if (pkg) {
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      const fw = FRAMEWORKS.find(([d]) => deps[d]);
      const label = fw ? `${fw[1]} app` : 'npm project';
      if (!pkg.scripts?.build) return { ok: false, kind: 'app', dir: rel, label, reason: 'It has no build script yet, so there is nothing to put online. Ask the team to add one.' };
      if (fw?.[0] === 'next') {
        const conf = ['next.config.js', 'next.config.mjs', 'next.config.ts'].map((n) => path.join(dir, n)).find((f) => fs.existsSync(f));
        if (!conf || !/output\s*:\s*['"]export['"]/.test(fs.readFileSync(conf, 'utf8'))) {
          return { ok: false, kind: 'app', dir: rel, label, reason: 'This Next.js app needs a server. Ask the team to set output: "export" in next.config so it can go online as a site.' };
        }
      }
      // Server-rendered frameworks still give a static folder when built for it; single-page apps need every path to open index.html.
      return { ok: true, kind: 'app', dir: rel, label, framework: fw?.[0] ?? null, spa: !['next', 'nuxt', '@sveltejs/kit', 'astro'].includes(fw?.[0]) };
    }
    if (fs.existsSync(path.join(dir, 'index.html'))) return { ok: true, kind: 'static', dir: rel, label: 'Website', framework: null, spa: false };
    return null;
  };
  if (!folder || !fs.existsSync(folder)) return { ok: false, kind: null, label: '', reason: 'The job folder is gone.' };
  const top = look('');
  if (top) return top;
  // A team sometimes builds the project in its own sub-folder (brewline-react/).
  const subs = fs.readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !OFFICE_DIRS.has(d.name))
    .map((d) => look(d.name))
    .filter(Boolean);
  if (subs.length === 1) return subs[0];
  return { ok: false, kind: null, label: '', reason: subs.length ? 'There is more than one project in this job.' : 'There is no website in this job.' };
}

/** Child-process environment without the office's own keys and tokens. */
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(k)) env[k] = v;
  return { ...env, NG_CLI_ANALYTICS: 'false', NEXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1', npm_config_fund: 'false', npm_config_audit: 'false' };
}

function run(cmd, args, cwd, { signal, timeoutMs = 10 * 60_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const take = (d) => {
      tail = (tail + d.toString()).slice(-6000);
      onLine?.(d.toString());
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const stop = () => child.kill('SIGTERM');
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (code === 0) resolve(tail);
      else reject(Object.assign(new Error(`${cmd} ${args.join(' ')} failed:\n${tail.trim().split('\n').slice(-25).join('\n')}`), { log: tail }));
    });
  });
}

/** Where a build put the finished site: the shallowest folder with an index.html under the usual output folders. */
export function findOutput(root) {
  for (const base of ['dist', 'build', 'out', '.output/public', 'www']) {
    const start = path.join(root, base);
    if (!fs.existsSync(start)) continue;
    let level = [start];
    for (let depth = 0; depth < 3 && level.length; depth++) {
      const hit = level.find((d) => fs.existsSync(path.join(d, 'index.html')));
      if (hit) return hit;
      level = level.flatMap((d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)));
    }
  }
  return null;
}

/** Installs and builds an npm project, and returns the folder with the built site. */
export async function buildProject(root, { signal, onStep = () => {} } = {}) {
  if (!fs.existsSync(path.join(root, 'node_modules'))) {
    onStep('Installing the app’s packages');
    await run('npm', fs.existsSync(path.join(root, 'package-lock.json')) ? ['ci', '--loglevel=error'] : ['install', '--loglevel=error'], root, { signal });
  }
  onStep('Building the app');
  await run('npm', ['run', 'build'], root, { signal });
  const out = findOutput(root);
  if (!out) throw new Error('The build finished but no index.html came out of it (looked in dist, build and out).');
  return out;
}

/**
 * The files to upload or save, with their hashes. `site`: only what a browser loads (for a plain site,
 * skipping the office's notes); `all`: everything in a build folder; `code`: the project's source.
 */
export function collectFiles(dir, mode = 'site') {
  const files = [];
  let bytes = 0;
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const name = e.name;
      const r = rel ? `${rel}/${name}` : name;
      const a = path.join(abs, name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (OFFICE_DIRS.has(name) || (name.startsWith('.') && name !== '.well-known')) continue;
        if (mode === 'code' && !rel && ['dist', 'build', 'out', 'coverage'].includes(name)) continue;
        walk(a, r);
        continue;
      }
      if (!e.isFile() || OFFICE_FILES.test(name)) continue;
      if (name.startsWith('.') && !(mode === 'code' && /^\.(gitignore|nvmrc|npmrc|editorconfig|prettierrc.*)$/.test(name))) continue;
      if (mode === 'site' && (!WEB_FILE.test(name) || NOT_SITE_FILES.test(name))) continue;
      const size = fs.statSync(a).size;
      bytes += size;
      if (files.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('This project is too big to upload from here (over 3,000 files or 200 MB).');
      const data = fs.readFileSync(a);
      files.push({ rel: r, abs: a, size, sha1: crypto.createHash('sha1').update(data).digest('hex') });
    }
  };
  walk(dir, '');
  return files;
}

/** A file made here rather than read from disk (an SPA redirect rule, a README). */
function virtualFile(rel, text) {
  const data = Buffer.from(text);
  return { rel, data, size: data.length, sha1: crypto.createHash('sha1').update(data).digest('hex') };
}

const contentOf = (f) => f.data ?? fs.readFileSync(f.abs);

/** A host-safe project name: lowercase letters, digits and dashes. */
export function siteName(text, suffix = crypto.randomBytes(2).toString('hex')) {
  const base = String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').filter(Boolean).slice(0, 4).join('-').slice(0, 40) || 'site';
  return suffix ? `${base}-${suffix}` : base;
}

class HostError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function call(fetchFn, url, token, { method = 'GET', json, body, headers = {} } = {}) {
  const res = await fetchFn(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(json) : body,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text.slice(0, 300) };
  }
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.message ?? (typeof data?.error === 'string' ? data.error : '') ?? '';
    throw new HostError(res.status === 401 || res.status === 403 ? `The token was refused (${res.status}). ${msg}`.trim() : `${res.status} ${msg || res.statusText}`.trim(), res.status);
  }
  return data;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Netlify: send the list of file hashes, upload only what Netlify doesn't already have, wait until it's live. */
export async function deployNetlify({ token, files, name, previous, fetch: fetchFn = fetch, pollMs = 2000, onStep = () => {} }) {
  const api = (p, opt) => call(fetchFn, `https://api.netlify.com/api/v1${p}`, token, opt);
  let site = null;
  if (previous?.siteId) site = await api(`/sites/${previous.siteId}`).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  for (let i = 0; !site && i < 4; i++) {
    site = await api('/sites', { method: 'POST', json: { name: i ? siteName(name) : name } }).catch((e) => (e.status === 422 ? null : Promise.reject(e)));
  }
  if (!site) throw new Error('Netlify would not create a site with that name.');
  const deploy = await api(`/sites/${site.id}/deploys`, { method: 'POST', json: { files: Object.fromEntries(files.map((f) => [`/${f.rel}`, f.sha1])) } });
  const needed = new Set(deploy.required ?? []);
  const todo = files.filter((f) => needed.delete(f.sha1));
  for (const [i, f] of todo.entries()) {
    onStep(`Uploading ${i + 1} of ${todo.length} files`);
    await api(`/deploys/${deploy.id}/files/${f.rel.split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT', body: contentOf(f), headers: { 'Content-Type': 'application/octet-stream' } });
  }
  onStep('Going live');
  let state = deploy;
  for (let i = 0; i < 90 && !['ready', 'error'].includes(state.state); i++) {
    await wait(pollMs);
    state = await api(`/deploys/${deploy.id}`);
  }
  if (state.state === 'error') throw new Error(`Netlify could not publish it: ${state.error_message ?? 'unknown error'}`);
  return { siteId: site.id, name: site.name, url: site.ssl_url || site.url || `https://${site.name}.netlify.app`, manageUrl: site.admin_url ?? null };
}

/** Vercel: upload each file by its hash, then make a production deployment that lists them, and wait until it's ready. */
export async function deployVercel({ token, files, name, previous, fetch: fetchFn = fetch, pollMs = 2000, onStep = () => {} }) {
  const api = (p, opt) => call(fetchFn, `https://api.vercel.com${p}`, token, opt);
  const unique = [...new Map(files.map((f) => [f.sha1, f])).values()];
  for (const [i, f] of unique.entries()) {
    onStep(`Uploading ${i + 1} of ${unique.length} files`);
    await api('/v2/files', { method: 'POST', body: contentOf(f), headers: { 'Content-Type': 'application/octet-stream', 'x-vercel-digest': f.sha1 } });
  }
  onStep('Going live');
  const project = previous?.siteId ?? name;
  let dep = await api('/v13/deployments?skipAutoDetectionConfirmation=1', {
    method: 'POST',
    json: {
      name: project,
      target: 'production',
      files: files.map((f) => ({ file: f.rel, sha: f.sha1, size: f.size })),
      projectSettings: { framework: null, buildCommand: null, installCommand: null, outputDirectory: null },
    },
  });
  for (let i = 0; i < 90 && !['READY', 'ERROR', 'CANCELED'].includes(dep.readyState); i++) {
    await wait(pollMs);
    dep = await api(`/v13/deployments/${dep.id}`);
  }
  if (dep.readyState !== 'READY') throw new Error(`Vercel could not publish it (${dep.readyState ?? 'no answer'}). ${dep.errorMessage ?? ''}`.trim());
  // The project's own address (name.vercel.app) is public; the per-deployment one may sit behind Vercel's login.
  const host = (dep.alias ?? []).find((a) => a.endsWith('.vercel.app') && !a.includes('-git-')) ?? dep.alias?.[0] ?? dep.url;
  return { siteId: dep.name ?? project, name: dep.name ?? project, url: `https://${host}`, manageUrl: `https://vercel.com/dashboard` };
}

/**
 * GitHub: a private repo (made once), then one commit that holds exactly these files. Uses the Git
 * data API, so no git command or credential helper is involved.
 */
export async function saveToGitHub({ token, files, name, description, previous, fetch: fetchFn = fetch, onStep = () => {} }) {
  const api = (p, opt) => call(fetchFn, `https://api.github.com${p}`, token, { ...opt, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...opt?.headers } });
  const me = await api('/user');
  let repo = null;
  if (previous?.repo) repo = await api(`/repos/${previous.repo}`).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  for (let i = 0; !repo && i < 4; i++) {
    repo = await api('/user/repos', { method: 'POST', json: { name: i ? siteName(name) : name, description: String(description ?? '').slice(0, 300), private: true, auto_init: true } })
      .catch((e) => (e.status === 422 ? null : Promise.reject(e)));
  }
  if (!repo) throw new Error('GitHub would not create a repo with that name.');
  const full = repo.full_name;
  const branch = repo.default_branch || 'main';
  // A brand-new repo can take a moment before its first commit shows up.
  let head = null;
  for (let i = 0; i < 6 && !head; i++) {
    head = await api(`/repos/${full}/git/ref/heads/${branch}`).catch((e) => (e.status === 404 || e.status === 409 ? null : Promise.reject(e)));
    if (!head) await wait(1000);
  }
  const tree = [];
  for (const [i, f] of files.entries()) {
    onStep(`Saving ${i + 1} of ${files.length} files`);
    const blob = await api(`/repos/${full}/git/blobs`, { method: 'POST', json: { content: contentOf(f).toString('base64'), encoding: 'base64' } });
    tree.push({ path: f.rel, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const made = await api(`/repos/${full}/git/trees`, { method: 'POST', json: { tree } });
  const commit = await api(`/repos/${full}/git/commits`, {
    method: 'POST',
    json: { message: previous?.repo ? 'Update from Mirage Labs' : 'First version from Mirage Labs', tree: made.sha, parents: head ? [head.object.sha] : [] },
  });
  if (head) await api(`/repos/${full}/git/refs/heads/${branch}`, { method: 'PATCH', json: { sha: commit.sha } });
  else await api(`/repos/${full}/git/refs`, { method: 'POST', json: { ref: `refs/heads/${branch}`, sha: commit.sha } });
  return { repo: full, url: repo.html_url ?? `https://github.com/${full}`, owner: me.login, private: repo.private !== false };
}

const WHO = {
  vercel: { url: 'https://api.vercel.com/v2/user', pick: (d) => d.user?.username ?? d.user?.email },
  netlify: { url: 'https://api.netlify.com/api/v1/user', pick: (d) => d.full_name || d.email || d.slug },
  github: { url: 'https://api.github.com/user', pick: (d) => d.login },
};

/** Hosting accounts (tokens in the Keychain, names in data/deploy.json) and the go-live actions. */
export class Deploys {
  constructor({ dataDir, fetch: fetchFn = (...a) => fetch(...a), fallbackToken = () => null }) {
    this.file = path.join(dataDir, 'deploy.json');
    this.fetch = fetchFn;
    this.fallbackToken = fallbackToken;
    this.meta = readJson(this.file) ?? { accounts: {} };
    this.meta.accounts ??= {};
  }

  persist() {
    fs.writeFileSync(this.file, JSON.stringify(this.meta, null, 2), { mode: 0o600 });
  }

  token(id) {
    const own = keychain.available ? keychain.getSecret(`deploy.${id}`) : this.meta.tokens?.[id];
    return own || this.fallbackToken(id) || null;
  }

  /** Checks a token with the host, then keeps it. An empty token disconnects. */
  async setToken(id, raw) {
    if (!HOSTS.some((h) => h.id === id)) throw new Error('No such service');
    const token = String(raw ?? '').trim();
    if (!token) {
      if (keychain.available) keychain.deleteSecret(`deploy.${id}`);
      if (this.meta.tokens) delete this.meta.tokens[id];
      delete this.meta.accounts[id];
      this.persist();
      return { ok: true };
    }
    if (/\s/.test(token) || token.length > 500) throw new Error('That does not look like a token');
    const who = await call(this.fetch, WHO[id].url, token, { headers: id === 'github' ? { Accept: 'application/vnd.github+json' } : {} })
      .catch((e) => Promise.reject(new Error(e.status === 401 || e.status === 403 ? `${HOSTS.find((h) => h.id === id).name} did not accept that token` : e.message)));
    if (keychain.available) keychain.setSecret(`deploy.${id}`, token);
    else (this.meta.tokens ??= {})[id] = token;
    this.meta.accounts[id] = { name: WHO[id].pick(who) ?? 'your account', at: Date.now() };
    this.persist();
    return { ok: true, account: this.meta.accounts[id].name };
  }

  publicState() {
    return {
      hosts: HOSTS.map((h) => ({
        ...h,
        connected: Boolean(this.meta.accounts[h.id]) || (h.id === 'github' && Boolean(this.fallbackToken('github'))),
        account: this.meta.accounts[h.id]?.name ?? (h.id === 'github' && this.fallbackToken('github') ? 'your GitHub connector' : null),
      })),
    };
  }

  /** Builds when needed and puts the site on `host`. Returns where it lives. */
  async goLive(host, { folder, project, name, previous, signal, onStep = () => {}, extras = [], transformIndex = null }) {
    const token = this.token(host);
    if (!token) throw new Error(`Connect ${HOSTS.find((h) => h.id === host)?.name ?? host} first`);
    const root = path.join(folder, project.dir ?? '');
    const siteDir = project.kind === 'app' ? await buildProject(root, { signal, onStep }) : root;
    onStep('Getting the files ready');
    const files = collectFiles(siteDir, project.kind === 'app' ? 'all' : 'site');
    if (!files.some((f) => f.rel === 'index.html')) throw new Error('There is no index.html to open the site with.');
    // Pages the office adds (the Office Replay), and a change to the front page (its badge).
    for (const x of extras) if (!files.some((f) => f.rel === x.rel)) files.push(virtualFile(x.rel, x.text));
    if (transformIndex) {
      const i = files.findIndex((f) => f.rel === 'index.html');
      files[i] = virtualFile('index.html', transformIndex(contentOf(files[i]).toString('utf8')));
    }
    if (project.spa) {
      if (host === 'netlify' && !files.some((f) => f.rel === '_redirects')) files.push(virtualFile('_redirects', '/*  /index.html  200\n'));
      if (host === 'vercel' && !files.some((f) => f.rel === 'vercel.json')) files.push(virtualFile('vercel.json', JSON.stringify({ rewrites: [{ source: '/(.*)', destination: '/index.html' }] })));
    }
    const deploy = host === 'netlify' ? deployNetlify : host === 'vercel' ? deployVercel : null;
    if (!deploy) throw new Error('That service can’t host sites');
    return { ...(await deploy({ token, files, name, previous, fetch: this.fetch, onStep })), files: files.length };
  }

  /** Puts a folder of plain files (a post's pictures) on a host, for a service that needs public links. */
  async hostFiles(host, { folder, name, previous, onStep = () => {} }) {
    const token = this.token(host);
    if (!token) throw new Error(`Connect ${HOSTS.find((h) => h.id === host)?.name ?? host} first`);
    const files = collectFiles(folder, 'all');
    const deploy = host === 'netlify' ? deployNetlify : host === 'vercel' ? deployVercel : null;
    if (!deploy) throw new Error('That service can’t host files');
    return deploy({ token, files, name, previous, fetch: this.fetch, onStep });
  }

  /** Saves the project's source code to a private GitHub repo (the same repo again for a follow-up). */
  async saveCode({ folder, project, name, description, liveUrl, previous, onStep = () => {} }) {
    const token = this.token('github');
    if (!token) throw new Error('Connect GitHub first');
    const root = path.join(folder, project.dir ?? '');
    const files = collectFiles(root, 'code');
    if (!files.some((f) => /^readme\.md$/i.test(f.rel))) {
      files.push(virtualFile('README.md', `# ${name}\n\n${description ? `${description}\n\n` : ''}${liveUrl ? `Live: ${liveUrl}\n\n` : ''}${project.kind === 'app' ? 'Run it with `npm install` then `npm run dev`. Build it with `npm run build`.\n\n' : 'Open index.html in a browser.\n\n'}Made with Mirage Labs.\n`));
    }
    if (project.kind === 'app' && !files.some((f) => f.rel === '.gitignore')) files.push(virtualFile('.gitignore', 'node_modules/\ndist/\nbuild/\nout/\n.env\n'));
    return { ...(await saveToGitHub({ token, files, name, description, previous, fetch: this.fetch, onStep })), files: files.length };
  }
}
