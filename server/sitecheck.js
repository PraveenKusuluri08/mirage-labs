import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { collectFiles } from './deploy.js';
import { isInside } from './files.js';

/**
 * The dull checks an agent reviewing its own site tends to skip, run in a real Chrome against the real files:
 * forms (empty, wrong, right), a slow 3G connection, page weight, broken links and pictures, phone fit and
 * tap sizes. Plus a preview on your wifi so the site can be tried on a real phone before it goes live.
 * Nothing leaves this Mac: form posts and navigations to other sites are blocked while checking.
 */

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', txt: 'text/plain; charset=utf-8', xml: 'application/xml',
  webmanifest: 'application/manifest+json', mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', wasm: 'application/wasm',
};

/** What a site looks like to a visitor: a fingerprint of the files that would be published (or built from). */
export function fingerprint(folder, project) {
  const files = collectFiles(path.join(folder, project.dir ?? ''), project.kind === 'app' ? 'code' : 'site');
  const h = crypto.createHash('sha1');
  for (const f of files.sort((a, b) => a.rel.localeCompare(b.rel))) h.update(`${f.rel}:${f.sha1}\n`);
  return h.digest('hex');
}

/** Serves a folder of site files, and nothing outside it. `spa`: unknown paths open index.html. */
export function serveFolder(dir, { spa = false, host = '0.0.0.0' } = {}) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405).end();
      return;
    }
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = path.resolve(root, `.${rel}`);
    if (!isInside(root, file)) {
      res.writeHead(403).end();
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) && spa && !path.extname(rel)) file = path.join(root, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => resolve({ port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }));
  });
}

/** This Mac's address on the wifi, where a phone can reach it. */
export function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, address: i.address })));
  return (all.find((i) => /^en0$/.test(i.name)) ?? all.find((i) => /^(en|wlan|wl)/.test(i.name)) ?? all[0])?.address ?? null;
}

/** Copies the files that would be published into a temp folder, so previews never serve your notes. */
export function stageSite(siteDir, id) {
  const out = path.join(os.tmpdir(), 'mirage-labs-preview', id);
  fs.rmSync(out, { recursive: true, force: true });
  for (const f of collectFiles(siteDir, 'all')) {
    const to = path.join(out, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f.abs, to);
  }
  return out;
}

const PREVIEW_MINUTES = 30;

/** Previews on your wifi: one small server per job, closed after 30 minutes or when you stop it. */
export class Previews {
  constructor() {
    this.live = new Map();
  }

  async start(id, dir, { spa = false } = {}) {
    await this.stop(id);
    const server = await serveFolder(dir, { spa });
    const lan = lanAddress();
    const url = lan ? `http://${lan}:${server.port}/` : null;
    const timer = setTimeout(() => this.stop(id), PREVIEW_MINUTES * 60_000);
    timer.unref?.();
    this.live.set(id, { server, timer });
    return {
      port: server.port,
      localUrl: `http://127.0.0.1:${server.port}/`,
      url,
      qr: url ? await QRCode.toDataURL(url, { margin: 1, width: 220, color: { dark: '#0b111d', light: '#ffffff' } }) : null,
      expiresAt: Date.now() + PREVIEW_MINUTES * 60_000,
    };
  }

  async stop(id) {
    const p = this.live.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.live.delete(id);
    await p.server.close();
  }

  async stopAll() {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }
}

const SUCCESS = /\b(thank|thanks|success|successfully|sent|submitted|received|joined|subscribed|you'?re (in|on)|on the list|welcome aboard|we'?ll (email|be in touch|get back))\b/i;
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SLOW_3G = { latency: 400, kbps: 400 };
const PHONE = { width: 375, height: 812 };
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

async function openBrowser() {
  const { chromium } = await import('playwright-core');
  try {
    return await chromium.launch({ channel: 'chrome', headless: true });
  } catch {
    throw new Error('The checks need Google Chrome, and it could not be started. Install Chrome and try again.');
  }
}

/** Everything the page does to the outside world is read-only: no posts, no leaving the site. */
async function guard(context, stats) {
  await context.route('**/*', (route) => {
    const req = route.request();
    let host = '';
    try {
      host = new URL(req.url()).hostname;
    } catch {}
    const local = LOCAL.has(host) || LOCAL.has(`[${host}]`);
    if (!local && (!['GET', 'HEAD'].includes(req.method()) || req.isNavigationRequest())) {
      stats.blocked += 1;
      return route.abort();
    }
    return route.continue();
  });
}

function addCheck(list, id, title, status, detail) {
  list.push({ id, title, status, detail });
}

