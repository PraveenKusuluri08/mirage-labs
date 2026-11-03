import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apiSchema, costOf, resolveModel, runHarness } from '../server/harness/index.js';
import { deniedPrefixes, inside, runTool } from '../server/harness/tools.js';

/** A stand-in for the Claude API: replies with scripted turns and records what it was sent. */
function fakeClient(turns) {
  const sent = [];
  return {
    sent,
    messages: {
      stream(params) {
        sent.push(structuredClone(params));
        const next = turns.shift();
        const reply = typeof next === 'function' ? next(params) : next;
        return { finalMessage: async () => ({ usage: { input_tokens: 1000, output_tokens: 200 }, ...reply }) };
      },
    },
  };
}
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });

test('the harness runs a full loop: writes a file, runs a command, reads it back, then answers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-'));
  const client = fakeClient([
    { stop_reason: 'tool_use', content: [toolUse('t1', 'Write', { file_path: 'site/index.html', content: '<h1>Hi</h1>' }), toolUse('t2', 'Bash', { command: 'echo built' })] },
    { stop_reason: 'tool_use', content: [toolUse('t3', 'Read', { file_path: 'site/index.html' }), toolUse('t4', 'Glob', { pattern: '**/*.html' })] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done: the page is in site/index.html.' }] },
  ]);
  const events = [];
  const res = await runHarness({ prompt: 'Make a page', system: 'You build pages.', tools: ['Read', 'Write', 'Glob', 'Bash'], model: 'sonnet', cwd: dir, client, onEvent: (e) => events.push(e) });
  assert.equal(res.text, 'Done: the page is in site/index.html.');
  assert.equal(res.numTurns, 3);
  assert.equal(res.model, 'claude-sonnet-5-5');
  assert.equal(fs.readFileSync(path.join(dir, 'site/index.html'), 'utf8'), '<h1>Hi</h1>');
  // Both results of a turn go back together, in one user message.
  const second = client.sent[1].messages;
  const results = second.at(-1).content;
  assert.equal(results.length, 2);
  assert.match(results[1].content, /built/);
  assert.match(client.sent[2].messages.at(-1).content[0].content, /<h1>Hi<\/h1>/);
  assert.deepEqual(client.sent[0].tools.map((t) => t.name).sort(), ['Bash', 'Glob', 'Read', 'Write']);
  assert.ok(events.some((e) => e.kind === 'tool_use' && e.name === 'Write'));
  assert.ok(res.costUsd > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the harness keeps agents inside the job folder and away from blocked commands', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-'));
  assert.throws(() => inside(dir, '../escape.txt'), /outside/);
  assert.throws(() => inside(dir, '/etc/passwd'), /outside/);
  fs.symlinkSync('/etc', path.join(dir, 'link'));
  assert.throws(() => inside(dir, 'link/passwd'), /outside/);
  const deny = ['Bash(git push:*)', 'Bash(gh:*)'];
  assert.deepEqual(deniedPrefixes(deny), ['git push', 'gh']);
  await assert.rejects(runTool('Bash', { command: 'ls && git push origin main' }, { root: dir, deny }), /not allowed/);
  await assert.rejects(runTool('Bash', { command: 'gh pr create' }, { root: dir, deny }), /not allowed/);
  // A refused tool comes back to the model as an error it can read, not a crash.
  const client = fakeClient([
    { stop_reason: 'tool_use', content: [toolUse('t1', 'Write', { file_path: '../../evil.sh', content: 'x' })] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I could not write there.' }] },
  ]);
  const res = await runHarness({ prompt: 'x', tools: ['Write'], cwd: dir, client });
  const result = client.sent[1].messages.at(-1).content[0];
  assert.equal(result.is_error, true);
  assert.match(result.content, /outside/);
  assert.equal(res.text, 'I could not write there.');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('structured answers: the schema is sent in the API form and the reply is parsed', async () => {
  const schema = { type: 'object', properties: { verdict: { type: 'string', enum: ['ready', 'partial'] }, items: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { n: { type: 'integer', minimum: 1 } } } } }, required: ['verdict'] };
  const api = apiSchema(schema);
  assert.equal(api.additionalProperties, false);
  assert.equal(api.properties.items.items.additionalProperties, false);
  assert.equal(api.properties.items.minItems, undefined);
  assert.equal(api.properties.items.items.properties.n.minimum, undefined);
  const client = fakeClient([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"verdict":"ready","items":[{"n":2}]}' }] }]);
  const res = await runHarness({ prompt: 'x', schema, effort: 'low', cwd: os.tmpdir(), client });
  assert.deepEqual(res.structured, { verdict: 'ready', items: [{ n: 2 }] });
  assert.deepEqual(client.sent[0].output_config, { effort: 'low', format: { type: 'json_schema', schema: api } });
});

test('web search runs on Anthropic’s side; a paused turn is resumed', async () => {
  const client = fakeClient([
    { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'trucks' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'web_search_tool_result', tool_use_id: 's1', content: [{ title: 'Trucks', url: 'https://example.com' }] }, { type: 'text', text: 'Found it.' }] },
  ]);
  const events = [];
  const res = await runHarness({ prompt: 'search', tools: ['WebSearch', 'WebFetch'], model: 'haiku', cwd: os.tmpdir(), client, onEvent: (e) => events.push(e) });
  assert.equal(res.text, 'Found it.');
  assert.deepEqual(client.sent[0].tools.map((t) => t.type), ['web_search_20250305', 'web_fetch_20250910']);
  assert.equal(client.sent[1].messages.at(-1).role, 'assistant');
  assert.ok(events.some((e) => e.kind === 'tool_use' && e.name === 'WebSearch' && e.input.query === 'trucks'));
});

test('models and prices', () => {
  assert.equal(resolveModel('opus'), 'claude-opus-5-5');
  assert.equal(resolveModel(''), 'claude-opus-5-5');
  assert.equal(resolveModel('claude-sonnet-4-6'), 'claude-sonnet-4-6');
  assert.equal(costOf('claude-sonnet-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 12);
  assert.equal(costOf('claude-haiku-5-5', { server_tool_use: { web_search_requests: 3 } }), 0.03);
});
