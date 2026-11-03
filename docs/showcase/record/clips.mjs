// Records the showcase clips from the demo office (http://localhost:4400). Run one or more:
//   node docs/showcase/record/clips.mjs office careers skills
// Names: office careers skills brief build site test usage
// Each clip is saved to docs/showcase/clips/<number>-<name>.webm with a few stills beside it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, CLIPS, openClip, sleep, state } from './lib.mjs';
import { serveFolder, stageSite } from '../../../server/sitecheck.js';

// Two demo businesses. Pick one with DEMO=ramen (the default is the bakery).
const DEMOS = {
  bakery: {
    tag: '', assets: 'assets', style: 'Warm', hover: 'Luxury', prompt: 'An online shop for my bakery',
    details: {
      'Shop name': 'Rise & Shine Bakery', 'One-line tagline': 'Fresh bread, baked before sunrise', Phone: '+1 555 0142', Email: 'hello@riseandshine.example',
      Address: '12 Baker Street, Springfield', 'Opening hours': 'Mon to Sat 7am to 6pm, Sun 8am to 2pm', 'Instagram, Facebook or website links': 'instagram.com/riseandshine',
    },
    list: 'Sourdough loaf - $7.50 - slow-fermented, crisp crust\nButter croissant - $3.50 - flaky, baked every morning\nChocolate babka - $12 - swirled with dark chocolate',
    photos: ['sourdough', 'croissant', 'babka'],
  },
  ramen: {
    tag: 'r', assets: 'assets-ramen', style: 'Bold & dark', hover: 'Editorial', prompt: 'A website for my ramen bar',
    details: {
      Name: 'Ember & Broth', 'One-line tagline': 'Eighteen-hour broth. Twelve seats. One counter.', Phone: '+1 555 0187', Email: 'hello@emberandbroth.example',
      Address: '48 Mercer Lane, Portland', 'Opening hours': 'Tue to Sun 5pm to 11pm, closed Mondays', 'Instagram, Facebook or website links': 'instagram.com/emberandbroth',
      __about: 'We started as a Friday-night pop-up in a friend’s garage. Now it’s twelve seats around one counter, a pot of pork bones that never stops, and noodles we cut every afternoon.',
    },
    list: 'Shoyu ramen - $16 - clear soy broth, chashu, ajitama egg, nori\nTonkotsu ramen - $18 - 18-hour pork bone broth, chashu, black garlic oil\nMiso ramen - $17 - roasted miso, corn, butter, sesame',
    photos: ['shoyu', 'tonkotsu', 'miso'],
    fix: 'Fix my ramen bar website so nothing overflows on mobile.',
  },
};
const DEMO = DEMOS[process.env.DEMO || 'bakery'];
const ASSETS = path.join(os.homedir(), 'mirage-demo', DEMO.assets);
const STATE = path.join(CLIPS, DEMO.tag ? `state-${DEMO.tag}.json` : 'state.json');
const PROMPT = DEMO.prompt;
const DETAILS = Object.fromEntries(Object.entries(DEMO.details).filter(([k]) => !k.startsWith('__')));
const LIST = DEMO.list;
const clipName = (n) => (DEMO.tag ? `${DEMO.tag}${n}` : n);

const saved = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {});
const save = (patch) => fs.writeFileSync(STATE, JSON.stringify({ ...saved(), ...patch }, null, 2));
const done = (r) => console.log(`  saved ${path.basename(r.file)}  ${r.seconds}s  ${(r.bytes / 1e6).toFixed(1)} MB  ${r.fps} real frames/s`);

async function waitFor(fn, ms, every = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(every);
  }
  return null;
}

/** Opens a job in the right-hand panel from the All jobs list. */
async function openJob(c, text) {
  await c.click('button:has-text("All jobs")', 600);
  await sleep(500);
  await c.click(c.page.locator('.job-list button, .mission-list button, button').filter({ hasText: text }).first(), 600);
  await sleep(800);
}

const ended = (st) => ['done', 'failed', 'cancelled'].includes(st);

