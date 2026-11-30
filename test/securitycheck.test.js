import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSecurity, findInsecure, findInsecureCalls, findSecrets, mask } from '../server/securitycheck.js';

const jwt = (payload) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2lnbmF0dXJlc2lnbmF0dXJl`;

test('secret keys are found and masked; public and placeholder keys are not treated as leaks', () => {
  const found = findSecrets(`const a = "sk-ant-api03-${'A'.repeat(30)}";\nconst s = "sk_live_${'b'.repeat(24)}";\nconst g = "AIza${'C'.repeat(35)}";\nconst p = "pk_live_${'d'.repeat(24)}";`);
  assert.deepEqual(found.map((f) => [f.name, f.line, f.public]), [['Anthropic API key', 1, false], ['Stripe secret key', 2, false], ['Google API key', 3, true]]);
  assert.ok(found.every((f) => f.sample.includes('…') && f.sample.length < 12));
  assert.deepEqual(findSecrets('apiKey: "sk-ant-api03-your-key-here-xxxxxxxxxxxxxxxx"'), []);
  assert.equal(mask('short'), '••••');
});

test('a Supabase key counts only when it is the service key', () => {
  assert.equal(findSecrets(`createClient(url, "${jwt({ role: 'anon' })}")`).length, 0);
  assert.equal(findSecrets(`createClient(url, "${jwt({ role: 'service_role' })}")`)[0].name, 'Supabase service key');
});

test('plain-http forms, scripts and calls are caught; https and localhost are fine', () => {
  const h = findInsecure('<form action="http://api.shop.com/join"></form><script src="http://cdn.x.com/a.js"></script><script src="https://cdn.y.com/b.js"></script><script src="https://cdn.z.com/c.js" integrity="sha384-abc"></script><form action="http://localhost:3000/x">');
  assert.deepEqual(h.insecure, ['a form sends to http://api.shop.com/join', 'a script loads http://cdn.x.com/a.js']);
  assert.deepEqual(h.unpinned, ['cdn.y.com']);
  assert.deepEqual(findInsecureCalls('fetch("http://api.x.com/a"); fetch("https://ok.com"); xhr.open("POST", "http://b.com"); fetch("http://127.0.0.1:8080")'), ['http://api.x.com/a', 'http://b.com']);
});

test('the checks read only the files that would be published', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<form action="https://ok.com"></form><script src="app.js"></script>');
  fs.writeFileSync(path.join(dir, 'app.js'), 'fetch("https://api.ok.com")');
  fs.writeFileSync(path.join(dir, '.env'), `KEY=sk-ant-api03-${'Z'.repeat(30)}`);
  assert.deepEqual(checkSecurity(dir).map((c) => [c.id, c.status]), [['secrets', 'pass'], ['https', 'pass']]);
  fs.writeFileSync(path.join(dir, 'app.js'), `const KEY = "sk-ant-api03-${'Q'.repeat(30)}"; fetch("http://api.bad.com")`);
  const [secrets, https] = checkSecurity(dir);
  assert.equal(secrets.status, 'fail');
  assert.match(secrets.detail, /app\.js line 1/);
  assert.ok(!secrets.detail.includes('Q'.repeat(10)), 'the key itself is never shown');
  assert.equal(https.status, 'fail');
  fs.rmSync(dir, { recursive: true, force: true });
});