/** Loads the page the way a visitor would and measures it. */
async function measure(browser, url, { mobile, throttle, timeoutMs }) {
  const context = await browser.newContext(mobile ? { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
  const stats = { blocked: 0 };
  await guard(context, stats);
  const page = await context.newPage();
  const res = { requests: 0, bytes: 0, assets: [], errors: [], failed: [] };
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && res.errors.push(m.text().slice(0, 160)));
  page.on('pageerror', (e) => res.errors.push(String(e.message).slice(0, 160)));
  page.on('requestfailed', (r) => {
    if (!/ERR_FAILED|ERR_BLOCKED/.test(r.failure()?.errorText ?? '') || LOCAL.has(new URL(r.url()).hostname)) res.failed.push(`${r.url()} (${r.failure()?.errorText ?? 'failed'})`);
  });
  page.on('response', async (r) => {
    res.requests += 1;
    if (r.status() >= 400) res.failed.push(`${r.url()} (${r.status()})`);
    try {
      const len = Number(r.headers()['content-length']) || (await r.body()).length;
      res.bytes += len;
      res.assets.push({ url: r.url(), bytes: len, type: r.request().resourceType() });
    } catch {}
  });
  if (throttle) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: throttle.latency, downloadThroughput: (throttle.kbps * 1024) / 8, uploadThroughput: (throttle.kbps * 1024) / 8 });
  }
  const started = Date.now();
  let timedOut = false;
  try {
    await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
  } catch {
    timedOut = true;
  }
  res.loadMs = Date.now() - started;
  res.timedOut = timedOut;
  res.fcpMs = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null).catch(() => null);
  return { page, context, res };
}

/** Per-form tests: submit it empty, with a wrong email, and with good values. */
async function testForms(browser, url, checks, count) {
  for (let i = 0; i < Math.min(count, 4); i++) {
    const label = count > 1 ? `Form ${i + 1}` : 'The form';
    const tests = [['empty', 'rejects an empty submit'], ['badEmail', 'rejects a wrong email'], ['valid', 'accepts good answers']];
    for (const [mode, what] of tests) {
      const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
      const stats = { blocked: 0 };
      await guard(context, stats);
      const page = await context.newPage();
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 20000 });
        const before = await page.evaluate(() => document.body.innerText);
        const info = await page.evaluate(({ i, mode }) => {
          const form = document.forms[i];
          if (!form) return null;
          const fields = [...form.elements].filter((el) => el.matches('input,select,textarea') && !['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(el.type));
          const isEmail = (el) => el.type === 'email' || /e-?mail/i.test(`${el.name} ${el.id} ${el.placeholder}`);
          if (mode === 'badEmail' && !fields.some(isEmail)) return { skip: true };
          const set = (el, v) => {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          const good = (el) => (el.type === 'email' || isEmail(el) ? 'test@example.com' : el.type === 'tel' ? '5551234567' : el.type === 'number' ? '3' : el.type === 'url' ? 'https://example.com' : el.type === 'password' ? 'Test1234!' : el.type === 'date' ? '2026-10-28' : 'Test message');
          for (const el of fields) {
            if (el.type === 'checkbox' || el.type === 'radio') {
              el.checked = mode !== 'empty';
              el.dispatchEvent(new Event('change', { bubbles: true }));
            } else if (el instanceof HTMLSelectElement) {
              const opt = [...el.options].find((o) => o.value) ?? el.options[0];
              if (opt) set(el, opt.value);
            } else if (mode === 'empty') set(el, '');
            else if (mode === 'badEmail' && isEmail(el)) set(el, 'not-an-email');
            else set(el, good(el));
          }
          window.__fired = false;
          form.addEventListener('submit', () => { window.__fired = true; }, { capture: true });
          const nativeInvalid = !form.checkValidity();
          const btn = form.querySelector('[type=submit], button:not([type]), input[type=image]');
          if (btn) btn.click();
          else form.requestSubmit?.();
          return { nativeInvalid };
        }, { i, mode });
        if (!info) break;
        if (info.skip) continue;
        const urlBefore = page.url();
        await page.waitForTimeout(900);
        const navigated = page.url() !== urlBefore;
        const out = await page.evaluate((beforeText) => {
          const lines = new Set(beforeText.split('\n').map((l) => l.trim()).filter(Boolean));
          const added = document.body.innerText.split('\n').map((l) => l.trim()).filter((l) => l && !lines.has(l)).join(' ');
          const visible = (el) => !!(el.offsetWidth || el.offsetHeight);
          const errorShown = [...document.querySelectorAll('[role=alert],[aria-live],[aria-invalid=true],[class*=error],[class*=invalid]')].some((el) => visible(el) && (el.matches('[aria-invalid=true]') || el.textContent.trim()));
          return { fired: window.__fired === true, added, errorShown };
        }, before).catch(() => ({ fired: true, added: '', errorShown: false }));
        const fired = out.fired || navigated || stats.blocked > 0;
        const success = SUCCESS.test(out.added);
        const changed = out.added.length > 0;
        const id = `form-${i + 1}-${mode}`;
        const title = `${label} ${what}`;
        if (mode === 'valid') {
          if (!fired) addCheck(checks, id, title, 'warn', 'A correct form could not be submitted. A required field may be missing from the test, or something blocks it.');
          else if (success || changed || navigated) addCheck(checks, id, title, 'pass', success ? 'Shows a confirmation.' : 'Something changes on the page.');
          else addCheck(checks, id, title, 'warn', 'Nothing visibly happens after a good submit, so a visitor cannot tell it worked.');
        } else {
          const what2 = mode === 'empty' ? 'an empty form' : 'a wrong email';
          if (!fired) addCheck(checks, id, title, 'pass', info.nativeInvalid ? 'The browser stops it and points at the field.' : 'Nothing is sent.');
          else if (success) addCheck(checks, id, title, 'fail', `Says it worked with ${what2}. Visitors will think they signed up when they did not.`);
          else if (out.errorShown || changed) addCheck(checks, id, title, 'pass', 'Shows a message instead of accepting it.');
          else addCheck(checks, id, title, 'warn', `${what2[0].toUpperCase()}${what2.slice(1)} is sent and nothing visible checks it. The server may check it, so test that too.`);
        }
      } catch (err) {
        addCheck(checks, `form-${i + 1}-${mode}`, `${label} ${what}`, 'warn', `Could not run this test: ${String(err.message).split('\n')[0].slice(0, 120)}`);
      } finally {
        await context.close();
      }
    }
  }
}

