// Plays any video in Chrome and saves contact sheets (a grid of frames with timestamps), to see what is in it.
// Usage: node contact.mjs <video> <fromSeconds> <toSeconds> <stepSeconds> <outPrefix>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [file, from = '0', to, step = '5', out = '/tmp/contact'] = process.argv.slice(2);
const type = /\.mp4$|\.m4v$/i.test(file) ? 'video/mp4' : /\.mov$/i.test(file) ? 'video/quicktime' : 'video/webm';
const server = http.createServer((req, res) => {
  const size = fs.statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  const start = range?.[1] ? Number(range[1]) : 0;
  const end = range?.[2] ? Number(range[2]) : size - 1;
  res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  fs.createReadStream(file, { start, end }).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setContent(`<video id="v" crossorigin="anonymous" src="http://127.0.0.1:${server.address().port}/v" muted preload="auto"></video>`);
await page.waitForFunction(() => document.getElementById('v').readyState >= 1, null, { timeout: 30000 });
const meta = await page.evaluate(() => ({ duration: v.duration, w: v.videoWidth, h: v.videoHeight }));
console.log(JSON.stringify(meta));
if (!to) process.exit(0);
const times = [];
for (let t = Number(from); t <= Math.min(Number(to), meta.duration - 0.1); t += Number(step)) times.push(t);
const png = await page.evaluate(async (times) => {
  const v = document.getElementById('v');
  const cols = 3, cw = 640, ch = 360, rows = Math.ceil(times.length / cols);
  const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * ch;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  for (const [i, t] of times.entries()) {
    v.currentTime = t;
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    g.drawImage(v, x, y, cw, ch);
    g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x, y, 78, 26);
    g.fillStyle = '#fff'; g.font = 'bold 18px sans-serif';
    g.fillText(`${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, x + 8, y + 19);
  }
  return c.toDataURL('image/png').split(',')[1];
}, times);
fs.writeFileSync(`${out}.png`, Buffer.from(png, 'base64'));
console.log(`${out}.png`, times.length, 'frames');
await browser.close();
server.close();
