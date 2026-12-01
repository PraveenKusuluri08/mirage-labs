import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A stand-in for the claude CLI that says one line and then hangs, like a dropped connection.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-'));
const fake = path.join(dir, 'claude');
fs.writeFileSync(fake, '#!/bin/sh\necho \'{"type":"system","subtype":"init","model":"x"}\'\nexec sleep 30\n', { mode: 0o755 });
process.env.CLAUDE_BIN = fake;
const { runClaude } = await import('../server/claudeRunner.js');

test('a call that goes silent is stopped and reported as stalled, so the job can retry', async () => {
  const started = Date.now();
  await assert.rejects(runClaude({ prompt: 'hi', cwd: dir, idleMs: 400 }), (e) => e.code === 'STALLED' && /went quiet/.test(e.message));
  assert.ok(Date.now() - started < 10000, 'stopped well before the fake call would end');
  fs.rmSync(dir, { recursive: true, force: true });
});
