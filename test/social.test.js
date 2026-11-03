import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.OFFICE_NO_KEYCHAIN = '1';
const { Social, checkPost, preparePictures, publishInstagram } = await import('../server/social.js');

/** A plain grey PNG of the given size. */
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 128); for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function fakeGraph(routes) {
  const calls = [];
  const fn = async (url, opt = {}) => {
    const u = new URL(url);
    const params = Object.fromEntries(opt.body ? new URLSearchParams(opt.body) : u.searchParams);
    const key = `${opt.method ?? 'GET'} ${u.pathname}`;
    calls.push({ key, params });
    const hit = Object.entries(routes).find(([k]) => new RegExp(`^${k}$`).test(key));
    const [status, data] = hit ? hit[1](params) : [404, { error: { message: `no route ${key}` } }];
    return new Response(JSON.stringify(data), { status });
  };
  return { fn, calls };
}

test('checkPost catches what Instagram would refuse', () => {
  assert.deepEqual(checkPost({ caption: 'hi #a', pictures: [1] }), []);
  assert.match(checkPost({ caption: 'hi', pictures: [] })[0], /at least one/);
  assert.match(checkPost({ caption: 'x'.repeat(2201), pictures: [1] })[0], /2200/);
  assert.match(checkPost({ caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '), pictures: [1] })[0], /30/);
  assert.match(checkPost({ caption: '', pictures: Array(11).fill(1) })[0], /10 pictures/);
});

test('preparePictures makes JPEGs Instagram accepts: trimmed to 4:5..1.91:1', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-ig-'));
  const tall = path.join(dir, 'tall.png');
  const wide = path.join(dir, 'wide.png');
  fs.writeFileSync(tall, png(400, 1000));
  fs.writeFileSync(wide, png(1000, 200));
  const out = await preparePictures([tall, wide], path.join(dir, 'out'));
  const size = (f) => execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'format', f]).toString();
  assert.match(size(out[0]), /pixelWidth: 400[\s\S]*pixelHeight: 500[\s\S]*format: jpeg/);
  assert.match(size(out[1]), /pixelWidth: 382[\s\S]*pixelHeight: 200/);
  assert.deepEqual(out.map((f) => path.basename(f)), ['1.jpg', '2.jpg']);
});

test('publishInstagram posts one picture, or a carousel of several', async () => {
  let polls = 0;
  const routes = {
    'GET /me': () => [200, { user_id: '178', username: 'brewline' }],
    'POST /178/media': (p) => [200, { id: p.media_type === 'CAROUSEL' ? 'car' : `c${p.image_url.slice(-5, -4)}` }],
    'GET /(c\\d|car)': () => [200, { status_code: ++polls % 2 ? 'IN_PROGRESS' : 'FINISHED' }],
    'POST /178/media_publish': (p) => [200, { id: `post-${p.creation_id}` }],
    'GET /post-.*': () => [200, { permalink: 'https://www.instagram.com/p/abc/' }],
  };
  const one = fakeGraph(routes);
  const r = await publishInstagram({ token: 'IGT', caption: 'Hello #coffee', imageUrls: ['https://x.netlify.app/1.jpg'], fetch: one.fn, pollMs: 1 });
  assert.deepEqual([r.permalink, r.username], ['https://www.instagram.com/p/abc/', 'brewline']);
  const made = one.calls.find((c) => c.key === 'POST /178/media');
  assert.deepEqual([made.params.caption, made.params.access_token], ['Hello #coffee', 'IGT']);
  assert.equal(one.calls.find((c) => c.key === 'POST /178/media_publish').params.creation_id, 'c1');

  const many = fakeGraph(routes);
  await publishInstagram({ token: 'IGT', caption: 'Two', imageUrls: ['https://x/1.jpg', 'https://x/2.jpg'], fetch: many.fn, pollMs: 1 });
  const carousel = many.calls.find((c) => c.params.media_type === 'CAROUSEL');
  assert.deepEqual([carousel.params.children, carousel.params.caption], ['c1,c2', 'Two']);
  assert.ok(many.calls.filter((c) => c.params.is_carousel_item === 'true').every((c) => !c.params.caption));

  const bad = fakeGraph({ ...routes, 'GET /me': () => [400, { error: { code: 190, message: 'expired' } }] });
  await assert.rejects(() => publishInstagram({ token: 'old', caption: '', imageUrls: ['u'], fetch: bad.fn }), /Connect Instagram again/);
});

test('Social keeps a professional account only, and disconnects', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-social-'));
  const { fn } = fakeGraph({
    'GET /me': (p) => (p.access_token === 'biz' ? [200, { user_id: '1', username: 'brewline', account_type: 'BUSINESS' }]
      : p.access_token === 'me' ? [200, { user_id: '2', username: 'praveen', account_type: 'PERSONAL' }]
      : [400, { error: { code: 190, message: 'bad' } }]),
  });
  const s = new Social({ dataDir, fetch: fn });
  await assert.rejects(() => s.setToken('instagram', 'nope'), /did not accept/);
  await assert.rejects(() => s.setToken('instagram', 'me'), /personal account/);
  await s.setToken('instagram', 'biz');
  assert.deepEqual(s.publicState().networks.map((n) => [n.connected, n.username]), [[true, 'brewline']]);
  assert.equal(await new Social({ dataDir, fetch: fn }).freshToken('instagram'), 'biz');
  await s.setToken('instagram', '');
  assert.equal(s.publicState().networks[0].connected, false);
});
