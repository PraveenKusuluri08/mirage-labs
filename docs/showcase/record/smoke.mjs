import { openClip, sleep } from './lib.mjs';
const c = await openClip('00-smoke');
await c.start();
await c.glide(900, 500, 800);
await c.click('.seg button:has-text("Careers")');
await sleep(1500);
await c.snap('careers');
const r = await c.stop();
console.log(JSON.stringify(r));
