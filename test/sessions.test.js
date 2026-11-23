import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeSessions, describeTool, statusOf, stepsOf, tailRecords } from '../server/sessions.js';

const now = Date.parse('2026-11-23T12:00:00Z');
const at = (msAgo) => new Date(now - msAgo).toISOString();
const you = (text, ago = 1000) => ({ type: 'user', timestamp: at(ago), message: { role: 'user', content: text } });
const said = (text, stop = 'end_turn', ago = 500) => ({ type: 'assistant', timestamp: at(ago), message: { stop_reason: stop, content: [{ type: 'text', text }] } });
const tool = (name, input, ago = 500) => ({ type: 'assistant', timestamp: at(ago), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name, input }] } });
const result = (ago = 400) => ({ type: 'user', timestamp: at(ago), message: { content: [{ type: 'tool_result', content: 'ok' }] } });

test('a session is working mid-turn, your move after a turn, and decays to idle when quiet', () => {
  assert.equal(statusOf([you('go'), tool('Bash', { command: 'npm test' })], now).status, 'working');
  assert.equal(statusOf([you('go'), tool('Bash', {}), result()], now).status, 'working');
  assert.equal(statusOf([you('go'), said('Done.')], now).status, 'waiting');
  assert.equal(statusOf([you('go', 10 * 60e3), tool('Bash', {}, 10 * 60e3)], now).status, 'idle', 'stalled mid-turn');
  assert.equal(statusOf([you('go', 3 * 86400e3), said('Done.', 'end_turn', 3 * 86400e3)], now).status, 'idle', 'an old your-move');
  assert.equal(statusOf([], now).status, 'idle');
});

test('a hook that stops the turn blocks it; one that only reports does not', () => {
  const hook = (prevented) => ({ type: 'system', subtype: 'stop_hook_summary', timestamp: at(100), hookErrors: ['lint failed'], preventedContinuation: prevented, stopReason: 'Lint must pass' });
  const blocked = statusOf([you('go'), said('Done.'), hook(true)], now);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.why, 'Lint must pass');
  assert.equal(statusOf([you('go'), said('Done.'), hook(false)], now).status, 'waiting');
});

test('the feed shows prompts, replies and one line per tool call, not tool results or reminders', () => {
  const steps = stepsOf([
    you('Add a rate limiter'),
    { type: 'user', isMeta: true, timestamp: at(900), message: { content: 'injected' } },
    you('<command-name>/clear</command-name>'),
    tool('Edit', { file_path: '/Users/me/app/server/ingest.ts' }),
    result(),
    { ...said('sub'), isSidechain: true },
    said('Added it.'),
  ]);
  assert.deepEqual(steps.map((s) => [s.who, s.text]), [['you', 'Add a rate limiter'], ['tool', 'Edited ingest.ts'], ['claude', 'Added it.']]);
  assert.equal(describeTool('mcp__github__create_issue', {}), 'Used create_issue');
});

test('a large transcript is read from its end, never whole', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sessions-'));
  const f = path.join(dir, 'a.jsonl');
  const filler = JSON.stringify({ type: 'attachment', blob: 'x'.repeat(1000) });
  fs.writeFileSync(f, `${Array(3000).fill(filler).join('\n')}\n${JSON.stringify(said('last'))}\n`);
  const recs = tailRecords(f, 64 * 1024);
  assert.ok(recs.length < 100);
  assert.equal(recs.at(-1).type, 'assistant');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('projects become rooms, the office\'s own job folders are hidden, and ids can\'t reach outside', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'));
  const write = (proj, id, cwd, recs) => {
    fs.mkdirSync(path.join(root, proj), { recursive: true });
    fs.writeFileSync(path.join(root, proj, `${id}.jsonl`), `${[{ type: 'ai-title', aiTitle: `Title ${id}` }, ...recs.map((r) => ({ ...r, cwd }))].map((r) => JSON.stringify(r)).join('\n')}\n`);
  };
  const t = new Date().toISOString();
  write('-app', 'aaaaaaaa-1', '/work/app', [{ ...you('go'), timestamp: t }, { ...said('Done.'), timestamp: t }]);
  write('-job', 'bbbbbbbb-2', '/Mirage Labs/job', [{ ...you('go'), timestamp: t }]);
  const s = new ClaudeSessions({ root, hide: ['/Mirage Labs'] });
  const { rooms, counts } = s.list();
  assert.deepEqual(rooms.map((r) => r.name), ['app']);
  assert.equal(rooms[0].desks[0].title, 'Title aaaaaaaa-1');
  assert.equal(counts.waiting, 1);
  assert.throws(() => s.feed('../../etc/passwd'), /No such session/);
  assert.throws(() => s.send('aaaaaaaa-1', '  '), /Type a message/);
  fs.rmSync(root, { recursive: true, force: true });
});
