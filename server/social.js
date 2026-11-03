import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import * as keychain from './secrets.js';

const run = promisify(execFile);

/**
 * Posting a finished Instagram post for real, with the Instagram API (Instagram Login). It needs a
 * professional (Business or Creator) account and an access token from a Meta app you own. Instagram
 * downloads each picture from a public link, so the pictures go up to your Vercel or Netlify first.
 * Nothing is posted until the CEO confirms.
 */

export const NETWORKS = [
  {
    id: 'instagram', name: 'Instagram',
    tokenUrl: 'https://developers.facebook.com/apps/',
    steps: [
      'Make your Instagram a professional account (free): in the Instagram app, Settings → Account type and tools → Switch to professional account.',
      'Open Meta for Developers ↗, click Create app and pick the use case "Manage messaging & content on Instagram".',
      'In "API setup with Instagram login", click Add account, sign in to Instagram, then Generate token and copy it.',
    ],
  },
];

const GRAPH = 'https://graph.instagram.com';
export const CAPTION_MAX = 2200;
export const HASHTAG_MAX = 30;
const MIN_RATIO = 4 / 5;
const MAX_RATIO = 1.91;
// Long-lived tokens last 60 days; renew one that is a week old when you post.
const RENEW_AFTER = 7 * 24 * 3600_000;

async function graph(fetchFn, method, p, token, params = {}) {
  const url = new URL(`${GRAPH}${p}`);
  const opt = { method };
  if (method === 'GET') {
    for (const [k, v] of Object.entries({ ...params, access_token: token })) url.searchParams.set(k, v);
  } else {
    opt.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    opt.body = new URLSearchParams({ ...params, access_token: token }).toString();
  }
  const res = await fetchFn(url.toString(), opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error ?? {};
    const msg = e.error_user_msg || e.message || `${res.status} ${res.statusText}`;
    throw Object.assign(new Error(e.code === 190 ? 'Instagram says the token is not valid anymore. Connect Instagram again.' : `Instagram: ${msg}`), { status: res.status, code: e.code });
  }
  return data;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Checks a post before anything is sent. Returns the problems in plain words. */
export function checkPost({ caption, pictures }) {
  const problems = [];
  if (!pictures.length) problems.push('Add a picture first: Instagram posts need at least one.');
  if (pictures.length > 10) problems.push('Instagram takes at most 10 pictures in one post.');
  if (caption.length > CAPTION_MAX) problems.push(`The caption is ${caption.length} characters; Instagram allows ${CAPTION_MAX}.`);
  const tags = caption.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length > HASHTAG_MAX) problems.push(`There are ${tags.length} hashtags; Instagram allows ${HASHTAG_MAX}.`);
  return problems;
}

/**
 * Makes each picture an Instagram-ready JPEG (Instagram takes JPEG only, between 4:5 and 1.91:1)
 * with macOS sips: converted, trimmed from the middle when too tall or too wide, at most 1440 wide.
 */
export async function preparePictures(files, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const out = [];
  for (const [i, file] of files.entries()) {
    const dest = path.join(outDir, `${i + 1}.jpg`);
    const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
    const w = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]);
    const h = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]);
    if (!w || !h) throw new Error('One of the pictures could not be read');
    const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90'];
    const ratio = w / h;
    if (ratio < MIN_RATIO) args.push('--cropToHeightWidth', String(Math.floor(w / MIN_RATIO)), String(w));
    else if (ratio > MAX_RATIO) args.push('--cropToHeightWidth', String(h), String(Math.floor(h * MAX_RATIO)));
    const finalWidth = ratio > MAX_RATIO ? Math.floor(h * MAX_RATIO) : w;
    if (finalWidth > 1440) args.push('--resampleWidth', '1440');
    await run('sips', [...args, file, '--out', dest]);
    out.push(dest);
  }
  return out;
}

/**
 * Publishes one picture, or a carousel of up to 10, with the caption. Each picture becomes a media
 * container that Instagram fetches from its public link; once they're ready the post is published.
 */
