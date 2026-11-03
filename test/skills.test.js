import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Skills, frontMatter } from '../server/skills.js';
import { managerPlanSystem, planSchema } from '../server/prompts.js';

function claudeFolder() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const claude = path.join(root, 'claude');
  const add = (name, md, extra = {}) => {
    fs.mkdirSync(path.join(claude, name, 'references'), { recursive: true });
    fs.writeFileSync(path.join(claude, name, 'SKILL.md'), md);
    for (const [f, body] of Object.entries(extra)) fs.writeFileSync(path.join(claude, name, f), body);
  };
  add('taste', '---\nname: taste\ndescription: >-\n  Art direction for websites and landing pages,\n  with motion and typography rules.\n---\n# Taste\nUse real type scales.', { 'references/type.md': 'scale' });
  add('motion', '---\nname: motion\ndescription: "Build an animation from scratch: easing, duration, springs for web UI."\n---\nAnimate transforms only.');
  add('writer', '---\nname: writer\ndescription: Write captions and blog posts in a friendly voice.\n---\nShort sentences.');
  fs.mkdirSync(path.join(claude, 'not-a-skill'));
  return { root, claude };
}

test('front matter: folded and quoted descriptions are read like Claude reads them', () => {
  const { meta, body } = frontMatter('---\nname: x\ndescription: >\n  one\n  two\n---\nBody');
  assert.equal(meta.description, 'one two');
  assert.equal(body.trim(), 'Body');
  assert.equal(frontMatter('---\nname: y\ndescription: "a: b"\n---\n').meta.description, 'a: b');
});

test('import from Claude, pick skills for a job, and copy them into the job folder', () => {
  const { root, claude } = claudeFolder();
  const skills = new Skills({ dataDir: path.join(root, 'data'), claudeDir: claude });
  assert.equal(skills.available().length, 3);
  const r = skills.importFromClaude();
  assert.deepEqual(r.imported.sort(), ['motion', 'taste', 'writer']);
  assert.ok(skills.get('taste').teams.includes('design'));
  assert.deepEqual(skills.get('writer').teams, ['docs']);
  assert.equal(skills.get('taste').description, 'Art direction for websites and landing pages, with motion and typography rules.');

  // No skill for a team it isn't meant for; design skills for a website.
  const picked = skills.match('Build a landing page website with smooth animations and strong typography', 'design');
  assert.ok(picked.includes('taste'));
  assert.ok(!picked.includes('writer'));

  const job = path.join(root, 'job');
  const { note, used } = skills.install(['taste', 'motion', 'nope'], job);
  assert.deepEqual(used, ['taste', 'motion']);
  assert.ok(fs.existsSync(path.join(job, '.skills', 'taste', 'references', 'type.md')));
  assert.match(note, /\.skills\/taste\/SKILL\.md/);
  assert.match(note, /never override the CEO's request/);

  // Turned off: not offered, not installed.
  skills.update('motion', { enabled: false });
  assert.deepEqual(skills.install(['motion'], path.join(root, 'job2')).used, []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('write your own skill; the planner sees the library and can assign skills per squad', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const skills = new Skills({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'none') });
  assert.throws(() => skills.create({ name: '!!', description: 'x', instructions: 'y' }), /short name/);
  const s = skills.create({ name: 'Brand Voice', description: 'Use for any post or page copy', instructions: 'Never say game-changer.', teams: ['docs'] });
  assert.equal(s.id, 'brand-voice');
  assert.match(fs.readFileSync(path.join(root, 'data', 'skills', 'brand-voice', 'SKILL.md'), 'utf8'), /^---\nname: brand-voice\ndescription: "Use for any post or page copy"/);
  const schema = planSchema([], undefined, ['brand-voice']);
  assert.deepEqual(schema.properties.assignments.items.properties.skills.items.enum, ['brand-voice']);
  assert.match(managerPlanSystem({ maxPerTeam: 2, skills: skills.describeForPlanner() }), /brand-voice: Use for any post/);
  assert.equal(planSchema().properties.assignments.items.properties.skills.maxItems, 0);
  fs.rmSync(root, { recursive: true, force: true });
});
