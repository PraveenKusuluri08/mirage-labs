import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OFFICE_NO_KEYCHAIN = '1';
const { Previews, checkSite, fingerprint, serveFolder, stageSite } = await import('../server/sitecheck.js');
const { Office } = await import('../server/orchestrator.js');

const HAS_CHROME = fs.existsSync('/Applications/Google Chrome.app') || Boolean(process.env.CI_HAS_CHROME);

function site(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-site-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

const PAGE = (form, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="x"><title>Test</title></head><body><main><h1>Hi</h1>${form}<p id="msg" role="status"></p></main><script>${script}</script></body></html>`;

const GOOD = PAGE(
  '<form id="f"><label>Email <input type="email" name="email" required></label><button type="submit" style="min-height:44px;min-width:88px">Join</button></form><img id="viewer" src="" alt="">',
  "document.getElementById('f').addEventListener('submit',e=>{e.preventDefault();document.getElementById('msg').textContent=\"Thanks, you're on the list\"})",
);
const BAD = PAGE(
  '<form id="f" novalidate><input name="email" placeholder="Email"><button type="submit">Join</button></form><a href="/nope.html" style="display:block">Gone</a>',
  "document.getElementById('f').addEventListener('submit',e=>{e.preventDefault();document.getElementById('msg').textContent=\"Thanks, you're on the list!\"})",
);
const FAST = { latency: 20, kbps: 8000 };

test('the preview server serves only the site folder, read-only', async () => {
  const dir = site({ 'index.html': 'home', 'a/b.css': 'x{}' });
  fs.writeFileSync(path.join(path.dirname(dir), 'outside-secret.txt'), 'secret');
  const srv = await serveFolder(dir, { host: '127.0.0.1' });
  const get = (p, o) => fetch(`http://127.0.0.1:${srv.port}${p}`, o);
  assert.equal(await (await get('/')).text(), 'home');
  assert.equal(await (await get('/a/b.css')).text(), 'x{}');
  assert.equal((await get('/nope')).status, 404);
  assert.notEqual(await (await get('/%2e%2e/outside-secret.txt')).text(), 'secret');
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  await srv.close();
});

test('the fingerprint changes when the site changes, and ignores the office’s notes', () => {
  const dir = site({ 'index.html': 'a', 'styles.css': 'b', 'BLUEPRINT.md': 'notes' });
  const project = { kind: 'static' };
  const before = fingerprint(dir, project);
  fs.writeFileSync(path.join(dir, 'BLUEPRINT.md'), 'changed notes');
  assert.equal(fingerprint(dir, project), before);
  fs.writeFileSync(path.join(dir, 'styles.css'), 'c');
  assert.notEqual(fingerprint(dir, project), before);
});

test('stageSite leaves the office’s notes out of the preview, and previews make a phone link', async () => {
  const dir = site({ 'index.html': 'home', 'BLUEPRINT.md': 'secret plan', 'blueprint.json': '{}' });
  const staged = stageSite(dir, 'test-job');
  assert.deepEqual(fs.readdirSync(staged), ['index.html']);
  const previews = new Previews();
  const p = await previews.start('test-job', staged);
  assert.match(p.localUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  if (p.url) assert.match(p.qr, /^data:image\/png;base64,/);
  assert.equal((await fetch(p.localUrl)).status, 200);
  await previews.stop('test-job');
  await assert.rejects(() => fetch(p.localUrl));
});

test('going live is gated on a real phone, a fresh test and no failed checks', () => {
  const dir = site({ 'index.html': 'a' });
  const project = { kind: 'static' };
  const gate = (m, o = {}) => Office.prototype.liveGate.call({}, m, o);
  const m = { workspace: dir, deploy: { project, report: { summary: { fail: 0 } }, phone: null } };
  assert.throws(() => gate(m), /real phone/);
  m.deploy.phone = { fingerprint: fingerprint(dir, project) };
  assert.doesNotThrow(() => gate(m));
  m.deploy.report.summary.fail = 2;
  assert.throws(() => gate(m), /2 checks failed/);
  assert.doesNotThrow(() => gate(m, { force: true }));
  fs.writeFileSync(path.join(dir, 'index.html'), 'changed');
  assert.throws(() => gate(m, { force: true }), /changed since you tested/);
});

test('checkSite passes a well-made site and catches the dull problems on a bad one', { skip: !HAS_CHROME, timeout: 120000 }, async () => {
  const run = async (files) => {
    const srv = await serveFolder(site(files), { host: '127.0.0.1' });
    try {
      return await checkSite({ url: `http://127.0.0.1:${srv.port}/`, profile: FAST });
    } finally {
      await srv.close();
    }
  };
  const status = (r, id) => r.checks.find((c) => c.id === id)?.status;

  const good = await run({ 'index.html': GOOD });
  assert.equal(good.summary.fail, 0, JSON.stringify(good.checks.filter((c) => c.status === 'fail')));
  // A picture viewer with no address yet is not a missing picture.
  assert.equal(status(good, 'images'), 'pass');
  assert.equal(status(good, 'form-1-empty'), 'pass');
  assert.equal(status(good, 'form-1-badEmail'), 'pass');
  assert.equal(status(good, 'form-1-valid'), 'pass');

  const bad = await run({ 'index.html': BAD, 'big.bin': 'x' });
  assert.equal(status(bad, 'form-1-empty'), 'fail');
  assert.equal(status(bad, 'form-1-badEmail'), 'fail');
  assert.equal(status(bad, 'links'), 'fail');
  assert.equal(status(bad, 'labels'), 'warn');
  assert.ok(bad.summary.fail >= 3);
});

test('checkSite catches a page that scrolls sideways and a heavy picture', { skip: !HAS_CHROME, timeout: 120000 }, async () => {
  const dir = site({ 'index.html': PAGE('<div style="width:900px;height:20px;background:#ccc">wide</div><img src="photo.jpg" alt="a photo" width="50">'), 'photo.jpg': '' });
  fs.writeFileSync(path.join(dir, 'photo.jpg'), Buffer.alloc(700 * 1024, 1));
  const srv = await serveFolder(dir, { host: '127.0.0.1' });
  try {
    const r = await checkSite({ url: `http://127.0.0.1:${srv.port}/`, profile: FAST });
    assert.equal(r.checks.find((c) => c.id === 'fit').status, 'fail');
    assert.equal(r.checks.find((c) => c.id === 'weight').status, 'warn');
    assert.match(r.checks.find((c) => c.id === 'weight').detail, /photo\.jpg/);
  } finally {
    await srv.close();
  }
});
