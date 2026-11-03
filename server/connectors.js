import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTools } from './mcpClient.js';
import * as keychain from './secrets.js';
import { OAuth, expiresSoon } from './oauth.js';

const PROXY_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp', 'connector-proxy.js');

/**
 * Connectors are MCP servers the agents can use, set up the way Claude's connectors are:
 * pick one from the catalog (or add a custom one), fill in its token or folder, test it to see its tools,
 * then Maya can hand it to a squad. Each task gets an --mcp-config with just the connectors its squad needs.
 */

function driveFolder() {
  const root = path.join(os.homedir(), 'Library', 'CloudStorage');
  try {
    const g = fs.readdirSync(root).find((d) => d.startsWith('GoogleDrive-'));
    if (g) {
      const mine = path.join(root, g, 'My Drive');
      return fs.existsSync(mine) ? mine : path.join(root, g);
    }
  } catch {}
  return '';
}

/** Apps you connect by signing in, like Claude's connectors. Each one is the app's own hosted MCP server. */
const signIn = (id, name, icon, color, url, tagline, category, forEd, readOnly = false) => ({
  id, name, icon, color, url, tagline, category, for: forEd, readOnly,
  auth: 'oauth', transport: 'http', description: tagline,
  fields: [{ key: 'grant', label: 'Sign-in', kind: 'secret', hidden: true }],
});

