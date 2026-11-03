import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.OFFICE_NO_KEYCHAIN = '1';
const { BRIEF_SCHEMA, STYLES, heuristicBrief, looksLikeSite, normalizeBrief, siteBriefText } = await import('../server/intake.js');
const { Office } = await import('../server/orchestrator.js');
const { apiSchema } = await import('../server/harness/index.js');

test('only new website requests get a brief first', () => {
  for (const yes of ['make a website for my bakery', 'landing page for my app', 'I need a portfolio', 'build a React app for tracking habits', 'a page for my online course. Site for it too', 'create an online store', 'An online shop for my bakery', 'I want a webshop for my candles']) assert.equal(looksLikeSite(yes), true, yes);
  for (const no of ['Summarise the news about AI chips', 'write a blog post about coffee', 'fix the page I sent you', 'polish the website: the trucks overlap', 'Fix my ramen bar website so nothing overflows on mobile', 'update our coffee shop prices', 'send an email to Sam', 'create an instagram post about travel', 'x'.repeat(2000) + ' website']) assert.equal(looksLikeSite(no), false, no.slice(0, 40));
});

test('a model brief is cleaned: known styles only, short sections, three questions at most', () => {
  const b = normalizeBrief({
    understood: '  A   friendly site. ', style: 'neon-rave', build: 'cobol',
    sections: ['Hero: bakery name and a warm line', 'What we bake — picture cards', 'Visit us', '', 'a', 'b', 'c', 'd', 'e', 'f'],
    questions: [
      { id: 'a', question: 'What do you sell?', options: ['Bread', 'Cakes', 'Both', 'Other', 'Extra'], recommended: 'Both' },
      { question: 'Only one option', options: ['x'] },
      { question: 'Who visits?', options: ['Locals', 'Tourists'], recommended: 'nonsense' },
      { question: 'Third', options: ['1', '2'] }, { question: 'Fourth', options: ['1', '2'] },
    ],
  });
  assert.equal(b.understood, 'A friendly site.');
  assert.deepEqual([b.style, b.build], ['clean-light', 'plain']);
  assert.deepEqual(b.sections.slice(0, 3), ['Hero', 'What we bake', 'Visit us']);
  assert.ok(b.sections.length <= 8);
  assert.deepEqual(b.questions.map((q) => q.options.length), [4, 2, 2]);
  assert.equal(b.questions[1].recommended, 'Locals');
  assert.ok(STYLES.some((s) => s.id === normalizeBrief({ style: 'luxury' }).style));
});

test('answers from the browser survive, and the brief becomes instructions for the team', () => {
  const b = normalizeBrief({
    ...heuristicBrief('website for my bakery'),
    questions: [{ id: 'sell', question: 'What do you sell?', options: ['Bread', 'Cakes'], recommended: 'Bread', answer: 'Cakes' }],
    notes: 'The name is Rise & Shine', style: 'warm-friendly', build: 'react',
  });
  assert.equal(b.questions[0].answer, 'Cakes');
  const text = siteBriefText(b);
  assert.match(text, /Style: Warm & friendly/);
  assert.match(text, /What do you sell\? Cakes/);
  assert.match(text, /Rise & Shine/);
  assert.match(text, /Build it as: React/);
  assert.match(text, /never invented facts/);
  assert.equal(siteBriefText(null), '');
});

test('the fallback brief is sensible for common requests', () => {
  const bakery = heuristicBrief('make a website for my bakery');
  assert.deepEqual([bakery.kind, bakery.style, bakery.build], ['business site', 'warm-friendly', 'plain']);
  assert.match(bakery.understood, /bakery/);
  assert.ok(bakery.sections.length >= 4);
  assert.equal(heuristicBrief('portfolio for a photographer').kind, 'portfolio');
  assert.equal(heuristicBrief('a react app for habits').build, 'react');
  assert.equal(heuristicBrief('luxury landing page for a watch brand').style, 'luxury');
});