/** Types a request, sends it and returns the new job's id. */
async function sendJob(c, text) {
  const before = (await state()).missions.at(-1)?.id;
  await c.type('.command textarea', text, 30);
  await sleep(600);
  await c.click('.command .send', 700);
  const id = await waitFor(async () => { const m = (await state()).missions.at(-1); return m && m.id !== before ? m.id : null; }, 60000, 1000);
  if (!id) throw new Error('The job did not start');
  return id;
}

/** Approves the plan if the job asks, then waits for the job to end. */
async function finish(c, id) {
  const get = async () => (await state()).missions.find((x) => x.id === id);
  const st = await waitFor(async () => { const m = await get(); return m?.status === 'awaiting_approval' || ended(m?.status) ? m.status : null; }, 15 * 60e3, 2000);
  if (st === 'awaiting_approval') {
    await sleep(1500);
    await c.click('.job-needs button:has-text("Looks good")', 900).catch(() => {});
    await sleep(5000);
    if ((await get())?.status === 'awaiting_approval') await api("POST", `/api/missions/${id}/blueprint`, { action: "approve" }).catch((e) => console.log('  approve failed:', e.message));
  }
  await waitFor(async () => ended((await get())?.status), 25 * 60e3, 2000);
  return get();
}

const CLIP = {
  async office() {
    const c = await openClip('02-office');
    await c.start();
    await c.glide(1200, 400, 900);
    await c.click('.seg button:has-text("3D")', 900);
    await sleep(3500);
    await c.snap('3d');
    await c.glide(900, 520, 1500);
    await sleep(2500);
    await c.click('.seg button:has-text("2D")', 900);
    await sleep(3000);
    await c.snap('2d');
    await c.click('.seg button:has-text("Base")', 700);
    await sleep(2500);
    await c.snap('base');
    done(await c.stop());
  },

  async careers() {
    const c = await openClip('06-careers');
    await c.start();
    await sleep(800);
    await c.click('.seg button:has-text("Careers")', 900);
    await sleep(1800);
    await c.snap('desk');
    await c.hover('.cr-stat:has-text("Evaluated")', 700);
    await sleep(600);
    await c.scroll(260, 1800, '.cr-jobs');
    await sleep(500);
    await c.hover('.cr-jobs li:nth-child(4) .small-btn', 700);
    await sleep(900);
    await c.click('.cr-reports li:first-child button:has-text("Read")', 800);
    await sleep(1800);
    await c.snap('report');
    await c.scroll(700, 3200, '.cr-reader .skill-doc');
    await sleep(800);
    await c.click('.cr-reader button:has-text("Close")', 700);
    await sleep(600);
    await c.hover('.cr-reports li:first-child button:has-text("Apply")', 800);
    await sleep(1800);
    await c.snap('apply');
    done(await c.stop());
  },

  async skills() {
    const c = await openClip('08-skills');
    await c.start();
    await sleep(700);
    await c.click('.tag:has-text("skills")', 800);
    await sleep(1800);
    await c.snap('gallery');
    await c.scroll(420, 2600, '.skills-grid');
    await sleep(500);
    await c.click('.skill-card:has-text("design-taste-frontend") button:has-text("Read it")', 900);
    await sleep(1800);
    await c.snap('reader');
    await c.scroll(900, 4200, '.skill-doc');
    await sleep(600);
    await c.click('.skill-reader button:has-text("Close")', 700);
    await sleep(500);
    await c.click('.skills-modal button:has-text("Close")', 700);
    await sleep(900);
    done(await c.stop());
  },

  /** From six words to a running build: the understood sheet, the details step, and Maya starting. */
  async brief() {
    const c = await openClip(clipName('01-brief'));
    const p = c.page;
    await c.start();
    await sleep(900);
    await c.type('.command textarea', PROMPT, 70);
    await sleep(700);
    await c.snap('typed');
    await c.click('.command .send', 700);
    await p.waitForSelector('.brief-sheet', { timeout: 90000 });
    await sleep(1600);
    await c.snap('understood');
    for (const q of await p.locator('.brief-q').all()) {
      const pick = q.locator('.brief-chip:has-text("★")').first();
      if (await pick.count()) await c.click(pick, 650);
    }
    await c.hover(`.brief-style:has-text("${DEMO.hover}")`, 700);
    await sleep(500);
    await c.click(`.brief-style:has-text("${DEMO.style}")`, 700);
    await c.scroll(380, 2200, '.brief-sheet');
    await sleep(700);
    await c.snap('style');
    await c.scroll(-380, 1200, '.brief-sheet');
    await c.click('.brief-actions button:has-text("Next: your details")', 800);
    await sleep(1200);
    for (const [label, text] of Object.entries(DETAILS)) {
      await c.type(p.locator('.bd label').filter({ hasText: new RegExp(label === "Name" ? "^(Shop )?name" : `^${label}`, "i") }).locator('input').first(), text, 18);
      await sleep(120);
    }
    if (DEMO.details.__about) {
      await c.type('.bd-field textarea', DEMO.details.__about, 8);
      await sleep(300);
    }
    await c.snap('details');
    await c.click('.bd-items-head .link', 700);
    await c.click('.bd-paste textarea', 500);
    await p.fill('.bd-paste textarea', LIST);
    await sleep(700);
    await c.click('.bd-paste button:has-text("Add these")', 700);
    await sleep(900);
    const photos = DEMO.photos;
    for (let i = 0; i < photos.length; i++) {
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), c.click(p.locator('.bd-items li').nth(i).locator('.bd-add-photo'), 650)]);
      await chooser.setFiles(path.join(ASSETS, `${photos[i]}.png`));
      await sleep(900);
    }
    await c.snap('products');
    const slots = [['logo', 0], ['hero', 1]];
    for (const [file, idx] of slots) {
      await c.scroll(300, 1100, '.bd');
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), c.click(p.locator('.bd-images .bd-add-photo').nth(0), 650)]);
      await chooser.setFiles(path.join(ASSETS, `${file}.png`));
      await sleep(900);
      void idx;
    }
    await c.snap('pictures');
    await c.hover('.brief-actions .primary', 900);
    await sleep(900);
    await c.snap('ready');
    await c.click('.brief-actions .primary', 700);
    await p.waitForSelector('.brief-sheet', { state: 'detached', timeout: 20000 });
    const mission = await waitFor(async () => (await state()).missions.at(-1), 15000);
    save({ missionId: mission?.id, prompt: PROMPT });
    await waitFor(async () => (await state()).missions.at(-1)?.plan, 120000, 2000);
    await sleep(4000);
    await c.snap('planning');
    done(await c.stop());
  },

  /** The real build, in real time: plan, approval, squads, finish. Speed it up in the editor. */
  async build() {
    const { missionId } = saved();
    if (!missionId) throw new Error('Record the brief clip first (it starts the job).');
    const c = await openClip(clipName('03-build'));
    const p = c.page;
    await c.start();
    await sleep(1500);
    await openJob(c, PROMPT).catch(() => {});
    await c.snap('start');
    const need = await waitFor(async () => ((await state()).missions.find((m) => m.id === missionId)?.status === 'awaiting_approval'), 15 * 60e3, 2000);
    if (need) {
      await sleep(1500);
      await c.click('.job-needs button:has-text("Look at the plan")', 800);
      await sleep(2500);
      await c.snap('plan');
      await c.scroll(600, 3500, '.modal');
      await sleep(1200);
      await p.keyboard.press('Escape');
      await sleep(700);
      if (await p.locator('.modal-backdrop').count()) await c.click('.modal button:has-text("Close")', 600).catch(() => {});
      await sleep(900);
      await c.click('.job-needs button:has-text("Looks good, build it")', 900);
      await c.snap('approved');
    }
    const finished = await waitFor(async () => ['done', 'failed', 'cancelled'].includes((await state()).missions.find((m) => m.id === missionId)?.status), 25 * 60e3, 2000);
    await sleep(2500);
    await c.snap('finished');
    const m = (await state()).missions.find((x) => x.id === missionId);
    save({ status: m?.status, workspace: m?.workspace, costUsd: m?.costUsd });
    await c.scroll(500, 2400, '.job-section');
    await sleep(1500);
    done(await c.stop());
    if (!finished || m?.status !== 'done') throw new Error(`Build ended as ${m?.status}`);
  },

  /** The finished site on a desktop and on a phone. */
  async site() {
    const { workspace } = saved();
    if (!workspace) throw new Error('Record the build clip first.');
    const staged = stageSite(workspace, 'showcase-site');
    const srv = await serveFolder(staged, { host: '127.0.0.1' });
    const url = `http://127.0.0.1:${srv.port}/`;
    try {
      for (const [name, opts] of [[clipName('04-site-desktop'), { width: 1920, height: 1080 }], [clipName('04-site-phone'), { width: 390, height: 844, scale: 2, mobile: true }]]) {
        const c = await openClip(name, { ...opts, url, wait: 'body' });
        await c.start();
        await sleep(2500);
        await c.snap('top');
        const total = await c.page.evaluate(() => document.documentElement.scrollHeight);
        const view = opts.height;
        const pxPerSec = opts.mobile ? 260 : 300;
        let at = 0;
        while (at < total - view - 5) {
          const step = Math.min(opts.mobile ? 520 : 700, total - view - at);
          await c.scroll(step, (step / pxPerSec) * 1000, 'body');
          at += step;
          await sleep(1100);
        }
        await c.snap('bottom');
        await sleep(1500);
        done(await c.stop());
      }
    } finally {
      await srv.close();
    }
  },

  /** "Test the site": checks, slow connection, QR code for the phone. Stops before the phone tick. */
  async test() {
    const { missionId } = saved();
    const c = await openClip(clipName('05-test'));
    await c.start();
    await sleep(1200);
    await openJob(c, PROMPT);
    await c.scroll(900, 1800, '.job-section');
    await sleep(600);
    await c.snap('before');
    const t0 = Date.now();
    await c.click('.gl-test-head button.push', 900);
    await waitFor(async () => (await state()).missions.find((m) => m.id === missionId)?.deploy?.report?.at > t0, 4 * 60e3, 1500);
    await sleep(1800);
    await c.scroll(260, 1500, '.job-section');
    await sleep(1500);
    await c.snap('report');
    await c.scroll(300, 1800, '.job-section');
    await sleep(2800);
    await c.snap('qr');
    done(await c.stop());
  },

  /** A follow-up that fixes what the site test found, then the test again. */
  async fix() {
    const before = (await state()).missions.at(-1)?.id;
    const c = await openClip(clipName('08-fix'));
    const p = c.page;
    await c.start();
    await sleep(1200);
    await c.type('.command textarea', DEMO.fix, 40);
    await sleep(600);
    await c.click('.command .send', 700);
    const id = await waitFor(async () => { const m = (await state()).missions.at(-1); return m && m.id !== before ? m.id : null; }, 60000, 1000);
    if (!id) throw new Error('The follow-up did not start');
    const ended = (st) => ['done', 'failed', 'cancelled'].includes(st);
    const st = await waitFor(async () => { const m = (await state()).missions.find((x) => x.id === id); return m?.status === 'awaiting_approval' || ended(m?.status) ? m.status : null; }, 15 * 60e3, 2000);
    if (st === 'awaiting_approval') {
      await sleep(1500);
      await c.click('.job-needs button:has-text("Looks good, build it")', 900);
    }
    await waitFor(async () => ended((await state()).missions.find((x) => x.id === id)?.status), 20 * 60e3, 2000);
    const m = (await state()).missions.find((x) => x.id === id);
    save({ fixId: id, fixStatus: m?.status, fixWorkspace: m?.workspace, fixCost: m?.costUsd });
    await sleep(2500);
    await c.snap('fixed');
    await c.scroll(900, 1800, '.job-section');
    await sleep(600);
    const t0 = Date.now();
    await c.click('.gl-test-head button.push', 900);
    await waitFor(async () => (await state()).missions.find((x) => x.id === id)?.deploy?.report?.at > t0, 4 * 60e3, 1500);
    await sleep(1800);
    await c.scroll(260, 1500, '.job-section');
    await sleep(2500);
    await c.snap('report');
    done(await c.stop());
    void p;
  },

  /** A PowerPoint from facts the owner gives, delivered as a real .pptx. */
  async deck() {
    const c = await openClip(clipName('09-deck'));
    await c.start();
    await sleep(1000);
    const id = await sendJob(c, 'Make a 5-slide PowerPoint introducing Ember & Broth to event planners: 12 seats around one counter, open Tue to Sun 5pm to 11pm, Shoyu $16, Tonkotsu $18, Miso $17, private hire on Mondays.');
    const m = await finish(c, id);
    save({ deckId: id, deckStatus: m?.status, deckWorkspace: m?.workspace, deckCost: m?.costUsd });
    await sleep(2500);
    await c.snap('done');
    await c.scroll(700, 2600, '.job-section');
    await sleep(2000);
    await c.snap('files');
    done(await c.stop());
  },

  /** The Instagram line: brief, research, hook, caption, review, phone preview. Stops before posting. */
  async insta() {
    const c = await openClip(clipName('10-insta'));
    const p = c.page;
    await c.start();
    await sleep(1000);
    await c.click('.pb-chip.line', 800);
    await sleep(500);
    await c.type('.command textarea', 'Ember & Broth’s new spicy miso ramen, for people in Portland looking for a late dinner', 35);
    await sleep(600);
    const before = (await state()).missions.at(-1)?.id;
    await c.click('.command .send', 700);
    const id = await waitFor(async () => { const m = (await state()).missions.at(-1); return m && m.id !== before ? m.id : null; }, 60000, 1000);
    if (!id) throw new Error('The Instagram job did not start');
    await sleep(1500);
    await c.click('.seg button:has-text("Line")', 800);
    await sleep(2000);
    await c.snap('belt');
    const bytes = fs.readFileSync(path.join(ASSETS, 'miso.png'));
    await fetch(`${process.env.DEMO_URL || 'http://localhost:4400'}/api/missions/${id}/line/media`, { method: 'POST', headers: { 'X-Office-Request': '1', 'Content-Type': 'image/png' }, body: bytes }).catch(() => {});
    const m = await finish(c, id);
    save({ instaId: id, instaStatus: m?.status, instaCost: m?.costUsd });
    await sleep(2500);
    await c.snap('ready');
    await c.scroll(600, 2600, '.line-body');
    await sleep(1500);
    await c.snap('phone');
    const post = p.locator('button:has-text("Instagram")').first();
    if (await post.count()) await c.hover(post, 900);
    await sleep(2000);
    await c.snap('approve');
    done(await c.stop());
  },

  /** Developer edition: a change to a Git project on its own branch, then the diff on the Code screen. */
  async code() {
    const c = await openClip(clipName('11-code'));
    const p = c.page;
    await c.start();
    await sleep(1000);
    const repo = (await state()).repos?.[0];
    if (!repo) throw new Error('Connect the demo project first');
    await p.selectOption('.repo-pick', repo.id);
    await sleep(800);
    const id = await sendJob(c, 'Add a "Reserve a seat" section under the menu: a short form (name, party size, date) that opens an email to hello@emberandbroth.example.');
    const m = await finish(c, id);
    save({ codeId: id, codeStatus: m?.status, codeCost: m?.costUsd });
    await sleep(2000);
    await c.click('.seg button:has-text("Code")', 900);
    await sleep(2000);
    const job = p.locator('.code-side button').first();
    if (await job.count()) await c.click(job, 800);
    await sleep(2500);
    await c.snap('diff');
    await c.scroll(700, 3500, '.code-body');
    await sleep(1500);
    await c.snap('diff2');
    done(await c.stop());
  },

  async usage() {
    const c = await openClip(clipName('07-usage'));
    await c.start();
    await sleep(900);
    await c.click('.usage-tag', 900);
    await sleep(2200);
    await c.snap('top');
    await c.scroll(520, 2600, '.usage-modal');
    await sleep(900);
    await c.snap('mid');
    await c.scroll(520, 2600, '.usage-modal');
    await sleep(1200);
    await c.click('.usage-modal button:has-text("Close")', 700);
    await sleep(900);
    done(await c.stop());
  },
};

const wanted = process.argv.slice(2);
if (!wanted.length) {
  console.log(`Usage: node clips.mjs <${Object.keys(CLIP).join('|')}> ...`);
  process.exit(1);
}
void api;
for (const name of wanted) {
  if (!CLIP[name]) throw new Error(`No clip called ${name}`);
  console.log(`recording ${name}`);
  await CLIP[name]();
}
