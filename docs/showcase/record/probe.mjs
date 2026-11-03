// Plays a recorded clip in Chrome and saves still frames, so footage can be checked without a video player.
// Usage: node probe.mjs <clip.webm> <seconds> [<seconds> ...]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [file, ...times] = process.argv.slice(2);
const server = http.createServer((req, res) => {
  const size = fs.statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  const start = range?.[1] ? Number(range[1]) : 0;
  const end = range?.[2] ? Number(range[2]) : size - 1;
  res.writeHead(range ? 206 : 200, { 'Content-Type': 'video/webm', 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  fs.createReadStream(file, { start, end }).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setContent(`<video id="v" crossorigin="anonymous" src="http://127.0.0.1:${server.address().port}/v.webm" muted preload="auto"></video>`);
await page.waitForFunction(() => document.getElementById('v').readyState >= 1);
const meta = await page.evaluate(() => ({ duration: v.duration, w: v.videoWidth, h: v.videoHeight }));
console.log(JSON.stringify(meta));
for (const t of times) {
  const png = await page.evaluate(async (t) => {
    const v = document.getElementById('v');
    v.currentTime = Math.min(Number(t), v.duration - 0.05);
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  }, t);
  const out = path.join(path.dirname(file), `probe-${path.basename(file, '.webm')}-${t}s.png`);
  fs.writeFileSync(out, Buffer.from(png, 'base64'));
  console.log(out);
}
await browser.close();
server.close();
