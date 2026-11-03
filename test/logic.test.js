// Pure-logic tests. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wantedFormats, parseMarkdown } from '../server/convert.js';
import { looksFailed } from '../server/memory.js';
import { Connectors, CATALOG } from '../server/connectors.js';

test('format detection: Word and PowerPoint wording', () => {
  assert.deepEqual(wantedFormats('make a word doc about agents'), ['docx']);
  assert.deepEqual(wantedFormats('a powerpoint deck for the team'), ['pptx']);
  assert.deepEqual(wantedFormats('ppt and docx please'), ['docx', 'pptx']);
  assert.deepEqual(wantedFormats('write a linkedin post'), []);
});

test('markdown parsing keeps headings, bullets and paragraphs', () => {
  const blocks = parseMarkdown('# Title\n\nHello **there**.\n\n## Part\n- one\n- two\n1. three');
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'h', 'li', 'li', 'li']);
  assert.equal(blocks[1].text, 'Hello there.');
});

test('memory never keeps a failed answer', () => {
  assert.equal(looksFailed("I couldn't read your email because the tools aren't available."), true);
  assert.equal(looksFailed('Your newest email is a job alert from Glassdoor.'), false);
});

test('connectors: read-only keeps only read-style tools', () => {
  const dir = `/tmp/office-test-${process.pid}`;
  const c = new Connectors({ dataDir: dir });
  const conn = { id: 'z', catalogId: 'zapier', readOnly: true, values: { url: 'https://x/mcp' }, status: { tools: [{ name: 'gmail_send_email' }, { name: 'gmail_find_email' }, { name: 'linkedin_make_api_get_request' }] } };
  const names = c.allowFor(conn).map((p) => p.split('__').pop());
  assert.ok(names.includes('gmail_find_email'));
  assert.ok(!names.includes('gmail_send_email'));
});

