import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capRaise, costHistory, countChanges, digestFolder, isFixRequest, loopCheck, quoteJob, tierOf } from '../server/quote.js';
import { Office } from '../server/orchestrator.js';

const cfg = { workerModel: 'haiku', teamModels: { research: 'haiku', execution: 'sonnet', quality: 'haiku', design: 'haiku' } };
const plan = [
  { team: 'research', squad: 'Research', members: [{}] },
  { team: 'design', squad: 'Design', members: [{}] },
  { team: 'execution', squad: 'Build', members: [{}, {}] },
  { team: 'quality', squad: 'QA', members: [{}] },
];

test('a quote prices every planned step, and the cap always leaves room above the estimate', () => {
  const q = quoteJob({ assignments: plan, cfg, spentUsd: 0.01, blueprint: true });
  assert.equal(q.basis, 'typical');
  assert.deepEqual(q.lines.map((l) => l.label), ['Research', 'Design: blueprint', 'Build (2 people)', 'QA', 'Maya: final report']);
  // Two builders on Sonnet: twice the Haiku typical cost, times three.
  assert.equal(q.lines[2].usd, 3.3);
  assert.ok(q.lowUsd < q.estimateUsd && q.estimateUsd < q.highUsd);
  assert.ok(q.capUsd >= q.highUsd && q.capUsd >= q.estimateUsd + 0.5);
  assert.equal(q.spentAtQuoteUsd, 0.01);
});

test('the quote learns from past jobs once a step has been seen 3 times', () => {
  const tasks = [0.2, 0.3, 0.4].map((costUsd) => ({ kind: 'work', agentId: 'lena', status: 'done', costUsd, model: 'claude-haiku-4-5' }));
  tasks.push({ kind: 'work', agentId: 'lena', status: 'failed', costUsd: 9, model: 'haiku' });
  const history = costHistory(tasks, () => 'research');
  assert.deepEqual(history, { 'work:research|haiku': 0.3 });
  const q = quoteJob({ assignments: [plan[0]], cfg, history });
  assert.equal(q.lines[0].usd, 0.3);
  assert.equal(q.basis, 'mixed');
  assert.equal(tierOf('claude-opus-4-1'), 'opus');
});

test('keeping going past the cap adds half the quote, never less than 50 cents', () => {
  assert.equal(capRaise({ estimateUsd: 4 }), 2);
  assert.equal(capRaise({ estimateUsd: 0.4 }), 0.5);
});

test('only a request to repair earlier work counts as a fix', () => {
  assert.ok(isFixRequest('Fix the issues Diego found'));
  assert.ok(isFixRequest("the menu still doesn't work on iPhone"));
  assert.ok(!isFixRequest('Add a pricing page'));
});

test('a fix waits when the last fix changed nothing, or when it would be the third in a row', () => {
  const build = { id: 'm1', prompt: 'Build a site', status: 'done', isFix: false, costUsd: 1 };
  const fix1 = { id: 'm2', prompt: 'Fix the menu', status: 'done', isFix: true, carriedFrom: 'm1', costUsd: 0.4, changedFiles: 3 };
  const fix2 = { id: 'm3', prompt: 'Fix the menu again', status: 'done', isFix: true, carriedFrom: 'm2', costUsd: 0.5, changedFiles: 2 };
  const missions = [build, fix1, fix2];

  assert.equal(loopCheck(missions, build, 'Fix the header'), null, 'a first fix just runs');
  assert.equal(loopCheck(missions, fix1, 'Fix the footer'), null, 'a second fix after a real change runs');
  assert.equal(loopCheck(missions, fix2, 'Add a blog'), null, 'new work is not a fix');

  const third = loopCheck(missions, fix2, 'Fix the menu, it is still broken');
  assert.equal(third.reason, 'repeat');
  assert.equal(third.fixes, 2);
  assert.equal(third.spentUsd, 0.9);

  const idle = { ...fix1, changedFiles: 0 };
  const held = loopCheck([build, idle], idle, 'Fix it, nothing changed');
  assert.equal(held.reason, 'no-change');
  assert.match(held.text, /without changing any files/);
});

