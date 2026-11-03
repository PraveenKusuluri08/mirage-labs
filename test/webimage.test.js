import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const { optimizeForWeb } = await import('../server/webimage.js');
const MAC = process.platform === 'darwin';

/** A PNG of random pixels (so it is big, like a camera photo), 8-bit RGB or RGBA. */
function png(w, h, alpha = false) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2;
  const bpp = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * bpp + 1) * h);
  for (let y = 0; y < h; y++) crypto.randomFillSync(raw, y * (w * bpp + 1) + 1, w * bpp);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
const dims = (f) => { const o = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', f], { encoding: 'utf8' }); return [Number(/pixelWidth: (\d+)/.exec(o)[1]), Number(/pixelHeight: (\d+)/.exec(o)[1])]; };

test('a big photo becomes a smaller JPEG at web size, and the original is untouched', { skip: !MAC }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-webimg-'));
  const src = path.join(root, 'photo.png');
  fs.writeFileSync(src, png(2400, 1800));
  const before = fs.statSync(src).size;
  const name = optimizeForWeb(src, path.join(root, 'out'), 'hero', { max: 1600 });
  assert.equal(name, 'hero.jpg');
  const out = path.join(root, 'out', name);
  assert.ok(fs.statSync(out).size < before / 2, `${fs.statSync(out).size} vs ${before}`);
  assert.deepEqual(dims(out), [1600, 1200]);
  assert.equal(fs.statSync(src).size, before);
});

test('a small picture is copied as it is, a transparent logo stays PNG, and a file never grows', { skip: !MAC }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-webimg-'));
  const small = path.join(root, 'small.png');
  fs.writeFileSync(small, png(40, 30));
  assert.equal(optimizeForWeb(small, path.join(root, 'out'), 'product-1', { max: 1000 }), 'product-1.png');
  assert.equal(fs.statSync(path.join(root, 'out', 'product-1.png')).size, fs.statSync(small).size);

  const logo = path.join(root, 'logo.png');
  fs.writeFileSync(logo, png(1200, 1200, true));
  const name = optimizeForWeb(logo, path.join(root, 'out'), 'logo', { max: 600 });
  assert.equal(name, 'logo.png');
  assert.deepEqual(dims(path.join(root, 'out', name)), [600, 600]);

  // Not a real picture: copied as it is, never an error.
  const junk = path.join(root, 'junk.jpg');
  fs.writeFileSync(junk, 'not a picture');
  assert.equal(optimizeForWeb(junk, path.join(root, 'out'), 'gallery-1', { max: 1400 }), 'gallery-1.jpg');
});