export const CATALOG = [
  signIn('zapier-oauth', 'Zapier', '⚡', '#ff4f00', 'https://mcp.zapier.com/api/mcp/mcp', 'Instagram, LinkedIn, Gmail, Google Sheets, Calendar and 8,000 more apps through your Zapier account.', 'Popular', ['marketing', 'assistant']),
  signIn('notion', 'Notion', '📝', '#191919', 'https://mcp.notion.com/mcp', 'Search, read and write your Notion pages and databases.', 'Popular', ['marketing', 'developer', 'assistant']),
  signIn('canva', 'Canva', '🎨', '#00c4cc', 'https://mcp.canva.com/mcp', 'Find, create and edit your Canva designs.', 'Marketing & content', ['marketing']),
  signIn('webflow', 'Webflow', '🌐', '#4353ff', 'https://mcp.webflow.com/mcp', 'Read and update your Webflow sites and CMS.', 'Marketing & content', ['marketing', 'developer']),
  signIn('wix', 'Wix', '🧱', '#116dff', 'https://mcp.wix.com/mcp', 'Manage your Wix site, store and bookings.', 'Marketing & content', ['marketing']),
  signIn('intercom', 'Intercom', '💬', '#1f8ded', 'https://mcp.intercom.com/mcp', 'Read customer conversations and contacts.', 'Marketing & content', ['marketing', 'assistant'], true),
  signIn('atlassian', 'Jira & Confluence', '🔷', '#0052cc', 'https://mcp.atlassian.com/v1/mcp', 'Work with Jira issues and Confluence pages.', 'Work & projects', ['developer', 'assistant']),
  signIn('linear', 'Linear', '◆', '#5e6ad2', 'https://mcp.linear.app/mcp', 'Find, create and update Linear issues and projects.', 'Work & projects', ['developer']),
  signIn('monday', 'monday.com', '📊', '#ff3d57', 'https://mcp.monday.com/mcp', 'Read and update your boards and items.', 'Work & projects', ['marketing', 'assistant']),
  signIn('clickup', 'ClickUp', '✅', '#7b68ee', 'https://mcp.clickup.com/mcp', 'Tasks, docs and lists in ClickUp.', 'Work & projects', ['assistant', 'developer']),
  signIn('airtable', 'Airtable', '🗃️', '#fcb400', 'https://mcp.airtable.com/mcp', 'Read and update your Airtable bases.', 'Work & projects', ['marketing', 'assistant']),
  signIn('sentry', 'Sentry', '🛰️', '#362d59', 'https://mcp.sentry.dev/mcp', 'See errors and issues from your apps.', 'Developer', ['developer'], true),
  signIn('vercel', 'Vercel', '▲', '#000000', 'https://mcp.vercel.com', 'Your projects, deployments and logs.', 'Developer', ['developer'], true),
  signIn('supabase', 'Supabase', '⚡', '#3ecf8e', 'https://mcp.supabase.com/mcp', 'Your Supabase projects and databases.', 'Developer', ['developer'], true),
  signIn('cloudflare', 'Cloudflare', '☁️', '#f38020', 'https://mcp.cloudflare.com/mcp', 'Docs and settings for your Cloudflare account.', 'Developer', ['developer'], true),
  signIn('huggingface', 'Hugging Face', '🤗', '#ffd21e', 'https://huggingface.co/mcp', 'Search models, datasets and Spaces.', 'Developer', ['developer'], true),
  {
    id: 'drive', name: 'Google Drive', icon: '📁', color: '#1fa463', for: ['marketing', 'assistant'], category: 'Popular',
    description: 'Reads the Google Drive folder synced to this Mac (Google Drive for desktop). Good for reference files, brand kits, past posts.',
    transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '{folder}'], readOnly: true,
    fields: [{ key: 'folder', label: 'Drive folder on this Mac', kind: 'path', placeholder: '~/Library/CloudStorage/GoogleDrive-…/My Drive', default: driveFolder }],
  },
  {
    id: 'folder', name: 'A folder on this Mac', icon: '🗂️', color: '#0ea5e9', for: ['developer', 'marketing'], category: 'Popular',
    description: 'Any folder on this Mac (Dropbox, iCloud, a project). Agents read files from it.',
    transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '{folder}'], readOnly: true,
    fields: [{ key: 'folder', label: 'Folder', kind: 'path', placeholder: '~/Documents/References' }],
  },
  {
    id: 'zapier', name: 'Zapier (server URL)', shortName: 'Zapier', icon: '⚡', color: '#f97316', advanced: true,
    description: 'Zapier MCP exposes actions for thousands of apps, including Instagram for Business, LinkedIn, Google Sheets and Calendar. Create a server at mcp.zapier.com, pick the actions, and paste its URL.',
    transport: 'http', url: '{url}', headers: { Authorization: 'Bearer {token}' }, readOnly: false,
    fields: [
      { key: 'url', label: 'Server URL (Connect tab)', kind: 'secret', placeholder: 'https://mcp.zapier.com/api/mcp/s/…/mcp' },
      { key: 'token', label: 'API key / token, only if Zapier shows one separately', kind: 'secret', placeholder: 'optional' },
    ],
  },
  {
    id: 'github', name: 'GitHub', icon: '🐙', color: '#24292f', for: ['developer'], category: 'Developer', tokenHelp: 'https://github.com/settings/personal-access-tokens/new',
    description: 'Repos, issues and pull requests. GitHub does not allow sign-in for outside apps yet, so paste a personal access token.',
    transport: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer {token}' }, readOnly: false,
    fields: [{ key: 'token', label: 'Personal access token', kind: 'secret', placeholder: 'github_pat_…' }],
  },
  {
    id: 'notion-token', name: 'Notion (integration secret)', icon: '📝', color: '#e5e7eb', advanced: true,
    description: 'Search and read Notion pages and databases. Create an internal integration, share pages with it, and paste its secret.',
    transport: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], env: { NOTION_TOKEN: '{token}' }, readOnly: false,
    fields: [{ key: 'token', label: 'Integration secret', kind: 'secret', placeholder: 'ntn_…' }],
  },
  {
    id: 'slack', name: 'Slack', icon: '💬', color: '#4a154b', for: ['developer'], category: 'Work & projects', tokenHelp: 'https://api.slack.com/apps',
    description: 'Read channels and post messages with a Slack bot token.',
    transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-slack'], env: { SLACK_BOT_TOKEN: '{token}', SLACK_TEAM_ID: '{team}' }, readOnly: false,
    fields: [{ key: 'token', label: 'Bot token', kind: 'secret', placeholder: 'xoxb-…' }, { key: 'team', label: 'Team ID', kind: 'text', placeholder: 'T0123…' }],
  },
  {
    id: 'brave', name: 'Brave Search', icon: '🦁', color: '#fb542b', for: ['assistant', 'marketing'], category: 'Popular', tokenHelp: 'https://brave.com/search/api/',
    description: 'Extra web and news search with a Brave Search API key.',
    transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-brave-search'], env: { BRAVE_API_KEY: '{key}' }, readOnly: true,
    fields: [{ key: 'key', label: 'API key', kind: 'secret', placeholder: 'BSA…' }],
  },
  {
    id: 'custom-remote', name: 'Any app by its MCP link', icon: '🌐', color: '#64748b', advanced: true,
    description: 'Any MCP server reachable by URL (streamable HTTP or SSE), with optional headers such as Authorization.',
    transport: 'http', url: '{url}', custom: true, readOnly: false,
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'My connector' },
      { key: 'about', label: 'What is it for? (helps Maya pick it)', kind: 'text', placeholder: 'e.g. my Instagram account: post, schedule, read insights' },
      { key: 'url', label: 'Server URL', kind: 'text', placeholder: 'https://example.com/mcp' },
      { key: 'headers', label: 'Headers, only if the app gave you a key (one per line, Key: value). Leave empty to sign in instead.', kind: 'secretLines', placeholder: 'Authorization: Bearer …' },
      { key: 'grant', label: 'Sign-in', kind: 'secret', hidden: true },
    ],
  },
  {
    id: 'custom-local', name: 'A server that runs on this Mac', icon: '🧩', color: '#64748b', advanced: true,
    description: 'Runs an MCP server on this Mac with a command, e.g. npx -y some-mcp-server.',
    transport: 'stdio', custom: true, readOnly: false,
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'My connector' },
      { key: 'about', label: 'What is it for? (helps Maya pick it)', kind: 'text', placeholder: 'e.g. my Instagram account: post, schedule, read insights' },
      { key: 'command', label: 'Command', kind: 'text', placeholder: 'npx -y @scope/server-name --flag' },
      { key: 'env', label: 'Environment (one per line, KEY=value)', kind: 'secretLines', placeholder: 'API_KEY=…' },
    ],
  },
];