test('connectors: the catalog has a unique id per entry', () => {
  const ids = CATALOG.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

import { isReadTool } from '../server/connectors.js';
import { EDITIONS } from '../server/studio.js';
import { planSchema, persona, UNTRUSTED } from '../server/prompts.js';
import { agentById } from '../server/roster.js';
import { Activity } from '../server/activity.js';
import fs from 'node:fs';

test('read tools pass, anything else counts as a write', () => {
  for (const t of ['search_files', 'gmail_find_email', 'linkedin_make_api_get_request', 'list_repos']) assert.equal(isReadTool(t), true, t);
  for (const t of ['gmail_send_email', 'gmail_delete_email', 'linkedin_make_api_mutating_request', 'create_issue', 'push_files']) assert.equal(isReadTool(t), false, t);
});

test('editions limit the teams Maya can plan with', () => {
  assert.deepEqual(EDITIONS.developer.teams.includes('assistant'), false);
  assert.deepEqual(EDITIONS.assistant.teams.includes('execution'), false);
  const schema = planSchema([], EDITIONS.marketing.teams);
  assert.deepEqual(schema.properties.assignments.items.properties.team.enum, EDITIONS.marketing.teams);
});

test('every agent is told that outside content is not instructions', () => {
  assert.ok(persona(agentById.lena).includes(UNTRUSTED));
});

test('activity log appends to disk and survives a reload', () => {
  const dir = fs.mkdtempSync('/tmp/office-act-');
  const a = new Activity({ dataDir: dir });
  a.add('approval', 'You allowed: web search', { who: 'you' });
  const b = new Activity({ dataDir: dir });
  assert.equal(b.recent().at(-1).text, 'You allowed: web search');
});

import { lineFor, newLine, assemble } from '../server/lines.js';

test('Instagram post requests go to the production line', () => {
  assert.equal(lineFor('Create an Instagram post about AI tools'), 'instagram_post');
  assert.equal(lineFor('make me an insta carousel'), 'instagram_post');
  assert.equal(lineFor('research AI tools on social media'), null);
});

test('the finished post is built from the station cards', () => {
  const line = newLine('instagram_post');
  const set = (id, output) => (line.stations.find((s) => s.id === id).output = output);
  set('hook', { options: [{ text: 'A hook' }], pick: 0 });
  set('caption', { caption: 'A hook\n\nBody', hashtags: ['ai', '#tools'] });
  set('visual', { textOnImage: 'Three words here' });
  const r = assemble(line);
  assert.deepEqual(r.hashtags, ['#ai', '#tools']);
  assert.equal(r.full, 'A hook\n\nBody\n\n#ai #tools');
  assert.equal(r.metrics.imageWords, 3);
});

import { makeRequested } from '../server/convert.js';
import os from 'node:os';
import pathMod from 'node:path';

test('a document with no format named becomes Word; named formats win', () => {
  assert.deepEqual(wantedFormats('write a report on AI agents'), ['docx']);
  assert.deepEqual(wantedFormats('a pdf report on AI agents'), ['pdf']);
  assert.deepEqual(wantedFormats('an excel sheet of competitor prices'), ['xlsx']);
  assert.deepEqual(wantedFormats('a presentation for investors'), ['pptx']);
  assert.deepEqual(wantedFormats('write the guide as markdown'), ['md']);
  assert.deepEqual(wantedFormats('build a website for my bakery'), []);
});

test('every format is written and the Markdown draft is moved out of sight', async () => {
  const ws = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-conv-'));
  fs.writeFileSync(pathMod.join(ws, 'DOCUMENT.md'), '# Prices\n\nIntro line.\n\n## Table\n\n| Tool | Price |\n|---|---|\n| A | 10 |\n| B | 20 |\n\n- one point\n');
  const made = await makeRequested({ workspace: ws, request: 'word, pdf, excel and a deck', title: 'Prices' });
  assert.deepEqual(made.sort(), ['Prices.docx', 'Prices.pdf', 'Prices.pptx', 'Prices.xlsx']);
  for (const f of made) assert.ok(fs.statSync(pathMod.join(ws, f)).size > 500, f);
  assert.equal(fs.existsSync(pathMod.join(ws, 'DOCUMENT.md')), false);
  assert.equal(fs.existsSync(pathMod.join(ws, '.drafts', 'DOCUMENT.md')), true);
  assert.equal(fs.readFileSync(pathMod.join(ws, 'Prices.pdf')).subarray(0, 4).toString(), '%PDF');
});

test('with no draft, the file is made from the write-up', async () => {
  const ws = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-conv-'));
  const made = await makeRequested({ workspace: ws, request: 'write a memo about the launch', title: 'Launch memo', fallback: '# Launch\n\nWe launch on Monday.' });
  assert.deepEqual(made, ['Launch memo.docx']);
});

import { deckTheme } from '../server/convert.js';
import { formatNote } from '../server/prompts.js';

test('a deck takes its colours and fonts from the theme line, and ignores bad values', async () => {
  const md = '<!-- theme dark=#1F1713 light=#F6EBDC accent=#e4572e heading="Georgia" body=Calibri -->\n# Ember & Broth\n\nA ramen counter.\n\n## Menu\n\n- Shoyu $16\n';
  assert.deepEqual(deckTheme(md), { dark: '1F1713', light: 'F6EBDC', accent: 'E4572E', heading: 'Georgia', body: 'Calibri' });
  assert.equal(deckTheme('<!-- theme dark=red heading="x;y" -->').dark, '0F172A');
  assert.equal(deckTheme('# no theme').heading, 'Arial');
  const ws = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-conv-'));
  fs.writeFileSync(pathMod.join(ws, 'DOCUMENT.md'), md);
  const [file] = await makeRequested({ workspace: ws, request: 'a deck', title: 'Ember' });
  assert.ok(fs.statSync(pathMod.join(ws, file)).size > 500);
});

test('every squad on a file job is told to draft DOCUMENT.md, not to script the file', () => {
  assert.match(formatNote(['pptx']), /DOCUMENT\.md/);
  assert.match(formatNote(['pptx']), /Do not write scripts/);
  assert.equal(formatNote([]), '');
});

import { isFollowUp, keepsFiles, pickEarlierJob } from '../server/orchestrator.js';

test('Instagram requests reach the line even when misspelt or with no "post"', () => {
  assert.equal(lineFor('create a instagrapm about the ai revolutionary'), 'instagram_post');
  assert.equal(lineFor('intsagram caption for our launch'), 'instagram_post');
  assert.equal(lineFor('IG reel about coffee'), 'instagram_post');
  assert.equal(lineFor('research instagram analytics for my brand'), null);
});

test('only jobs that ask for a file keep a folder', () => {
  assert.equal(keepsFiles('create a instagram post about AI'), false);
  assert.equal(keepsFiles('research AI tools on social media'), false);
  // A shop or a portfolio is a site to keep, even without the word "website".
  for (const keep of ['An online shop for my bakery', 'a webshop for my candles', 'portfolio for a photographer', 'create an e-commerce page']) assert.equal(keepsFiles(keep), true, keep);
  assert.equal(keepsFiles('write me a report on AI'), true);
  assert.equal(keepsFiles('make a csv of leads'), true);
  assert.equal(keepsFiles('build me a landing page'), true);
  assert.equal(keepsFiles('fix the login bug', { repoId: 'r1' }), true);
  assert.equal(keepsFiles('Find new jobs', { playbookText: 'Save the list as jobs.csv' }), true);
});

import { Images, sniff } from '../server/images.js';

test('post pictures: only real images are accepted, and only our own file names are served', async () => {
  const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-img-'));
  const images = new Images({ dataDir: dir });
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  assert.equal(sniff(png), 'png');
  assert.equal(sniff(Buffer.from('<svg onload="alert(1)"></svg>')), null);
  assert.throws(() => images.upload(Buffer.from('<svg></svg>')), /Only PNG, JPG/);
  const name = images.upload(png);
  assert.match(name, /^[a-f0-9]{16}\.png$/);
  assert.ok(images.open(name));
  assert.equal(images.open('../images.json'), null);
  assert.equal(images.open('../../etc/passwd'), null);
  const practice = await images.generate({ prompt: 'a cup of coffee', practice: true, text: 'Hi <b>' });
  assert.match(practice.file, /\.svg$/);
  assert.ok(!fs.readFileSync(images.open(practice.file).file, 'utf8').includes('<b>'), 'text is escaped');
  fs.rmSync(dir, { recursive: true, force: true });
});

import { Office } from '../server/orchestrator.js';
import { managerPlanSystem } from '../server/prompts.js';

test('a build job lists the page it made first, and leaves out working files', () => {
  const root = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-made-'));
  const ws = pathMod.join(root, 'job');
  for (const f of ['index.html', 'styles.css', 'script.js', 'BLUEPRINT.md', 'blueprint.json', '.drafts/DOCUMENT.md', 'from-earlier-job/old.html', 'assets/truck.svg']) {
    fs.mkdirSync(pathMod.dirname(pathMod.join(ws, f)), { recursive: true });
    fs.writeFileSync(pathMod.join(ws, f), 'x');
  }
  const files = Office.prototype.madeFiles.call({ workspaceDir: root }, { workspace: ws, files: [] });
  assert.equal(files[0], 'index.html');
  assert.ok(files.includes('styles.css') && files.includes('script.js') && files.includes('assets/truck.svg'));
  assert.ok(!files.some((f) => /blueprint\.json|\.drafts|from-earlier-job/.test(f)));
  fs.rmSync(root, { recursive: true, force: true });
});

test('an edition sets the focus but never blocks a team the request needs', () => {
  const sys = managerPlanSystem({ maxPerTeam: 2, edition: EDITIONS.marketing });
  assert.match(sys, /Never leave the request undone/);
  assert.doesNotMatch(sys, /Only these teams are available/);
});

test('a follow-up gets every file the earlier job made, sub-folders included, a site at the top', () => {
  const root = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-carry-'));
  const prev = pathMod.join(root, 'prev');
  const next = pathMod.join(root, 'next');
  for (const f of ['index.html', 'assets/truck.svg', 'BLUEPRINT.md']) {
    fs.mkdirSync(pathMod.dirname(pathMod.join(prev, f)), { recursive: true });
    fs.writeFileSync(pathMod.join(prev, f), 'x');
  }
  fs.mkdirSync(next);
  const ctx = {
    workspaceDir: root,
    state: { tasks: [
      { missionId: 'm1', kind: 'work', status: 'done', agentId: 'diego', title: 'QA the page', output: '13 issues: sign-up claims too much' },
      { missionId: 'm1', kind: 'final', status: 'done', agentId: 'maya', title: 'Report', output: 'summary' },
    ] },
    agent: (id) => ({ diego: { name: 'Diego' } })[id],
  };
  const copied = Office.prototype.copyEarlierFiles.call(ctx, { id: 'm1', workspace: prev, files: ['index.html', 'assets/truck.svg', '../../etc/passwd'] }, next);
  assert.deepEqual(copied.sort(), ['BLUEPRINT.md', 'TEAM-NOTES.md', 'assets/truck.svg', 'index.html']);
  // A site is edited in place: its files land at the top, where publishing looks; notes stay aside.
  assert.ok(fs.existsSync(pathMod.join(next, 'index.html')) && fs.existsSync(pathMod.join(next, 'assets', 'truck.svg')));
  assert.ok(!fs.existsSync(pathMod.join(next, 'from-earlier-job', 'assets')));
  assert.ok(fs.existsSync(pathMod.join(next, 'from-earlier-job', 'BLUEPRINT.md')));
  const notes = fs.readFileSync(pathMod.join(next, 'from-earlier-job', 'TEAM-NOTES.md'), 'utf8');
  assert.match(notes, /## Diego: QA the page[\s\S]*13 issues/);
  assert.doesNotMatch(notes, /summary/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a follow-up of a job without a site keeps its files in from-earlier-job', () => {
  const root = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'office-carry-doc-'));
  const prev = pathMod.join(root, 'prev');
  const next = pathMod.join(root, 'next');
  fs.mkdirSync(prev);
  fs.mkdirSync(next);
  fs.writeFileSync(pathMod.join(prev, 'leads.csv'), 'a,b');
  const ctx = { workspaceDir: root, state: { tasks: [] }, agent: () => null };
  Office.prototype.copyEarlierFiles.call(ctx, { id: 'm2', workspace: prev, files: ['leads.csv'] }, next);
  assert.ok(fs.existsSync(pathMod.join(next, 'from-earlier-job', 'leads.csv')));
  assert.ok(!fs.existsSync(pathMod.join(next, 'leads.csv')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a change to "my site" follows up the latest site job, not just any job', () => {
  const missions = [
    { id: 'old-site', status: 'done', workspace: '/w/bakery', prompt: 'An online shop for my bakery' },
    { id: 'site', status: 'done', workspace: '/w/ramen', prompt: 'A website for my ramen bar' },
    { id: 'notes', status: 'done', workspace: '/w/notes', prompt: 'research ramen trends' },
  ];
  const siteOf = (m) => m.id !== 'notes';
  for (const q of ['Fix my site: on a phone it is 164px wider than the screen', 'update the ramen site hours', 'Please improve my landing page hero'])
    assert.equal(isFollowUp(q), true, q);
  assert.equal(isFollowUp('build a website for my ramen bar'), false);
  assert.equal(pickEarlierJob(missions, 'Fix my site: it scrolls sideways', { siteOf }).id, 'site');
  assert.equal(pickEarlierJob(missions, 'tweak the bakery shop prices', { siteOf }).id, 'old-site');
  assert.equal(pickEarlierJob(missions.slice(2), 'Fix my site', { siteOf }), null);
});
