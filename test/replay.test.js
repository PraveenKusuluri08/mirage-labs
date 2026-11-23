import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPLAY_FILE, addBadge, buildReplay, loadReplay, pace, renderReplayHtml, saveReplay, scrub } from '../server/replay.js';

const people = {
  maya: { name: 'Maya', role: 'Manager', team: 'management', shirt: '#a855f7' },
  sofia: { name: 'Sofia', role: 'Engineer', team: 'execution', shirt: '#f97316' },
  diego: { name: 'Diego', role: 'QA', team: 'quality', shirt: '#22c55e' },
};
const teams = { management: { name: 'Management', color: '#a855f7' }, execution: { name: 'Execution', color: '#f97316' }, quality: { name: 'Quality', color: '#22c55e' } };
const t0 = 1_700_000_000_000;
const mission = { id: 'm1', prompt: 'Build a landing page for Brewline', status: 'done', createdAt: t0, finishedAt: t0 + 600_000, costUsd: 1.664, result: { headline: 'Brewline is ready', verdict: 'ready' }, deploy: { sites: { vercel: { url: 'https://brewline.vercel.app', at: t0 + 700_000 } } } };
const tasks = [
  { missionId: 'm1', agentId: 'maya', kind: 'plan', title: 'plan', status: 'done', startedAt: t0 + 1000, finishedAt: t0 + 5000, costUsd: 0.01 },
  { missionId: 'm1', agentId: 'sofia', kind: 'work', title: 'Build the page', status: 'done', startedAt: t0 + 6000, finishedAt: t0 + 300_000, costUsd: 1.2 },
  { missionId: 'm1', agentId: 'diego', kind: 'work', title: 'Check the page', status: 'failed', startedAt: t0 + 310_000, finishedAt: t0 + 400_000, costUsd: 0.1 },
  { missionId: 'm1', agentId: 'sofia', kind: 'chat', title: 'side chat', status: 'done', startedAt: t0 + 2000, finishedAt: t0 + 3000 },
  { missionId: 'other', agentId: 'sofia', kind: 'work', title: 'Someone else', status: 'done', startedAt: t0, finishedAt: t0 + 1 },
];
const messages = [
  { missionId: 'm1', from: 'maya', to: 'sofia', kind: 'assignment', summary: 'Build it. Key sk-ant-api03-abcdefghijklmnop, mail me at a@b.com, file /Users/me/Mirage Labs/x/index.html', t: t0 + 5500 },
  { missionId: 'm1', from: 'diego', to: 'sofia', kind: 'review', summary: 'The menu does not open on phones', t: t0 + 390_000 },
  { missionId: 'm1', from: 'sofia', to: 'sofia', kind: 'note', summary: 'self', t: t0 + 391_000 },
  { missionId: 'm1', from: 'leo', to: 'maya', kind: 'chat', summary: 'break room chatter', t: t0 + 392_000 },
];

test('a replay tells the job as a story, with only this job and only the people in it', () => {
  const r = buildReplay({ mission, tasks, messages, people, teams });
  assert.deepEqual(r.cast.map((p) => p.id).sort(), ['diego', 'maya', 'sofia']);
  assert.deepEqual(r.events.map((e) => e.type), ['start', 'work', 'done', 'say', 'work', 'done', 'work', 'say', 'failed', 'end']);
  assert.equal(r.events[0].at, 0);
  assert.equal(r.events[1].text, 'Planning the job');
  assert.equal(r.costUsd, 1.66);
  assert.equal(r.liveUrl, 'https://brewline.vercel.app');
  assert.deepEqual(r.counts, { people: 3, messages: 2, steps: 3, fixes: 1 });
  assert.equal(r.events.at(-1).text, 'Brewline is ready');
});

test('keys, email addresses and local paths never reach the replay', () => {
  const r = buildReplay({ mission, tasks, messages, people, teams });
  const all = JSON.stringify(r);
  assert.ok(!all.includes('sk-ant') && !all.includes('a@b.com') && !all.includes('/Users/'));
  assert.match(scrub('token ghp_abcdefghijklmnopqrstu and /Users/me/site/index.html'), /token \[hidden\] and index\.html/);
});

test('any job plays in a watchable time, and a long one is thinned without losing the work', () => {
  const chatter = Array.from({ length: 400 }, (_, i) => ({ missionId: 'm1', from: 'maya', to: 'sofia', kind: 'handoff', summary: `note ${i}`, t: t0 + 10_000 + i }));
  const r = buildReplay({ mission, tasks, messages: chatter, people, teams });
  assert.ok(r.events.length <= 140);
  assert.equal(r.events.filter((e) => e.type === 'work').length, 3);
  const s = pace(r.events);
  assert.ok(s.every((v, i) => i === 0 || v >= s[i - 1]));
  assert.ok(s.at(-1) < 360, `played in ${s.at(-1)}s`);
});

test('the replay page is one self-contained file that can\'t be broken out of', () => {
  const evil = { ...mission, prompt: 'Build </script><script>alert(1)</script> a site' };
  const html = renderReplayHtml(buildReplay({ mission: evil, tasks, messages, people, teams }));
  assert.ok(!html.includes('</script><script>alert(1)'));
  assert.ok(!/<script[^>]+src=/.test(html), 'no outside scripts');
  assert.match(html, /Build yours with Mirage Labs/);
});

test('the badge goes in once, before the closing body tag', () => {
  const once = addBadge('<html><body><p>hi</p></body></html>');
  assert.match(once, new RegExp(`href="/${REPLAY_FILE}"[^]*</body></html>$`));
  assert.equal(addBadge(once), once);
  assert.match(addBadge('<p>no body</p>'), /watch how<\/a>$/);
});

test('a saved replay can be read back after the office forgets the job', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-'));
  const r = buildReplay({ mission, tasks, messages, people, teams });
  saveReplay(dir, r);
  assert.deepEqual(loadReplay(dir, 'm1'), r);
  assert.equal(loadReplay(dir, 'missing'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
