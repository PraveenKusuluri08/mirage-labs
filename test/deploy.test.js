import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OFFICE_NO_KEYCHAIN = '1';
const { Deploys, collectFiles, deployNetlify, deployVercel, findOutput, inspectProject, saveToGitHub, siteName } = await import('../server/deploy.js');

function folder(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-deploy-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

/** A fake host: routes "METHOD /path" to a handler and records every call. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opt = {}) => {
    const u = new URL(url);
    const key = `${opt.method ?? 'GET'} ${u.pathname}`;
    calls.push({ key, body: opt.body, headers: opt.headers });
    const hit = Object.entries(routes).find(([k]) => new RegExp(`^${k}$`).test(key));
    if (!hit) return new Response(JSON.stringify({ message: `no route ${key}` }), { status: 404 });
    const [status, data] = await hit[1]({ key, body: opt.body, json: typeof opt.body === 'string' ? JSON.parse(opt.body) : null, headers: opt.headers });
    return new Response(JSON.stringify(data), { status });
  };
  return { fn, calls };
}

test('inspectProject tells a plain site from a framework app', () => {
  const plain = folder({ 'index.html': '<h1>hi</h1>', 'styles.css': '' });
  assert.deepEqual([inspectProject(plain).ok, inspectProject(plain).kind], [true, 'static']);

  const react = folder({ 'package.json': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { react: '18' }, devDependencies: { vite: '5' } }), 'index.html': '' });
  const r = inspectProject(react);
  assert.equal(r.label, 'React app');
  assert.equal(r.spa, true);

  const sub = folder({ 'BLUEPRINT.md': '', 'brew-vue/package.json': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { vue: '3' } }) });
  assert.deepEqual([inspectProject(sub).dir, inspectProject(sub).label], ['brew-vue', 'Vue app']);

  const ng = folder({ 'package.json': JSON.stringify({ scripts: { build: 'ng build' }, dependencies: { '@angular/core': '18' } }) });
  assert.equal(inspectProject(ng).label, 'Angular app');

  const next = folder({ 'package.json': JSON.stringify({ scripts: { build: 'next build' }, dependencies: { next: '15', react: '19' } }), 'next.config.js': 'module.exports = {}' });
  assert.equal(inspectProject(next).ok, false);
  fs.writeFileSync(path.join(next, 'next.config.js'), "module.exports = { output: 'export' }");
  assert.equal(inspectProject(next).ok, true);

  const noBuild = folder({ 'package.json': JSON.stringify({ dependencies: { react: '18' } }) });
  assert.match(inspectProject(noBuild).reason, /no build script/);
  assert.equal(inspectProject(folder({ 'notes.md': '' })).ok, false);
});

test('findOutput finds the built site, Angular sub-folders included', () => {
  const root = folder({ 'dist/brewline/browser/index.html': '', 'dist/brewline/3rdpartylicenses.txt': '' });
  assert.equal(findOutput(root), path.join(root, 'dist/brewline/browser'));
  assert.equal(findOutput(folder({ 'build/index.html': '' })).endsWith('build'), true);
  assert.equal(findOutput(folder({ 'src/index.html': '' })), null);
});

test('collectFiles uploads the site, never the office notes or copies', () => {
  const root = folder({
    'index.html': '<h1>x</h1>', 'styles.css': 'a{}', 'img/logo.svg': '<svg/>', 'data.json': '{}',
    'BLUEPRINT.md': '', 'blueprint.json': '{}', 'CHANGES.md': '', 'package.json': '{}', '.env': 'KEY=1',
    'from-earlier-job/index.html': '', '.skills/x/SKILL.md': '', 'node_modules/a/index.js': '',
  });
  assert.deepEqual(collectFiles(root, 'site').map((f) => f.rel).sort(), ['data.json', 'img/logo.svg', 'index.html', 'styles.css']);
  const code = collectFiles(folder({ 'package.json': '{}', 'src/App.tsx': '', 'dist/index.html': '', '.gitignore': 'node_modules', '.env': 'x', 'TEAM-NOTES.md': '' }), 'code');
  assert.deepEqual(code.map((f) => f.rel).sort(), ['.gitignore', 'package.json', 'src/App.tsx']);
  assert.match(collectFiles(root, 'site')[0].sha1, /^[0-9a-f]{40}$/);
  assert.match(siteName('Brewline: specialty coffee landing!', 'ab12'), /^brewline-specialty-coffee-landing-ab12$/);
});

test('Netlify: creates the site, uploads only the files it asks for, waits until ready', async () => {
  const root = folder({ 'index.html': '<h1>x</h1>', 'styles.css': 'a{}' });
  const files = collectFiles(root, 'site');
  const css = files.find((f) => f.rel === 'styles.css');
  let polls = 0;
  const { fn, calls } = fakeFetch({
    'POST /api/v1/sites': ({ json }) => [201, { id: 's1', name: json.name, ssl_url: `https://${json.name}.netlify.app`, admin_url: 'https://app.netlify.com/sites/x' }],
    'POST /api/v1/sites/s1/deploys': ({ json }) => {
      assert.deepEqual(Object.keys(json.files).sort(), ['/index.html', '/styles.css']);
      return [200, { id: 'd1', state: 'uploading', required: [css.sha1] }];
    },
    'PUT /api/v1/deploys/d1/files/styles.css': () => [200, {}],
    'GET /api/v1/deploys/d1': () => [200, { id: 'd1', state: ++polls > 1 ? 'ready' : 'processing' }],
  });
  const res = await deployNetlify({ token: 't', files, name: 'brewline-ab12', fetch: fn, pollMs: 1 });
  assert.equal(res.url, 'https://brewline-ab12.netlify.app');
  assert.equal(calls.filter((c) => c.key.startsWith('PUT')).length, 1);
  assert.equal(calls[0].headers.Authorization, 'Bearer t');

  // Deploying again reuses the same site.
  const again = fakeFetch({
    'GET /api/v1/sites/s1': () => [200, { id: 's1', name: 'brewline-ab12', ssl_url: 'https://brewline-ab12.netlify.app' }],
    'POST /api/v1/sites/s1/deploys': () => [200, { id: 'd2', state: 'ready', required: [] }],
  });
  await deployNetlify({ token: 't', files, name: 'other', previous: { siteId: 's1' }, fetch: again.fn, pollMs: 1 });
  assert.ok(!again.calls.some((c) => c.key === 'POST /api/v1/sites'));
});

test('Vercel: uploads each file by hash, deploys to production, returns the public address', async () => {
  const files = collectFiles(folder({ 'index.html': '<h1>x</h1>', 'a.js': '1', 'b.js': '1' }), 'site');
  const { fn, calls } = fakeFetch({
    'POST /v2/files': ({ headers }) => (assert.match(headers['x-vercel-digest'], /^[0-9a-f]{40}$/), [200, {}]),
    'POST /v13/deployments': ({ json }) => {
      assert.equal(json.target, 'production');
      assert.equal(json.projectSettings.framework, null);
      assert.deepEqual(json.files.map((f) => f.file).sort(), ['a.js', 'b.js', 'index.html']);
      return [200, { id: 'dpl_1', name: json.name, readyState: 'BUILDING', url: 'brewline-x1y2-me.vercel.app' }];
    },
    'GET /v13/deployments/dpl_1': () => [200, { id: 'dpl_1', name: 'brewline', readyState: 'READY', url: 'brewline-x1y2-me.vercel.app', alias: ['brewline.vercel.app'] }],
  });
  const res = await deployVercel({ token: 't', files, name: 'brewline', fetch: fn, pollMs: 1 });
  assert.equal(res.url, 'https://brewline.vercel.app');
  // a.js and b.js are the same bytes, so they upload once.
  assert.equal(calls.filter((c) => c.key === 'POST /v2/files').length, 2);
});

test('GitHub: makes a private repo and commits exactly the given files', async () => {
  const files = collectFiles(folder({ 'index.html': '<h1>x</h1>', 'README.md': '# Brewline', 'BLUEPRINT.md': '' }), 'code');
  const { fn, calls } = fakeFetch({
    'GET /user': () => [200, { login: 'me' }],
    'POST /user/repos': ({ json }) => (assert.equal(json.private, true), [201, { full_name: `me/${json.name}`, html_url: `https://github.com/me/${json.name}`, default_branch: 'main', private: true }]),
    'GET /repos/me/brewline/git/ref/heads/main': () => [200, { object: { sha: 'init' } }],
    'POST /repos/me/brewline/git/blobs': () => [201, { sha: 'blob' }],
    'POST /repos/me/brewline/git/trees': ({ json }) => (assert.equal(json.base_tree, undefined), [201, { sha: 'tree1' }]),
    'POST /repos/me/brewline/git/commits': ({ json }) => (assert.deepEqual(json.parents, ['init']), [201, { sha: 'c1' }]),
    'PATCH /repos/me/brewline/git/refs/heads/main': ({ json }) => (assert.equal(json.sha, 'c1'), [200, {}]),
  });
  const res = await saveToGitHub({ token: 't', files, name: 'brewline', fetch: fn });
  assert.deepEqual([res.repo, res.private], ['me/brewline', true]);
  assert.equal(calls.filter((c) => c.key.endsWith('/blobs')).length, 2);
});

test('Deploys checks a token with the host before keeping it, and the site builds and goes live', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-deploy-data-'));
  const { fn } = fakeFetch({
    'GET /api/v1/user': ({ headers }) => (headers.Authorization === 'Bearer good' ? [200, { full_name: 'Praveen' }] : [401, { message: 'nope' }]),
    'POST /api/v1/sites': ({ json }) => [201, { id: 's1', name: json.name, ssl_url: `https://${json.name}.netlify.app` }],
    'POST /api/v1/sites/s1/deploys': ({ json }) => (assert.ok(json.files['/_redirects'] === undefined), [200, { id: 'd1', state: 'ready', required: [] }]),
  });
  const d = new Deploys({ dataDir, fetch: fn });
  await assert.rejects(() => d.setToken('netlify', 'bad'), /did not accept/);
  await d.setToken('netlify', 'good');
  const host = d.publicState().hosts.find((h) => h.id === 'netlify');
  assert.deepEqual([host.connected, host.account], [true, 'Praveen']);
  assert.equal(new Deploys({ dataDir, fetch: fn }).token('netlify'), 'good');

  const site = folder({ 'index.html': '<h1>x</h1>', 'BLUEPRINT.md': '' });
  const res = await d.goLive('netlify', { folder: site, project: inspectProject(site), name: 'brewline-ab12' });
  assert.equal(res.url, 'https://brewline-ab12.netlify.app');
  await assert.rejects(() => d.goLive('vercel', { folder: site, project: inspectProject(site), name: 'x' }), /Connect Vercel first/);
  await d.setToken('netlify', '');
  assert.equal(d.publicState().hosts.find((h) => h.id === 'netlify').connected, false);
});