const READ_RE = /(^|_)(read|list|search|get|find|fetch|query|view|show|describe|directory|tree|info|stat)/i;
/** A tool that only reads (list, search, get…). Anything else counts as a write and needs your OK. */
export const isReadTool = (name) => READ_RE.test(String(name));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'connector';
const expandHome = (p) => (p?.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const mask = (v) => (v ? `••••${String(v).slice(-4)}` : '');

function splitCommand(line) {
  const out = [];
  for (const m of String(line).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function parseLines(text, sep) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (k) out[k] = line.slice(i + 1).trim();
  }
  return out;
}

export class Connectors {
  constructor({ dataDir, onChange, redirectUri }) {
    this.dataDir = dataDir;
    this.oauth = new OAuth({ redirectUri });
    this.file = path.join(dataDir, 'connectors.json');
    this.onChange = onChange;
    this.list = [];
    try {
      this.list = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {}
    for (const c of this.list) if (c.status?.state === 'testing') c.status.state = 'untested';
    // Secrets live in the Keychain; the file only holds a marker. Older files with plain secrets move over now.
    this.written = new Map();
    let plain = false;
    for (const c of this.list) {
      for (const key of this.secretKeys(c)) {
        const v = c.values?.[key];
        if (v === keychain.MARK) {
          c.values[key] = keychain.getSecret(`${c.id}.${key}`) ?? '';
          this.written.set(`${c.id}.${key}`, c.values[key]);
        } else if (v) plain = true;
      }
    }
    if (plain && keychain.available) this.persist();
    // Apps change what they offer (e.g. you add a LinkedIn action in Zapier), so re-read every
    // connector's tool list shortly after start and then every 30 minutes.
    const refresh = () => this.refreshAll().catch(() => {});
    setTimeout(refresh, 4000).unref?.();
    setInterval(refresh, 30 * 60 * 1000).unref?.();
    // Signed-in apps hand out short-lived tokens; renew them before an agent needs one.
    setInterval(() => this.renewAll().catch(() => {}), 5 * 60 * 1000).unref?.();
  }

  grantOf(c) {
    try {
      return c.values?.grant ? JSON.parse(c.values.grant) : null;
    } catch {
      return null;
    }
  }

  /** Renews a connector's sign-in when it is about to run out. Returns false when it needs a new sign-in. */
  async fresh(c, within) {
    const grant = this.grantOf(c);
    if (!grant || !expiresSoon(grant, within)) return true;
    try {
      c.values.grant = JSON.stringify(await this.oauth.refresh(grant));
      this.persist();
      return true;
    } catch (err) {
      c.status = { ...(c.status ?? {}), state: 'signin', error: err.message.slice(0, 300) };
      this.persist();
      return false;
    }
  }

  async renewAll() {
    for (const c of this.list) if (c.enabled && this.grantOf(c)) await this.fresh(c, 15 * 60 * 1000);
  }

  /** The URL of the app's sign-in page for this connector. */
  async signIn(id) {
    const c = this.get(id);
    if (!c) throw new Error('No such connector');
    const cat = CATALOG.find((x) => x.id === c.catalogId);
    const url = cat?.auth === 'oauth' ? cat.url : cat?.id === 'custom-remote' ? c.values?.url : null;
    if (!url) throw new Error('This app connects with a token, not a sign-in');
    const old = this.grantOf(c);
    return { url: await this.oauth.start(id, url, old ? { clientId: old.clientId, clientSecret: old.clientSecret } : {}).catch(async (err) => {
      // A client id the app has forgotten: register again.
      if (old) return this.oauth.start(id, url);
      throw err;
    }) };
  }

  /** Adds a sign-in app and returns the page to sign in on. */
  async connect(catalogId, body = {}) {
    const cat = CATALOG.find((c) => c.id === catalogId);
    if (cat?.auth !== 'oauth') return this.add({ catalogId, values: body.values, readOnly: body.readOnly });
    const existing = this.list.find((c) => c.catalogId === catalogId);
    const id = existing?.id ?? this.add({ catalogId }).id;
    return { id, ...(await this.signIn(id)) };
  }

  /** The browser came back from the app with a code. */
  async completeSignIn(query) {
    const { connectorId, grant } = await this.oauth.finish(query);
    const c = this.get(connectorId);
    if (!c) throw new Error('That app was removed while you were signing in');
    c.values.grant = JSON.stringify(grant);
    c.enabled = true;
    this.persist();
    await this.test(connectorId).catch(() => {});
    return c;
  }

  async refreshAll() {
    for (const c of this.enabled()) {
      if (c.status?.state === 'testing') continue;
      await this.test(c.id).catch(() => {});
    }
  }

  /** The fields of a connector that hold tokens, URLs with keys in them, or header and env secrets. */
  secretKeys(c) {
    const cat = CATALOG.find((x) => x.id === c.catalogId);
    return (cat?.fields ?? []).filter((f) => f.kind === 'secret' || f.kind === 'secretLines').map((f) => f.key);
  }

  persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const out = this.list.map((c) => {
      if (!keychain.available) return c;
      const values = { ...c.values };
      for (const key of this.secretKeys(c)) {
        const v = values[key];
        if (!v) continue;
        const acct = `${c.id}.${key}`;
        if (this.written.get(acct) !== v) {
          keychain.setSecret(acct, v);
          this.written.set(acct, v);
        }
        values[key] = keychain.MARK;
      }
      return { ...c, values };
    });
    fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 });
    this.onChange?.();
  }

  get(id) {
    return this.list.find((c) => c.id === id);
  }

  enabled() {
    return this.list.filter((c) => c.enabled);
  }

  /** Catalog + connected list without secrets. */
  publicState() {
    return {
      catalog: CATALOG.map((c) => ({
        id: c.id, name: c.name, icon: c.icon, color: c.color, description: c.description, transport: c.transport, custom: Boolean(c.custom), readOnly: c.readOnly, for: c.for ?? [],
        auth: c.auth ?? 'token', category: c.category ?? (c.advanced ? 'Advanced' : 'More'), advanced: Boolean(c.advanced), tokenHelp: c.tokenHelp ?? null,
        fields: c.fields.filter((f) => !f.hidden).map((f) => ({ key: f.key, label: f.label, kind: f.kind, placeholder: f.placeholder, default: typeof f.default === 'function' ? f.default() : f.default ?? '' })),
      })),
      connected: this.list.map((c) => {
        const cat = CATALOG.find((x) => x.id === c.catalogId);
        const values = {};
        for (const f of cat?.fields ?? []) {
          if (f.hidden) continue;
          const v = c.values?.[f.key] ?? '';
          values[f.key] = f.kind === 'secret' ? mask(v) : f.kind === 'secretLines' ? String(v).split('\n').map((l) => l.replace(/([:=]\s*).+$/, (_, p) => `${p}••••`)).join('\n') : v;
        }
        return { id: c.id, catalogId: c.catalogId, auth: cat?.auth === 'oauth' || this.grantOf(c) ? 'oauth' : 'token', signedIn: Boolean(this.grantOf(c)), name: cat?.custom ? c.name : cat?.shortName ?? c.name.replace(/\s*\(.*\)$/, ''), icon: c.icon, color: c.color, enabled: c.enabled, readOnly: c.readOnly, values, status: c.status ?? { state: 'untested' }, addedAt: c.addedAt };
      }),
    };
  }

  add({ catalogId, values = {}, readOnly }) {
    const cat = CATALOG.find((c) => c.id === catalogId);
    if (!cat) throw new Error('Unknown connector');
    const clean = {};
    for (const f of cat.fields) clean[f.key] = typeof values[f.key] === 'string' ? values[f.key].trim().slice(0, 4000) : (typeof f.default === 'function' ? f.default() : '');
    for (const f of cat.fields) if (!clean[f.key] && !f.hidden && !['headers', 'env', 'team', 'about'].includes(f.key) && !(cat.id === 'zapier' && f.key === 'token')) throw new Error(`${f.label} is required`);
    const name = cat.custom ? clean.name || cat.name : cat.name;
    let id = slug(cat.custom ? name : cat.id);
    for (let n = 2; this.get(id); n++) id = `${slug(cat.custom ? name : cat.id)}-${n}`;
    const conn = {
      id, catalogId, name, icon: cat.icon, color: cat.color, enabled: true,
      readOnly: typeof readOnly === 'boolean' ? readOnly : cat.readOnly,
      values: clean, status: { state: cat.auth === 'oauth' ? 'signin' : 'untested' }, addedAt: Date.now(),
    };
    this.list.push(conn);
    this.persist();
    if (cat.auth !== 'oauth') this.test(id).catch(() => {});
    return { id };
  }

  update(id, patch = {}) {
    const c = this.get(id);
    if (!c) throw new Error('No such connector');
    const cat = CATALOG.find((x) => x.id === c.catalogId);
    if (typeof patch.enabled === 'boolean') c.enabled = patch.enabled;
    if (typeof patch.readOnly === 'boolean') c.readOnly = patch.readOnly;
    let retest = false;
    if (patch.values && typeof patch.values === 'object') {
      for (const f of cat?.fields ?? []) {
        const v = patch.values[f.key];
        if (f.hidden || typeof v !== 'string' || v.includes('••••')) continue; // masked value sent back unchanged
        c.values[f.key] = v.trim().slice(0, 4000);
        retest = true;
      }
      if (cat?.custom && c.values.name) c.name = c.values.name;
    }
    this.persist();
    if (retest) this.test(id).catch(() => {});
    return { ok: true };
  }

  remove(id) {
    const gone = this.get(id);
    if (gone) for (const key of this.secretKeys(gone)) {
      keychain.deleteSecret(`${gone.id}.${key}`);
      this.written.delete(`${gone.id}.${key}`);
    }
    this.list = this.list.filter((c) => c.id !== id);
    this.persist();
    return { ok: true };
  }

  /** The MCP server entry for --mcp-config. */
  serverConfig(c) {
    const cat = CATALOG.find((x) => x.id === c.catalogId);
    if (!cat) return null;
    const v = c.values ?? {};
    const fill = (s) => String(s).replace(/\{(\w+)\}/g, (_, k) => (k === 'folder' ? expandHome(v[k] || '') : v[k] ?? ''));
    if (cat.id === 'custom-local') {
      const [command, ...args] = splitCommand(v.command);
      return { type: 'stdio', command, args, env: parseLines(v.env, '=') };
    }
    const grant = this.grantOf(c);
    const bearer = grant?.accessToken ? { Authorization: `Bearer ${grant.accessToken}` } : {};
    if (cat.id === 'custom-remote') return { type: 'http', url: v.url, headers: { ...bearer, ...parseLines(v.headers, ':') } };
    if (cat.auth === 'oauth') return { type: 'http', url: cat.url, headers: bearer };
    if (cat.transport === 'http' || cat.transport === 'sse') {
      // Optional fields leave a header empty ("Bearer "); drop those rather than sending them.
      const headers = Object.entries(cat.headers ?? {}).map(([k, val]) => [k, fill(val).trim()]).filter(([, val]) => val && val !== 'Bearer');
      return { type: cat.transport, url: fill(cat.url), headers: Object.fromEntries(headers) };
    }
    return {
      type: 'stdio',
      command: cat.command,
      args: (cat.args ?? []).map(fill),
      env: Object.fromEntries(Object.entries(cat.env ?? {}).map(([k, val]) => [k, fill(val)]).filter(([, val]) => val)),
    };
  }

  async test(id) {
    const c = this.get(id);
    if (!c) throw new Error('No such connector');
    const cat = CATALOG.find((x) => x.id === c.catalogId);
    if (cat?.auth === 'oauth' && !this.grantOf(c)) {
      c.status = { state: 'signin', tools: [], error: null };
      this.persist();
      return c.status;
    }
    if (!(await this.fresh(c))) return c.status;
    c.status = { ...(c.status ?? {}), state: 'testing', error: null };
    this.onChange?.();
    try {
      const res = await listTools(this.serverConfig(c));
      c.status = { state: 'ok', tools: res.tools, error: null, checkedAt: Date.now() };
    } catch (err) {
      const refused = /refused the credentials \(401\)/.test(err.message);
      const canSignIn = cat?.auth === 'oauth' || (cat?.id === 'custom-remote' && !parseLines(c.values?.headers, ':').Authorization);
      c.status = refused && canSignIn
        ? { state: 'signin', tools: c.status?.tools ?? [], error: this.grantOf(c) ? 'Signed out. Click Reconnect to sign in again.' : null, checkedAt: Date.now() }
        : { state: 'error', tools: c.status?.tools ?? [], error: err.message.slice(0, 400), checkedAt: Date.now() };
    }
    this.persist();
    return c.status;
  }

  /** Tool permissions for a connector: the whole server, or only its read-style tools. */
  allowFor(c) {
    if (!c.readOnly) return [`mcp__${c.id}`];
    const tools = (c.status?.tools ?? []).filter((t) => READ_RE.test(t.name));
    return tools.map((t) => `mcp__${c.id}__${t.name}`);
  }

  /** Short list for the planner prompt. */
  describeForPlanner() {
    return this.enabled().map((c) => {
      const cat = CATALOG.find((x) => x.id === c.catalogId);
      const tools = (c.status?.tools ?? []).slice(0, 8).map((t) => t.name).join(', ');
      return `- ${c.id} — ${c.name}${c.readOnly ? ' (read only)' : ''}: ${c.values?.about || cat?.description || ''}${tools ? ` Tools: ${tools}.` : ''}`;
    }).join('\n');
  }

  /** Enabled connectors whose name, purpose or tools are named in the request (e.g. "linkedin" → Zapier). */
  mentionedIn(text) {
    const words = new Set(String(text).toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []);
    const generic = new Set(['custom', 'connector', 'remote', 'local', 'server', 'mcp', 'sheets', 'search', 'files', 'file', 'read', 'list', 'get', 'the', 'and', 'for', 'url', 'configuration']);
    return this.enabled().filter((c) => {
      const cat = CATALOG.find((x) => x.id === c.catalogId);
      const hay = `${c.name} ${c.values?.about ?? ''} ${cat?.custom ? '' : cat?.id ?? ''} ${(c.status?.tools ?? []).map((t) => t.name).join(' ')}`.toLowerCase();
      return [...new Set(hay.match(/[a-z][a-z0-9]{2,}/g) ?? [])].some((w) => !generic.has(w) && words.has(w));
    }).map((c) => c.id);
  }

  /**
   * mcpServers + allowed tools for the given connector ids (only enabled ones).
   * With `proxy`, every connector runs behind the approval proxy: reads pass, writes wait for the CEO.
   */
  resolve(ids = [], proxy = null) {
    const servers = {};
    const allow = [];
    const used = [];
    for (const id of ids) {
      const c = this.get(id);
      if (!c?.enabled) continue;
      const cfg = this.serverConfig(c);
      if (!cfg) continue;
      if (proxy) {
        servers[c.id] = {
          type: 'stdio',
          command: process.execPath,
          args: [PROXY_PATH],
          env: {
            OFFICE_ASSISTANT_URL: proxy.url,
            OFFICE_ASSISTANT_TOKEN: proxy.token,
            OFFICE_ASSISTANT_AGENT: proxy.agentId,
            OFFICE_CONNECTOR: JSON.stringify({ id: c.id, name: c.name, readOnly: c.readOnly }),
            OFFICE_UPSTREAM: JSON.stringify(cfg),
          },
        };
        allow.push(`mcp__${c.id}`);
      } else {
        const perms = this.allowFor(c);
        if (!perms.length) continue;
        servers[c.id] = cfg;
        allow.push(...perms);
      }
      used.push(c.id);
    }
    return { servers, allow, used };
  }

}