test('the confirmed brief reaches every squad through the request, and the schema is API-safe', () => {
  const brief = normalizeBrief({ ...heuristicBrief('website for my bakery'), style: 'luxury' });
  const ctx = { studio: { data: {} }, documents: { block: () => '' }, carriedNote: () => '' };
  const request = Office.prototype.missionRequest.call(ctx, { prompt: 'make a website for my bakery', brief, questions: [], ceoNotes: [] });
  assert.ok(request.startsWith('make a website for my bakery'));
  assert.match(request, /Style: Luxury/);
  assert.match(Office.prototype.missionRequest.call(ctx, { prompt: 'hello', brief: null, questions: [], ceoNotes: [] }), /^hello$/);
  const api = apiSchema(BRIEF_SCHEMA);
  assert.equal(api.additionalProperties, false);
  assert.equal(api.properties.questions.items.additionalProperties, false);
});

test('understand() skips other requests and always returns a usable brief', async () => {
  const sim = { resolveConfig: () => ({ simulation: true }) };
  assert.deepEqual(await Office.prototype.understand.call(sim, 'Summarise AI news'), { needed: false });
  const r = await Office.prototype.understand.call(sim, 'a website for my bakery');
  assert.deepEqual([r.needed, r.source], [true, 'quick']);
  // A failing model still gives a brief so the sheet always opens.
  const broken = { resolveConfig: () => ({ simulation: false }), workspaceDir: '/tmp', callModel: async () => { throw new Error('limit'); } };
  assert.equal((await Office.prototype.understand.call(broken, 'a website for my bakery')).source, 'quick');
  const ok = { resolveConfig: () => ({ simulation: false }), workspaceDir: '/tmp', callModel: async () => ({ structured: { ...heuristicBrief('x'), understood: 'From the model', sections: ['Hero', 'Menu', 'Visit'] }, costUsd: 0.004 }) };
  const smart = await Office.prototype.understand.call(ok, 'a website for my bakery');
  assert.deepEqual([smart.source, smart.brief.understood, smart.brief.sections], ['ai', 'From the model', ['Hero', 'Menu', 'Visit']]);
});

const { detailsText, normalizeContent } = await import('../server/intake.js');
const fs = await import('node:fs');
const os = await import('node:os');
const path = await import('node:path');

const PIC = 'a1b2c3d4e5f60718.jpg';

test('the owner’s details are cleaned: real pictures only, safe links only, price text kept as typed', () => {
  const c = normalizeContent({
    name: '  Rise &   Shine ', phone: '+1 555 123 4567', about: 'Line one.\n\n\n\nLine two.',
    payLink: 'javascript:alert(1)', orderMode: 'bitcoin',
    items: [
      { name: 'Sourdough', price: '$7.50', description: 'Crisp crust', image: PIC },
      { name: 'Bad picture', price: '₹250', image: '../../etc/passwd' },
      { name: '', price: '$1' },
    ],
    images: [{ file: PIC, role: 'hero' }, { file: PIC, role: 'hero' }, { file: 'nope.exe', role: 'logo' }, { file: 'ffffffffffffffff.png', role: 'gallery' }],
    sectionText: { 'Our story': 'We bake.', Empty: '   ' },
  });
  assert.deepEqual([c.name, c.orderMode, c.payLink], ['Rise & Shine', 'contact', '']);
  assert.equal(c.about, 'Line one.\n\nLine two.');
  assert.deepEqual(c.items.map((i) => [i.name, i.price, i.image ?? null]), [['Sourdough', '$7.50', PIC], ['Bad picture', '₹250', null]]);
  assert.deepEqual(c.images.map((i) => i.role), ['hero', 'gallery']);
  assert.deepEqual(c.sectionText, { 'Our story': 'We bake.' });
  assert.equal(normalizeContent({ payLink: 'buy.stripe.com/abc' }).payLink, 'https://buy.stripe.com/abc');
  assert.equal(normalizeContent(undefined).items.length, 0);
});

