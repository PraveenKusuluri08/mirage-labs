import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

/**
 * A small screen recorder for product videos. It drives a real Chrome like a person would (a visible cursor that
 * glides, typing at human speed) and records crisp frames at a steady 30 fps. Frames come from Chrome's screencast
 * and are encoded to VP9 WebM with the ffmpeg that ships with Playwright, so nothing extra needs installing.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLIPS = path.resolve(HERE, '../clips');
export const APP = process.env.DEMO_URL || 'http://localhost:4400';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ffmpegPath() {
  const root = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const dirs = fs.readdirSync(root).filter((d) => d.startsWith('ffmpeg-')).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) for (const bin of ['ffmpeg-mac', 'ffmpeg']) if (fs.existsSync(path.join(root, d, bin))) return path.join(root, d, bin);
  throw new Error('Playwright ffmpeg not found. Run: npx playwright-core install ffmpeg');
}

// A pointer and a click ripple drawn in the page, because screen frames do not include the real cursor.
const CURSOR = `(() => {
  if (window.__cursorReady) return; window.__cursorReady = true;
  const make = () => {
    const c = document.createElement('div');
    c.id = '__cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:30px;height:30px;pointer-events:none;z-index:2147483647;opacity:0;transition:opacity .2s;will-change:transform';
    c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M5 3l14 8-6.2 1.6L9.6 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.opacity = 1; c.style.transform = 'translate(' + (e.clientX - 5) + 'px,' + (e.clientY - 3) + 'px)'; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border-radius:50%;border:3px solid rgba(255,255,255,.9);width:14px;height:14px;left:' + (e.clientX - 7) + 'px;top:' + (e.clientY - 7) + 'px;transition:all .45s ease-out;opacity:1';
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.width = '56px'; r.style.height = '56px'; r.style.left = (e.clientX - 28) + 'px'; r.style.top = (e.clientY - 28) + 'px'; r.style.opacity = 0; });
      setTimeout(() => r.remove(), 600);
    }, true);
  };
  if (document.documentElement) make(); else addEventListener('DOMContentLoaded', make);
})();`;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);

export async function openClip(name, { width = 1920, height = 1080, scale = 1, mobile = false, fps = 30, crf = 24, url = APP, wait = '.command textarea', still = true } = {}) {
  fs.mkdirSync(CLIPS, { recursive: true });
  const out = path.join(CLIPS, `${name}.webm`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark', reducedMotion: 'no-preference' });
  await context.addInitScript(CURSOR);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const cdp = await context.newCDPSession(page);
  const ff = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'mjpeg', '-i', 'pipe:0',
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p', '-y', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  ff.stdin.on('error', () => {});
  let latest = null;
  let written = 0;
  let frames = 0;
  let t0 = 0;
  cdp.on('Page.screencastFrame', (f) => {
    latest = Buffer.from(f.data, 'base64');
    frames++;
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const pos = { x: width / 2, y: height / 2 };
  const clip = {
    name, page, context, browser, out, pos,
    async start() {
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width * scale, maxHeight: height * scale, everyNthFrame: 1 });
      t0 = Date.now();
      this.timer = setInterval(() => {
        if (!latest) return;
        const want = Math.floor(((Date.now() - t0) * fps) / 1000);
        for (let n = 0; written < want && n < 6 && ff.stdin.writableLength < 40e6; n++, written++) ff.stdin.write(latest);
      }, 8);
    },
    async stop() {
      clearInterval(this.timer);
      await cdp.send('Page.stopScreencast').catch(() => {});
      ff.stdin.end();
      await new Promise((r) => ff.on('close', r));
      await context.close();
      await browser.close();
      const secs = (Date.now() - t0) / 1000;
      return { file: out, seconds: Math.round(secs * 10) / 10, bytes: fs.statSync(out).size, fps: Math.round((frames / secs) * 10) / 10 };
    },
    async snap(label) {
      if (still) await page.screenshot({ path: path.join(CLIPS, `${name}-${label}.png`) });
    },
    /** Moves the pointer along an eased path, the way a hand would. */
    async glide(x, y, ms = 700) {
      const { x: x0, y: y0 } = pos;
      const start = Date.now();
      for (let t = 0; t < 1;) {
        t = Math.min(1, (Date.now() - start) / ms);
        const e = ease(t);
        await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e);
        await sleep(4);
      }
      pos.x = x;
      pos.y = y;
    },
    async hover(target, ms = 700) {
      const loc = typeof target === 'string' ? page.locator(target).first() : target;
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      const box = await loc.boundingBox();
      if (!box) return;
      await this.glide(box.x + box.width * (0.35 + Math.random() * 0.3), box.y + box.height * (0.4 + Math.random() * 0.2), ms);
    },
    async click(target, ms = 700) {
      await this.hover(target, ms);
      await sleep(140);
      await page.mouse.down();
      await sleep(70);
      await page.mouse.up();
      await sleep(260);
    },
    async type(target, text, delay = 55) {
      await this.click(target, 500);
      await page.keyboard.type(text, { delay });
    },
    /** Scrolls the thing under the pointer smoothly. */
    async scroll(dy, ms = 2200, at) {
      if (at) await this.hover(at, 500);
      const start = Date.now();
      let done = 0;
      for (let t = 0; t < 1;) {
        t = Math.min(1, (Date.now() - start) / ms);
        const target = dy * ease(t);
        if (Math.abs(target - done) >= 0.5) await page.mouse.wheel(0, target - done);
        done = target;
        await sleep(4);
      }
    },
  };
  await page.goto(url, { waitUntil: 'load' });
  if (wait) await page.waitForSelector(wait, { timeout: 30000 });
  await page.mouse.move(pos.x, pos.y);
  return clip;
}

/** Reads the demo office's state. */
export async function state() {
  return (await fetch(`${APP}/api/state`)).json();
}
export async function api(method, p, body) {
  const res = await fetch(`${APP}${p}`, { method, headers: { 'X-Office-Request': '1', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return res.json();
}