test('the change count ignores notes and the copy of earlier work', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quote-digest-'));
  const put = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), s);
  };
  put('index.html', 'a');
  put('css/site.css', 'b');
  put('from-earlier-job/index.html', 'old');
  const before = digestFolder(dir);
  assert.deepEqual(Object.keys(before).sort(), ['css/site.css', 'index.html']);
  put('BLUEPRINT.md', 'notes');
  put('from-earlier-job/TEAM-NOTES.md', 'x');
  assert.equal(countChanges(before, digestFolder(dir)), 0);
  put('index.html', 'a2');
  put('js/app.js', 'c');
  fs.rmSync(path.join(dir, 'css/site.css'));
  assert.equal(countChanges(before, digestFolder(dir)), 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Just enough of an Office to run its cap and fix-check methods. */
function fakeOffice(missions) {
  const said = [];
  return {
    state: { missions, settings: {} },
    capWaits: new Map(),
    approvals: new Map(),
    controllers: new Map(),
    said,
    sendMessage: (_id, from, to, kind, text) => said.push({ from, to, kind, text }),
    notify() {},
    changed() {},
  };
}

test('a job at its cap pauses until the CEO raises it, then carries on', async () => {
  const m = { id: 'm1', prompt: 'Build', status: 'in_progress', costUsd: 2.6, capUsd: 2.5, quote: { estimateUsd: 1.6 }, config: {} };
  const office = fakeOffice([m]);
  const hold = Office.prototype.holdAtCap.bind(office);
  const first = hold('m1');
  const second = hold('m1');
  assert.equal(m.status, 'over_cap');
  assert.equal(office.capWaits.size, 1, 'two calls share one pause');
  Office.prototype.respondCap.call(office, 'm1', 'raise');
  await Promise.all([first, second]);
  assert.equal(m.status, 'in_progress');
  assert.equal(m.capUsd, 3.4);
  assert.match(office.said[0].text, /price cap of \$2\.50/);
  // Under the new cap, calls go straight through.
  await hold('m1');
});

test('stopping at the cap ends the job and keeps the work', async () => {
  const m = { id: 'm1', prompt: 'Build', status: 'in_progress', costUsd: 1, capUsd: 1, quote: { estimateUsd: 1 }, config: {} };
  const office = fakeOffice([m]);
  const ctrl = new AbortController();
  office.controllers.set('m1', ctrl);
  const waiting = Office.prototype.holdAtCap.call(office, 'm1', ctrl.signal);
  Office.prototype.respondCap.call(office, 'm1', 'stop');
  await assert.rejects(waiting);
  assert.ok(ctrl.signal.aborted && ctrl.capStop);
});

test('turning down a price stops the job as the CEO\'s choice, not as a failure', () => {
  const office = fakeOffice([{ id: 'm1', status: 'awaiting_quote' }]);
  const ctrl = new AbortController();
  office.controllers.set('m1', ctrl);
  let reply;
  office.approvals.set('m1', (r) => { reply = r; });
  Office.prototype.respondQuote.call(office, 'm1', 'cancel');
  assert.equal(reply.action, 'cancel');
  assert.ok(ctrl.userCancelled);
});

test('practice runs and jobs without a cap never pause', async () => {
  const office = fakeOffice([
    { id: 'a', costUsd: 9, capUsd: 1, config: { simulation: true } },
    { id: 'b', costUsd: 9, capUsd: null, config: {} },
  ]);
  await Office.prototype.holdAtCap.call(office, 'a');
  await Office.prototype.holdAtCap.call(office, 'b');
  assert.equal(office.capWaits.size, 0);
});

test('a held fix can run on a stronger model, run as asked, or not run at all', () => {
  const make = () => ({ id: 'm9', prompt: 'Fix it', status: 'awaiting_loop_check', loopCheck: { reason: 'repeat', fixes: 2, spentUsd: 1, text: '' }, config: { preset: 'economy' } });
  const ran = [];
  const office = { ...fakeOffice([]), resolveConfig: ({ preset }) => ({ preset, simulation: false }), runMission: (m) => ran.push(m.id) };

  const a = make();
  office.state.missions = [a];
  Office.prototype.respondLoopCheck.call(office, 'm9', 'stronger');
  assert.equal(a.config.preset, 'quality');
  assert.equal(a.status, 'planning');

  const b = make();
  office.state.missions = [b];
  Office.prototype.respondLoopCheck.call(office, 'm9', 'stop');
  assert.equal(b.status, 'cancelled');
  assert.deepEqual(ran, ['m9']);
  assert.throws(() => Office.prototype.respondLoopCheck.call(office, 'm9', 'anyway'), /not waiting/);
});