export async function publishInstagram({ token, caption, imageUrls, fetch: fetchFn = fetch, pollMs = 3000, onStep = () => {} }) {
  const me = await graph(fetchFn, 'GET', '/me', token, { fields: 'user_id,username' });
  const ig = me.user_id ?? me.id;
  const ready = async (id) => {
    for (let i = 0; i < 40; i++) {
      const s = await graph(fetchFn, 'GET', `/${id}`, token, { fields: 'status_code,status' });
      if (s.status_code === 'FINISHED') return;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not take a picture: ${s.status ?? s.status_code}`);
      await wait(pollMs);
    }
    throw new Error('Instagram took too long to fetch the pictures');
  };
  let container;
  if (imageUrls.length === 1) {
    onStep('Sending the picture to Instagram');
    container = (await graph(fetchFn, 'POST', `/${ig}/media`, token, { image_url: imageUrls[0], caption })).id;
  } else {
    const children = [];
    for (const [i, url] of imageUrls.entries()) {
      onStep(`Sending picture ${i + 1} of ${imageUrls.length} to Instagram`);
      const id = (await graph(fetchFn, 'POST', `/${ig}/media`, token, { image_url: url, is_carousel_item: 'true' })).id;
      await ready(id);
      children.push(id);
    }
    container = (await graph(fetchFn, 'POST', `/${ig}/media`, token, { media_type: 'CAROUSEL', children: children.join(','), caption })).id;
  }
  onStep('Waiting for Instagram');
  await ready(container);
  onStep('Posting');
  const post = await graph(fetchFn, 'POST', `/${ig}/media_publish`, token, { creation_id: container });
  const info = await graph(fetchFn, 'GET', `/${post.id}`, token, { fields: 'permalink' }).catch(() => ({}));
  return { id: post.id, permalink: info.permalink ?? `https://www.instagram.com/${me.username}/`, username: me.username };
}

/** Connected social accounts: tokens in the Keychain, the account name in data/social.json. */
export class Social {
  constructor({ dataDir, fetch: fetchFn = (...a) => fetch(...a) }) {
    this.file = path.join(dataDir, 'social.json');
    this.fetch = fetchFn;
    try {
      this.meta = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.meta = {};
    }
    this.meta.accounts ??= {};
  }

  persist() {
    fs.writeFileSync(this.file, JSON.stringify(this.meta, null, 2), { mode: 0o600 });
  }

  token(id) {
    return (keychain.available ? keychain.getSecret(`social.${id}`) : this.meta.tokens?.[id]) || null;
  }

  keep(id, token) {
    if (keychain.available) keychain.setSecret(`social.${id}`, token);
    else (this.meta.tokens ??= {})[id] = token;
  }

  async setToken(id, raw) {
    if (!NETWORKS.some((n) => n.id === id)) throw new Error('No such network');
    const token = String(raw ?? '').trim();
    if (!token) {
      if (keychain.available) keychain.deleteSecret(`social.${id}`);
      if (this.meta.tokens) delete this.meta.tokens[id];
      delete this.meta.accounts[id];
      this.persist();
      return { ok: true };
    }
    if (/\s/.test(token) || token.length > 1000) throw new Error('That does not look like a token');
    const me = await graph(this.fetch, 'GET', '/me', token, { fields: 'user_id,username,account_type' }).catch((e) => {
      throw new Error(e.status === 400 || e.status === 401 || e.code === 190 ? 'Instagram did not accept that token. Copy it again from Generate token.' : e.message);
    });
    if (me.account_type && !['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(String(me.account_type).toUpperCase())) {
      throw new Error(`@${me.username} is a personal account. Switch it to a professional account in the Instagram app first (it's free).`);
    }
    this.keep(id, token);
    this.meta.accounts[id] = { username: me.username, at: Date.now(), tokenAt: Date.now() };
    this.persist();
    return { ok: true, username: me.username };
  }

  /** The token to post with, renewed first when it's a week old (a renewed token lasts another 60 days). */
  async freshToken(id) {
    const token = this.token(id);
    if (!token) throw new Error('Connect Instagram first');
    const acct = this.meta.accounts[id];
    if (acct && Date.now() - (acct.tokenAt ?? 0) > RENEW_AFTER) {
      try {
        const r = await graph(this.fetch, 'GET', '/refresh_access_token', token, { grant_type: 'ig_refresh_token' });
        if (r.access_token) {
          this.keep(id, r.access_token);
          acct.tokenAt = Date.now();
          this.persist();
          return r.access_token;
        }
      } catch {}
    }
    return token;
  }

  publicState() {
    return { networks: NETWORKS.map((n) => ({ ...n, connected: Boolean(this.meta.accounts[n.id]), username: this.meta.accounts[n.id]?.username ?? null })) };
  }
}