/**
 * Runs every check against a site served at `url` and returns a report: a list of checks (pass, warn, fail
 * with a plain-words detail) and the numbers behind them. `profile` is the slow connection to simulate.
 */
export async function checkSite({ url, profile = SLOW_3G, onStep = () => {} }) {
  const browser = await openBrowser();
  const checks = [];
  const metrics = {};
  try {
    onStep('Loading the page');
    const fast = await measure(browser, url, { mobile: false, throttle: null, timeoutMs: 20000 });
    metrics.fastLoadMs = fast.res.loadMs;
    const html = await fast.page.evaluate(() => ({
      viewport: !!document.querySelector('meta[name=viewport]'),
      title: document.title.trim(),
      lang: !!document.documentElement.lang,
      description: !!document.querySelector('meta[name=description]')?.content,
      forms: document.forms.length,
      // An <img> with no address yet (a picture viewer filled in on tap) is not a missing picture.
      brokenImages: [...document.images].filter((img) => (img.getAttribute('src') ?? '').trim() && img.complete && img.naturalWidth === 0 && !img.src.startsWith('data:')).map((img) => img.getAttribute('src')),
      noAlt: [...document.images].filter((img) => !img.hasAttribute('alt')).length,
      anchors: [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).filter((h) => h.length > 1 && !document.getElementById(decodeURIComponent(h.slice(1))) && !document.getElementsByName(h.slice(1)).length),
      links: [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => h.startsWith(location.origin) && !h.includes('#') && !/^(mailto|tel):/.test(h)))].slice(0, 25),
      unlabelled: [...document.querySelectorAll('input,select,textarea')].filter((el) => !['hidden', 'submit', 'button'].includes(el.type) && !el.labels?.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')).length,
    }));
    const dead = [];
    for (const link of html.links) {
      const r = await fast.context.request.get(link, { timeout: 8000 }).catch(() => null);
      if (!r || r.status() >= 400) dead.push(`${link.replace(url.replace(/\/$/, ''), '') || '/'} (${r ? r.status() : 'no answer'})`);
    }
    await fast.context.close();

    addCheck(checks, 'errors', 'No errors in the page', fast.res.errors.length ? 'fail' : 'pass', fast.res.errors.length ? `${fast.res.errors.length} error${fast.res.errors.length === 1 ? '' : 's'}: ${fast.res.errors[0]}` : 'Nothing in the browser console.');
    const brokenFiles = [...new Set(fast.res.failed)].filter((f) => !/favicon/.test(f));
    addCheck(checks, 'links', 'Links and files all work', dead.length || brokenFiles.length ? 'fail' : html.anchors.length ? 'warn' : 'pass',
      dead.length || brokenFiles.length ? `Broken: ${[...dead, ...brokenFiles].slice(0, 4).join(', ')}` : html.anchors.length ? `Jump links with nowhere to go: ${html.anchors.slice(0, 3).join(', ')}` : `${html.links.length} page link${html.links.length === 1 ? '' : 's'} checked.`);
    addCheck(checks, 'images', 'Pictures load', html.brokenImages.length ? 'fail' : html.noAlt ? 'warn' : 'pass', html.brokenImages.length ? `Missing: ${html.brokenImages.slice(0, 3).join(', ')}` : html.noAlt ? `${html.noAlt} picture${html.noAlt === 1 ? ' has' : 's have'} no description for screen readers.` : 'All pictures show, with descriptions.');
    const missing = [!html.title && 'page title', !html.lang && 'language', !html.description && 'search description'].filter(Boolean);
    addCheck(checks, 'basics', 'Has a title, language and phone setting', !html.viewport ? 'fail' : missing.length ? 'warn' : 'pass',
      !html.viewport ? 'No viewport tag, so phones show a tiny zoomed-out page.' : missing.length ? `Missing: ${missing.join(', ')}.` : 'All there.');

    onStep(`Loading on a slow connection (${profile.kbps} kbps)`);
    const slow = await measure(browser, url, { mobile: true, throttle: profile, timeoutMs: 60000 });
    metrics.slowLoadMs = slow.res.loadMs;
    metrics.slowFcpMs = slow.res.fcpMs;
    metrics.bytes = slow.res.bytes;
    metrics.requests = slow.res.requests;
    metrics.largest = [...slow.res.assets].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((a) => ({ file: a.url.replace(url.replace(/\/$/, ''), '') || '/', bytes: a.bytes }));
    const slowTitle = `Opens in reasonable time on a slow connection`;
    if (slow.res.timedOut) addCheck(checks, 'slow', slowTitle, 'fail', 'Did not finish loading within a minute on a slow connection.');
    else addCheck(checks, 'slow', slowTitle, slow.res.loadMs > 10000 ? 'fail' : slow.res.loadMs > 5000 ? 'warn' : 'pass', `Fully loaded in ${secs(slow.res.loadMs)}${slow.res.fcpMs ? `, first content after ${secs(slow.res.fcpMs)}` : ''} on a ${profile.kbps} kbps connection.`);
    const big = slow.res.assets.filter((a) => a.bytes > 500 * 1024);
    addCheck(checks, 'weight', 'Page is not too heavy', slow.res.bytes > 6 * 1048576 ? 'fail' : slow.res.bytes > 3 * 1048576 || big.length ? 'warn' : 'pass',
      `${kb(slow.res.bytes)} in ${slow.res.requests} files${big.length ? `. Biggest: ${big.slice(0, 2).map((a) => `${a.url.split('/').pop()} (${kb(a.bytes)})`).join(', ')}. Shrink these first.` : '.'}`);

    onStep('Checking it fits a phone');
    const { page, context } = slow;
    const phone = await page.evaluate((screenWidth) => {
      // A phone quietly zooms out to fit wide content, so measure against the screen, not the window.
      const overflow = document.documentElement.scrollWidth - screenWidth;
      const small = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button]')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') return false;
          // A link inside a sentence is as big as its words; only stand-alone controls count.
          if (el.tagName === 'A' && el.closest('p,li') && el.closest('p,li').textContent.trim().length > el.textContent.trim().length * 2) return false;
          return Math.min(r.width, r.height) < 40;
        })
        .map((el) => (el.textContent || el.getAttribute('aria-label') || el.placeholder || el.tagName).trim().slice(0, 24));
      return { overflow, small };
    }, PHONE.width).catch(() => ({ overflow: 0, small: [] }));
    await context.close();
    addCheck(checks, 'fit', 'Fits a phone screen', phone.overflow > 1 ? 'fail' : 'pass', phone.overflow > 1 ? `Wider than the screen by ${phone.overflow}px, so it scrolls sideways.` : 'No sideways scrolling.');
    addCheck(checks, 'tap', 'Buttons are easy to tap', phone.small.length > 3 ? 'fail' : phone.small.length ? 'warn' : 'pass', phone.small.length ? `${phone.small.length} control${phone.small.length === 1 ? ' is' : 's are'} under 40px: ${phone.small.slice(0, 3).map((s) => `"${s}"`).join(', ')}.` : 'Everything is a comfortable size.');

    if (html.forms) {
      onStep('Trying the forms');
      if (html.unlabelled) addCheck(checks, 'labels', 'Form fields have labels', 'warn', `${html.unlabelled} field${html.unlabelled === 1 ? ' has' : 's have'} no label, so screen readers and password managers cannot tell what they are for.`);
      await testForms(browser, url, checks, html.forms);
    }
  } finally {
    await browser.close();
  }
  const summary = { pass: checks.filter((c) => c.status === 'pass').length, warn: checks.filter((c) => c.status === 'warn').length, fail: checks.filter((c) => c.status === 'fail').length };
  return { at: Date.now(), url, profile, metrics, checks, summary };
}
