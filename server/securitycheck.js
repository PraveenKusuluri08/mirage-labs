import fs from 'node:fs';
import { collectFiles } from './deploy.js';

/**
 * The security half of "Before it goes live": reads every file that would be published and looks for
 * what should never reach a visitor's browser. Secret keys pasted into the code, forms and scripts that
 * travel over plain http, and outside scripts loaded with no integrity check. Nothing is sent anywhere.
 * Files the host never receives (.env, dotfiles, source maps, backups) are already left out by deploy.
 */

const TEXT = /\.(html?|m?js|json|css|svg|txt|xml|webmanifest)$/i;
const MAX_SCAN = 4 * 1024 * 1024;

/** Keys that must stay on a server. `public: true` marks keys made to be in a page, which only need limits set. */
const SECRETS = [
  { name: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'OpenAI API key', re: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g },
  { name: 'Stripe secret key', re: /\b[sr]k_live_[A-Za-z0-9]{16,}/g },
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
  { name: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g },
  { name: 'Resend key', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g },
  { name: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { name: 'Supabase service key', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g, test: (m) => jwtRole(m) === 'service_role' },
  { name: 'Database address with a password', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/"'`]+:[^\s@/"'`]{3,}@[^\s"'`]+/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, public: true },
];

function jwtRole(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).role ?? null;
  } catch {
    return null;
  }
}

/** Enough of a key to find it, not enough to use it. */
export const mask = (s) => (s.length <= 10 ? '••••' : `${s.slice(0, 6)}…${s.slice(-2)}`);

/** Every secret in one file's text: [{ name, sample, line, public }]. Pure, for tests. */
export function findSecrets(text) {
  const out = [];
  for (const s of SECRETS) {
    for (const m of text.matchAll(s.re)) {
      if (s.test && !s.test(m[0])) continue;
      if (/example|your[_-]?key|xxxx|placeholder|<[A-Z_]+>/i.test(text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20))) continue;
      out.push({ name: s.name, sample: mask(m[0]), line: text.slice(0, m.index).split('\n').length, public: Boolean(s.public) });
    }
  }
  return out;
}

/** Plain-http forms and scripts, and outside scripts with no integrity check, in one HTML file. Pure, for tests. */
export function findInsecure(html) {
  const insecure = [];
  const unpinned = [];
  for (const m of html.matchAll(/<form\b[^>]*\baction\s*=\s*["']?(http:\/\/[^"'\s>]+)/gi)) insecure.push(`a form sends to ${m[1]}`);
  for (const m of html.matchAll(/<(script|iframe)\b[^>]*\bsrc\s*=\s*["']?(http:\/\/[^"'\s>]+)/gi)) insecure.push(`a ${m[1].toLowerCase()} loads ${m[2]}`);
  for (const m of html.matchAll(/<link\b[^>]*\bhref\s*=\s*["']?(http:\/\/[^"'\s>]+)[^>]*>/gi)) if (/stylesheet/i.test(m[0])) insecure.push(`a stylesheet loads ${m[1]}`);
  for (const m of html.matchAll(/<script\b([^>]*)\bsrc\s*=\s*["']?(https:\/\/[^"'\s>]+)[^>]*>/gi)) {
    if (!/\bintegrity\s*=/.test(m[0])) unpinned.push(new URL(m[2]).host);
  }
  const localHttp = (s) => /http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(s);
  return { insecure: insecure.filter((s) => !localHttp(s)), unpinned };
}

/** Plain-http calls in scripts: fetch, XMLHttpRequest, WebSocket. Pure, for tests. */
export function findInsecureCalls(js) {
  const out = [];
  for (const m of js.matchAll(/(?:fetch|open|axios\.\w+|new\s+WebSocket)\s*\(\s*(?:["'`]\w*["'`]\s*,\s*)?["'`]((?:http|ws):\/\/[^"'`\s]+)/g)) {
    if (!/^(?:http|ws):\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(m[1])) out.push(m[1]);
  }
  return out;
}

/** The security checks for a folder of site files, in the same shape as the browser checks. */
export function checkSecurity(siteDir, mode = 'site') {
  const files = collectFiles(siteDir, mode).filter((f) => TEXT.test(f.rel) && f.size <= MAX_SCAN);
  const secrets = [];
  const insecure = [];
  const unpinned = new Set();
  for (const f of files) {
    const text = fs.readFileSync(f.abs, 'utf8');
    for (const s of findSecrets(text)) secrets.push({ ...s, file: f.rel });
    if (/\.html?$/i.test(f.rel)) {
      const h = findInsecure(text);
      insecure.push(...h.insecure.map((s) => `${f.rel}: ${s}`));
      h.unpinned.forEach((host) => unpinned.add(host));
      for (const m of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) insecure.push(...findInsecureCalls(m[1]).map((u) => `${f.rel}: a script calls ${u}`));
    } else if (/\.m?js$/i.test(f.rel)) {
      insecure.push(...findInsecureCalls(text).map((u) => `${f.rel}: calls ${u}`));
    }
  }

  const checks = [];
  const hard = secrets.filter((s) => !s.public);
  const soft = secrets.filter((s) => s.public);
  const where = (list) => list.slice(0, 3).map((s) => `${s.name} in ${s.file} line ${s.line} (${s.sample})`).join('; ');
  checks.push({
    id: 'secrets',
    title: 'No secret keys in the published files',
    status: hard.length ? 'fail' : soft.length ? 'warn' : 'pass',
    detail: hard.length
      ? `Anyone visiting could copy these: ${where(hard)}. Move them to a server or the host's environment settings, and replace the key, since it may already have been seen.`
      : soft.length
        ? `${where(soft)}. Keys like this are meant to be in a page, but limit it to your site's address in the provider's console so others can't use it.`
        : `${files.length} file${files.length === 1 ? '' : 's'} checked.`,
  });
  checks.push({
    id: 'https',
    title: 'Everything travels over https',
    status: insecure.length ? 'fail' : 'pass',
    detail: insecure.length ? `Browsers block or warn about these on an https site, and the data can be read on the way: ${insecure.slice(0, 3).join('; ')}.` : 'No plain-http forms, scripts or calls.',
  });
  if (unpinned.size) {
    checks.push({
      id: 'scripts',
      title: 'Outside scripts are pinned',
      status: 'warn',
      detail: `Scripts from ${[...unpinned].slice(0, 4).join(', ')} load with no integrity check. If one of those sites is hacked, so is this page. Add an integrity hash, or copy the file into the site.`,
    });
  }
  return checks;
}
