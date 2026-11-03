import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CAREER_SYSTEM, Careers, careerCard, careerPrompt, findProjectRoot, parsePipeline, parseTracker, reportInfo } from '../server/careers.js';

test('parsePipeline reads pending and done jobs with their details', () => {
  const { pending, done } = parsePipeline(`# Pipeline
## Pending
- [ ] https://jobs.ashbyhq.com/deepgram/9 | Deepgram | Applied ML Engineer | USA - Remote | 155000-245000 USD | posted: 2026-09-14
- [ ] https://job-boards.greenhouse.io/vercel/jobs/6 | Vercel | ML Engineer, Trust & Safety | Hybrid - SF | posted: 2026-10-09
- [x] ~~Acme | Old role~~ — oferta nieaktywna
`);
  assert.equal(pending.length, 2);
  assert.deepEqual(pending[0], { url: 'https://jobs.ashbyhq.com/deepgram/9', company: 'Deepgram', role: 'Applied ML Engineer', location: 'USA - Remote', salary: '155000-245000 USD', posted: '2026-09-14' });
  assert.equal(pending[1].salary, '');
  assert.equal(done.length, 1);
});

test('parseTracker reads the applications table', () => {
  const rows = parseTracker(`# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-10-28 | Pinecone | Applied AI Engineer | 4.3/5 | Evaluated | ✅ | [001](reports/001-pinecone-2026-10-28.md) | strong RAG fit |
`);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].company, rows[0].status, rows[0].report, rows[0].score], ['Pinecone', 'Evaluated', 'reports/001-pinecone-2026-10-28.md', '4.3/5']);
  assert.deepEqual(parseTracker('# Applications Tracker\n\n| # | Date |\n|---|---|\n'), []);
});

test('reportInfo finds company, role and score', () => {
  const r = reportInfo('001-pinecone-2026-10-28.md', '# Evaluation: Pinecone — Applied AI Engineer (Full-Stack)\n\n**Date:** 2026-10-28\n**URL:** https://jobs.ashbyhq.com/pinecone/x\n**Score:** 4.3/5\n');
  assert.deepEqual([r.company, r.role, r.score, r.num, r.date, r.url], ['Pinecone', 'Applied AI Engineer (Full-Stack)', 4.3, '001', '2026-10-28', 'https://jobs.ashbyhq.com/pinecone/x']);
  assert.equal(reportInfo('002-acme-2026-10-01.md', '# Acme\nno score').score, null);
});

test('the desk finds career-ops and builds safe requests', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-careers-'));
  const project = path.join(home, '.claude/plugins/cache/career-ops/career-ops/1.0.0');
  fs.mkdirSync(path.join(project, 'modes'), { recursive: true });
  fs.writeFileSync(path.join(project, 'AGENTS.md'), '');
  fs.writeFileSync(path.join(project, 'package.json'), '{"version":"1.0.0"}');
  fs.writeFileSync(path.join(project, 'path-resolver.mjs'), `export const getCareerOpsRoot = () => ${JSON.stringify(path.join(home, 'career-ops-data'))};`);
  fs.mkdirSync(path.join(home, '.claude/plugins'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'career-ops@career-ops': [{ installPath: project }] } }));
  const data = path.join(home, 'career-ops-data');
  fs.mkdirSync(path.join(data, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(data, 'reports', '001-pinecone-2026-10-28.md'), '# Pinecone — AI Engineer\n**Score:** 4.1/5');
  fs.writeFileSync(path.join(data, 'secret.txt'), 'no');
  fs.writeFileSync(path.join(data, 'reports', '002-RESERVED.md'), '');

  assert.equal(findProjectRoot(home), project);
  const c = new Careers({ home });
  const o = c.overview();
  assert.deepEqual([o.found, o.version, o.reports.length, o.reports[0].score], [true, '1.0.0', 1, 4.1]);

  assert.throws(() => c.request('evaluate', {}), /Paste a job link/);
  assert.throws(() => c.request('pdf', { report: '../secret.txt' }), /Pick an evaluated job/);
  assert.throws(() => c.request('nope'), /No such career action/);
  const req = c.request('evaluate', { text: 'https://jobs.ashbyhq.com/pinecone/x' });
  assert.equal(req.label, 'Evaluate ashbyhq.com job');
  const prompt = careerPrompt(req);
  assert.match(prompt, /auto-pipeline/);
  assert.ok(prompt.includes(`PROJECT_ROOT = ${project}`) && prompt.includes(`DATA_ROOT = ${data}`));
  assert.match(CAREER_SYSTEM, /Never submit an application/);
  assert.match(c.request('pipeline', { count: 50 }).detail, /at most 10/);

  assert.ok(c.file('reports/001-pinecone-2026-10-28.md').endsWith('.md'));
  assert.throws(() => c.file('secret.txt'), /No such file/);
  assert.throws(() => c.file('reports/../secret.txt'), /No such file/);
});

test('careerCard turns the closing bullets into the result card', () => {
  const c = careerCard(`- **Result: 4.4/5. Recommendation: apply.** Pays $190K–$270K plus equity.
- **Why it fits:** RAG and agents in production.
- **Weak spots:** little frontend.
- **Next step:** apply yourself on the Ashby page.

Sources: [Levels.fyi](https://www.levels.fyi/x)`, null);
  assert.equal(c.headline, 'Result: 4.4/5. Recommendation: apply');
  assert.deepEqual(c.numbers.map((n) => n.value), ['4.4/5', '$190K–$270K']);
  assert.deepEqual(c.highlights.map((h) => h.icon), ['✅', '⚠️']);
  assert.match(c.next.detail, /Ashby/);
  assert.equal(c.sources[0].url, 'https://www.levels.fyi/x');
  const stopped = careerCard('Could not read it.\nneeds_confirmation: jd_unavailable https://x - paste the JD text', { gate: 'jd_unavailable', detail: 'https://x - paste the JD text' });
  assert.deepEqual([stopped.verdict, stopped.next.label], ['blocked', 'Needs you']);
});
