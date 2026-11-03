// Developer edition Git flow on a throwaway repo. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Repos } from '../server/repos.js';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();

test('a code job works on its own branch and never touches main', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-repo-'));
  const app = path.join(root, 'app');
  fs.mkdirSync(app);
  sh(app, 'init', '-q', '-b', 'main');
  sh(app, 'config', 'user.email', 't@example.com');
  sh(app, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(app, 'a.txt'), 'one\n');
  sh(app, 'add', '-A');
  sh(app, 'commit', '-qm', 'init');

  const repos = new Repos({ dataDir: path.join(root, 'data') });
  const repo = await repos.add({ path: app });
  const ws = path.join(root, 'job');
  fs.mkdirSync(ws);
  const job = await repos.startJob(repo.id, ws, 'fix-thing');
  assert.match(job.branch, /^office\/fix-thing-/);

  fs.writeFileSync(path.join(job.dir, 'a.txt'), 'two\n');
  const c = await repos.changes(job);
  assert.deepEqual(c.files.map((f) => [f.status, f.path]), [['M', 'a.txt']]);
  assert.throws(() => repos.readFile(job, '../outside'), /outside the project/);

  await repos.commit(job, 'Change a');
  assert.equal(sh(app, 'show', 'main:a.txt'), 'one', 'main is unchanged');
  assert.equal(sh(app, 'show', `${job.branch}:a.txt`), 'two');
  await assert.rejects(() => repos.push(job), /no remote/);
  await repos.discard(job);
  assert.equal(fs.existsSync(job.dir), false);
});
