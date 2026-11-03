import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as keychain from './secrets.js';

/**
 * Pictures for posts: photos you upload, or images made by an image service from a prompt.
 * They live in data/media (the app's own storage, not the Mirage Labs folder) and are served
 * back to the app at /api/media/<file>. Keys for paid services are kept in the Keychain.
 */

export const SERVICES = {
  pollinations: { label: 'Free', about: 'No sign-up. Rougher pictures with a small pollinations.ai mark in the corner: fine for trying ideas, not for posting.', needsKey: false, keyHelp: null },
  openai: { label: 'OpenAI', about: 'gpt-image-1. Sharp text on images. Paid per picture.', needsKey: true, keyHelp: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Google Gemini', about: 'Gemini image model ("Nano Banana"). Fast and good with photos.', needsKey: true, keyHelp: 'https://aistudio.google.com/apikey' },
};

const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
const FILE_RE = /^[a-f0-9]{16}\.(png|jpg|webp|gif|svg)$/;
const TIMEOUT = 120_000;

/** Which picture format the bytes really are. Uploads are only accepted as real images, never SVG or anything else. */
export function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'gif';
  return null;
}

/** Instagram sizes to what each service can make. */
function shape(size = '') {
  if (/1080x1920|9:16|story|reel/i.test(size)) return { w: 1080, h: 1920, aspect: '9:16', openai: '1024x1536' };
  if (/1080x1080|1:1|square/i.test(size)) return { w: 1080, h: 1080, aspect: '1:1', openai: '1024x1024' };
  return { w: 1080, h: 1350, aspect: '4:5', openai: '1024x1536' };
}

export class Images {
  constructor({ dataDir }) {
    this.dir = path.join(dataDir, 'media');
    this.file = path.join(dataDir, 'images.json');
    this.settings = { service: 'pollinations', keys: {} };
    try {
      this.settings = { ...this.settings, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {}
  }

  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.settings, null, 2), { mode: 0o600 });
  }

  key(service) {
    if (keychain.available) return this.settings.keys?.[service] === keychain.MARK ? keychain.getSecret(`images.${service}`) : null;
    return this.settings.keys?.[service] || null;
  }

  publicState() {
    return {
      service: this.settings.service,
      services: Object.entries(SERVICES).map(([id, s]) => ({ id, ...s, hasKey: !s.needsKey || Boolean(this.settings.keys?.[id]) })),
    };
  }

  /** Picks the service, and saves its key when one is given. An empty key removes it. */
  configure({ service, key }) {
    if (!SERVICES[service]) throw new Error('Unknown image service');
    if (typeof key === 'string') {
      const k = key.trim();
      this.settings.keys = { ...(this.settings.keys ?? {}) };
      if (!k) {
        keychain.deleteSecret(`images.${service}`);
        delete this.settings.keys[service];
      } else if (keychain.available) {
        keychain.setSecret(`images.${service}`, k);
        this.settings.keys[service] = keychain.MARK;
      } else {
        this.settings.keys[service] = k;
      }
    }
    if (SERVICES[service].needsKey && !this.settings.keys?.[service]) throw new Error(`Paste your ${SERVICES[service].label} key first`);
    this.settings.service = service;
    this.persist();
    return this.publicState();
  }

  save(buf, ext) {
    fs.mkdirSync(this.dir, { recursive: true });
    const name = `${crypto.randomBytes(8).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(this.dir, name), buf);
    return name;
  }

  /** A photo you uploaded. Returns the stored file name. */
  upload(buf) {
    if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('No picture was sent');
    if (buf.length > 20 * 1024 * 1024) throw new Error('That picture is over 20 MB');
    const ext = sniff(buf);
    if (!ext) throw new Error('Only PNG, JPG, WebP or GIF pictures can be used');
    return this.save(buf, ext);
  }

  /** Absolute path and type for a stored picture, or null for any other name. */
  open(name) {
    if (!FILE_RE.test(String(name))) return null;
    const file = path.join(this.dir, name);
    return fs.existsSync(file) ? { file, type: TYPES[name.split('.').pop()] } : null;
  }

  remove(name) {
    const f = this.open(name);
    if (f) fs.rmSync(f.file, { force: true });
  }

  /** Makes a picture from a prompt with the chosen service. Returns { file, service }. */
  async generate({ prompt, size, palette = [], text = '', practice = false }) {
    const p = String(prompt ?? '').trim().slice(0, 3000);
    if (!p) throw new Error('Describe the picture first');
    const s = shape(size);
    const service = this.settings.service;
    if (practice) return { file: this.save(Buffer.from(practiceSvg(p, s, palette, text)), 'svg'), service: 'practice' };
    if (service === 'openai') return { file: this.save(await openai(p, s, this.key('openai')), 'png'), service };
    if (service === 'gemini') {
      const { buf, ext } = await gemini(p, s, this.key('gemini'));
      return { file: this.save(buf, ext), service };
    }
    return { file: this.save(...(await pollinations(p, s))), service: 'pollinations' };
  }
}

async function openai(prompt, s, key) {
  if (!key) throw new Error('Add your OpenAI key in Settings → Pictures');
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: 'gpt-image-1', prompt, size: s.openai, n: 1 }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenAI: ${body.error?.message ?? res.status}`);
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI sent no picture back');
  return Buffer.from(b64, 'base64');
}

async function gemini(prompt, s, key) {
  if (!key) throw new Error('Add your Google Gemini key in Settings → Pictures');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: s.aspect } } }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini: ${body.error?.message ?? res.status}`);
  const part = body.candidates?.[0]?.content?.parts?.find((x) => x.inlineData?.data);
  if (!part) throw new Error('Gemini sent no picture back. Try describing it differently.');
  const buf = Buffer.from(part.inlineData.data, 'base64');
  return { buf, ext: sniff(buf) ?? 'png' };
}

async function pollinations(prompt, s) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${s.w}&height=${s.h}&nologo=true&model=flux&seed=${crypto.randomInt(1, 1e9)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`The free image service is busy (${res.status}). Try again in a minute.`);
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = sniff(buf);
  if (!ext) throw new Error('The free image service sent something that is not a picture');
  return [buf, ext];
}

/** Simulation mode: a picture-shaped placeholder in the post's colours, so the flow can be tried for free. */
function practiceSvg(prompt, s, palette, text) {
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const [a = '#0ea5e9', b = '#6d28d9', c = '#ffffff'] = palette;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}" viewBox="0 0 ${s.w} ${s.h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${esc(a)}"/><stop offset="1" stop-color="${esc(b)}"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<text x="50%" y="46%" text-anchor="middle" font-family="Helvetica, Arial" font-size="84" font-weight="700" fill="${esc(c)}">${esc(text || 'Practice picture')}</text>
<text x="50%" y="56%" text-anchor="middle" font-family="Helvetica, Arial" font-size="30" fill="${esc(c)}" opacity=".8">${esc(prompt.slice(0, 60))}</text></svg>`;
}