test('real details reach the team word for word, and a store is told it has no checkout', () => {
  const brief = normalizeBrief({
    ...heuristicBrief('personal ecommerce website for my store'),
    kind: 'online store',
    content: {
      name: 'Rise & Shine', address: '12 Baker Street, Springfield', hours: 'Mon to Sat 7am to 6pm', phone: '+1 555 123 4567', email: 'hi@rise.shop',
      items: [{ name: 'Sourdough loaf', price: '$7.50', description: 'Slow-fermented', image: PIC, imagePath: 'images/product-1.jpg' }],
      sectionText: { 'Our story': 'Three generations of bakers.' }, orderMode: 'paylink', payLink: 'https://buy.stripe.com/xyz', delivery: 'Pickup only',
      images: [{ file: PIC, role: 'logo', path: 'images/logo.jpg' }],
    },
  });
  const text = siteBriefText(brief);
  assert.match(text, /Address: 12 Baker Street, Springfield/);
  assert.match(text, /1\. Sourdough loaf \| price: \$7\.50 \| Slow-fermented \| photo: images\/product-1\.jpg/);
  assert.match(text, /Logo: images\/logo\.jpg/);
  assert.match(text, /Section "Our story":\nThree generations of bakers\./);
  assert.match(text, /goes to https:\/\/buy\.stripe\.com\/xyz/);
  assert.match(text, /never handles card numbers/);
  assert.match(text, /Never invent an address, price/);
  // Given details replace the model's guessed placeholders, so the team never reads both.
  assert.doesNotMatch(text, /Placeholders to use/);
  assert.match(siteBriefText(normalizeBrief({ ...heuristicBrief('website for my bakery') })), /Placeholders to use/);
  // A store with nothing given still gets the rules, a landing page with nothing given gets none.
  assert.match(detailsText({ kind: 'online store', content: normalizeContent({}) }), /clearly marked placeholder/);
  assert.equal(detailsText({ kind: 'landing page', content: normalizeContent({}) }), '');
});

test('the owner’s pictures are copied into the job folder under readable names', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-stage-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media);
  for (const f of [PIC, 'ffffffffffffffff.png']) fs.writeFileSync(path.join(media, f), 'x');
  const images = { open: (name) => (fs.existsSync(path.join(media, name)) ? { file: path.join(media, name) } : null) };
  const brief = normalizeBrief({ content: {
    items: [{ name: 'A', image: PIC }, { name: 'B', image: 'aaaaaaaaaaaaaaaa.png' }],
    images: [{ file: PIC, role: 'logo' }, { file: 'ffffffffffffffff.png', role: 'gallery' }, { file: 'bbbbbbbbbbbbbbbb.png', role: 'hero' }],
  } });
  const work = path.join(root, 'job');
  fs.mkdirSync(work);
  Office.prototype.stageBriefImages.call({ images }, brief, work);
  assert.deepEqual(brief.content.images.map((i) => i.path), ['images/logo.jpg', 'images/gallery-1.png']);
  assert.deepEqual(brief.content.items.map((i) => i.imagePath ?? null), ['images/product-1.jpg', null]);
  assert.deepEqual(fs.readdirSync(path.join(work, 'images')).sort(), ['gallery-1.png', 'logo.jpg', 'product-1.jpg']);
});

test('a pasted price list becomes product rows', async () => {
  const { parseItems, filledCount, emptyContent } = await import('../client/src/briefParse.ts');
  const rows = parseItems('Sourdough loaf - $7.50 - slow-fermented, crisp crust\nButter croissant $3.50\nChocolate babka, £12\n₹250 Masala chai\nCake slice - a classic\n\n');
  assert.deepEqual(rows.map((r) => [r.name, r.price]), [['Sourdough loaf', '$7.50'], ['Butter croissant', '$3.50'], ['Chocolate babka', '£12'], ['Masala chai', '₹250'], ['Cake slice', '']]);
  assert.equal(rows[0].description, 'slow-fermented, crisp crust');
  assert.equal(rows[4].description, 'a classic');
  const c = emptyContent();
  assert.equal(filledCount(c, ['Hero'], { place: true, hours: true, items: true, order: true }).done, 0);
  c.name = 'X';
  c.items = rows;
  assert.ok(filledCount(c, ['Hero'], { place: true, hours: true, items: true, order: true }).done >= 3);
});
