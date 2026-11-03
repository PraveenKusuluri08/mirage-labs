/**
 * Intake: turning a few words ("a website for my bakery") into a brief the CEO confirms in ten seconds, so
 * the team builds what was in their head instead of what the words literally said. A light model call guesses
 * the goal, audience, sections and feel, asks at most three questions that really change the result, and the
 * CEO taps to adjust. The confirmed brief travels with the job to the planner, designer and builders.
 */

export const STYLES = [
  { id: 'bold-dark', label: 'Bold & dark', about: 'Dark background, big type, strong accent colour. Confident and modern.' },
  { id: 'clean-light', label: 'Clean & light', about: 'Lots of white space, calm colours, easy to read. Trustworthy.' },
  { id: 'warm-friendly', label: 'Warm & friendly', about: 'Soft colours, rounded shapes, welcoming and human.' },
  { id: 'editorial', label: 'Editorial', about: 'Magazine feel: striking type, grid layouts, strong photography.' },
  { id: 'playful', label: 'Playful', about: 'Bright colours, fun shapes and motion. Energetic.' },
  { id: 'luxury', label: 'Luxury', about: 'Dark or neutral, fine serif type, slow elegant motion. Premium.' },
];

export const BUILDS = [
  { id: 'plain', label: 'Plain web page', about: 'HTML, CSS and JavaScript. Opens anywhere.' },
  { id: 'react', label: 'React', about: 'A React app (Vite), for pages with lots of interaction.' },
  { id: 'vue', label: 'Vue', about: 'A Vue app (Vite).' },
  { id: 'angular', label: 'Angular', about: 'An Angular app.' },
];

export const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    understood: { type: 'string', description: 'One friendly sentence saying what you think they want, e.g. "A landing page for your bakery that gets local people to order."' },
    kind: { type: 'string', enum: ['landing page', 'business site', 'portfolio', 'online store', 'blog', 'web app', 'dashboard', 'event page', 'other'] },
    audience: { type: 'string', description: 'Who visits it, in a few words.' },
    goal: { type: 'string', description: 'The one thing a visitor should do, e.g. "Place an order" or "Book a call".' },
    sections: { type: 'array', maxItems: 8, items: { type: 'string' }, description: '4 to 7 sections top to bottom. Each is a SHORT NAME of 1 to 4 words, like "Hero" or "What we bake". No descriptions.' },
    vibe: { type: 'array', maxItems: 4, items: { type: 'string' }, description: '3 words for how it should feel.' },
    style: { type: 'string', enum: STYLES.map((s) => s.id) },
    palette: { type: 'string', description: 'Colours in words, e.g. "warm cream, deep brown, one orange accent".' },
    extras: { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'Things worth including, each a SHORT PHRASE of 2 to 5 words: contact form, scroll animations, photo gallery, opening hours. No sentences.' },
    build: { type: 'string', enum: BUILDS.map((b) => b.id), description: 'plain unless they asked for React, Vue or Angular, or it clearly needs an app.' },
    questions: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          question: { type: 'string', description: 'Short and friendly.' },
          options: { type: 'array', maxItems: 4, items: { type: 'string' }, description: '2 to 4 short answers they can tap.' },
          recommended: { type: 'string', description: 'The option you would pick for them.' },
        },
        required: ['id', 'question', 'options', 'recommended'],
      },
    },
    assumptions: { type: 'array', maxItems: 5, items: { type: 'string' }, description: 'What you made up so they can correct it, e.g. "Business name: placeholder" or "No real photos, tasteful placeholders".' },
  },
  required: ['understood', 'kind', 'audience', 'goal', 'sections', 'vibe', 'style', 'palette', 'extras', 'build', 'questions', 'assumptions'],
};

export const INTAKE_SYSTEM = `You turn a short, vague request for a website or web app into a brief the CEO can confirm in ten seconds.
The CEO is not technical and typed very little. Work out what they most likely mean and make confident choices.
- Ask at most 3 questions, and only where the answer would change the design noticeably and cannot be guessed: what the business sells, who visits, the feeling they want. Each question has 2 to 4 short options and a recommended one. If you can guess well, ask fewer. Never ask about colours or fonts directly, choose them yourself.
- Extras are short phrases of 2 to 5 words, never sentences.
- Pick sections that fit the page's goal, not a generic list. 4 to 7 sections, each a short name of 1 to 4 words with no description.
- Invent no facts: no prices, addresses, awards, reviews or customer names. List every placeholder in assumptions.
- Choose one style from the list. Pick plain unless they named React, Vue or Angular, or it clearly needs an app.
- These are static websites: there is no shopping cart, checkout, login or database. For a shop, describe a product catalog with working order buttons (message, an email order form, or the owner's own payment link), never "add to basket" or "pay on the site". Never promise anything a static site cannot do.
- Write like a friendly designer: short, plain words, no jargon.`;

export const intakePrompt = (request) => `The CEO typed:\n"""\n${request}\n"""\nStyles to choose from:\n${STYLES.map((s) => `- ${s.id}: ${s.about}`).join('\n')}\n\nWrite the brief.`;

/** Whether a request is for a new website or web app (the kind of job that gets a brief first). */
export function looksLikeSite(text = '') {
  const t = String(text);
  if (t.length > 1500) return false;
  if (/\b(fix|polish|tweak|update|change|improve|debug|refactor|redesign this|add to)\b[^.]{0,40}?\b(the|this|my|our) ([\w&'-]+ ){0,2}(page|site|website|web ?site|landing ?page|app|code|shop|store)\b/i.test(t)) return false;
  return /\b(web ?site|web ?page|landing ?page|home ?page|one[- ]pager|portfolio|web ?app|online (store|shop)|web ?(store|shop)|e-?commerce|shop(ify)? (site|page)|blog (site|website|page)|(build|create|make|start|launch|design) (me )?(an? |my |our )?blog\b(?! ?(post|article|entry))|(react|vue|angular|next(\.js)?|svelte) (app|site|page|project)|html (and|&|\+) css|site for|page for)\b/i.test(t);
}

export const ORDER_MODES = ['contact', 'form', 'paylink', 'catalog'];
const MEDIA = /^[a-f0-9]{16}\.(png|jpg|webp|gif)$/;
const STAGED = /^images\/[\w.-]{1,60}$/;
// Keeps paragraphs: for text the owner wrote in their own words.
const para = (s, n) => String(s ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
/** A link the owner gave, as a safe https address; anything else (javascript:, data:) is dropped. */
const safeUrl = (v) => {
  const t = String(v ?? '').trim().slice(0, 300);
  if (!t) return '';
  const u = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t) ? `https://${t}` : '';
  try {
    return u && ['http:', 'https:'].includes(new URL(u).protocol) ? u : '';
  } catch {
    return '';
  }
};

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const list = (a, max, len) => (Array.isArray(a) ? a : []).map((x) => clip(x, len)).filter(Boolean).slice(0, max);

/** The owner's real details, cleaned. Pictures must be files already uploaded to the office. */
export function normalizeContent(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const items = (Array.isArray(c.items) ? c.items : []).map((it) => ({
    name: clip(it?.name, 80),
    price: clip(it?.price, 30),
    description: clip(it?.description, 240),
    ...(MEDIA.test(it?.image) ? { image: it.image } : {}),
    ...(STAGED.test(it?.imagePath) ? { imagePath: it.imagePath } : {}),
  })).filter((it) => it.name).slice(0, 40);
  const seen = new Set();
  const images = (Array.isArray(c.images) ? c.images : []).filter((i) => MEDIA.test(i?.file) && ['logo', 'hero', 'gallery'].includes(i?.role) && !seen.has(`${i.role === 'gallery' ? i.file : i.role}`) && seen.add(`${i.role === 'gallery' ? i.file : i.role}`))
    .map((i) => ({ file: i.file, role: i.role, ...(STAGED.test(i.path) ? { path: i.path } : {}) })).slice(0, 14);
  const sectionText = {};
  for (const [k, v] of Object.entries(c.sectionText && typeof c.sectionText === 'object' ? c.sectionText : {}).slice(0, 12)) {
    const text = para(v, 800);
    if (text) sectionText[clip(k, 40)] = text;
  }
  return {
    name: clip(c.name, 80), tagline: clip(c.tagline, 140), about: para(c.about, 1500),
    address: clip(c.address, 200), phone: clip(c.phone, 40), email: clip(c.email, 120), hours: clip(c.hours, 200), links: clip(c.links, 300),
    items, sectionText,
    orderMode: ORDER_MODES.includes(c.orderMode) ? c.orderMode : 'contact',
    payLink: safeUrl(c.payLink), delivery: clip(c.delivery, 300),
    images,
  };
}

/** Cleans a brief from the model or from the browser: known choices only, short strings, small lists. */
export function normalizeBrief(raw, fallback = {}) {
  const r = { ...fallback, ...(raw && typeof raw === 'object' ? raw : {}) };
  const questions = (Array.isArray(r.questions) ? r.questions : []).map((q, i) => {
    const options = list(q?.options, 4, 60);
    const answer = clip(q?.answer, 120);
    return { id: clip(q?.id, 30) || `q${i + 1}`, question: clip(q?.question, 140), options, recommended: options.includes(q?.recommended) ? q.recommended : options[0] ?? '', ...(answer ? { answer } : {}) };
  }).filter((q) => q.question && q.options.length >= 2).slice(0, 3);
  return {
    understood: clip(r.understood, 220),
    kind: clip(r.kind, 30) || 'landing page',
    audience: clip(r.audience, 120),
    goal: clip(r.goal, 120),
    // A section is a short name; if the model added a description after a colon or dash, keep only the name.
    sections: list((Array.isArray(r.sections) ? r.sections : []).map((x) => String(x ?? '').split(/\s*[:\u2014\u2013]\s+/)[0]), 8, 40),
    vibe: list(r.vibe, 4, 24),
    style: STYLES.some((s) => s.id === r.style) ? r.style : 'clean-light',
    palette: clip(r.palette, 140),
    extras: list((Array.isArray(r.extras) ? r.extras : []).map((x) => String(x ?? '').split(/\s*[:\u2014\u2013]\s+/)[0]), 6, 46),
    build: BUILDS.some((b) => b.id === r.build) ? r.build : 'plain',
    questions,
    assumptions: list(r.assumptions, 5, 140),
    notes: clip(r.notes, 600),
    content: normalizeContent(r.content),
  };
}

const TOPIC = /\b(?:for|about|of)\s+(?:my|our|a|an|the)?\s*([^.,;!?\n]{3,60})/i;
const SECTIONS = {
  'online store': ['Hero', 'Featured products', 'Why shop with us', 'How ordering works', 'Contact'],
  portfolio: ['Intro', 'Selected work', 'About', 'Services', 'Contact'],
  blog: ['Hero', 'Latest posts', 'About the author', 'Subscribe'],
  'web app': ['Landing hero', 'What it does', 'How it works', 'Pricing', 'Sign up'],
  dashboard: ['Summary numbers', 'Charts', 'Recent activity', 'Settings'],
  'business site': ['Hero', 'About', 'Services', 'Gallery', 'Hours & location', 'Contact'],
  'landing page': ['Hero', 'What you get', 'How it works', 'Pricing or offer', 'Questions', 'Call to action'],
};

/** A brief without a model: used in simulation and whenever the model call fails, so the sheet always appears. */
export function heuristicBrief(text) {
  const t = String(text);
  const kind = /portfolio/i.test(t) ? 'portfolio' : /store|shop|e-?commerce|sell/i.test(t) ? 'online store' : /blog/i.test(t) ? 'blog' : /dashboard/i.test(t) ? 'dashboard' : /\bapp\b/i.test(t) ? 'web app' : /bakery|cafe|café|restaurant|salon|clinic|studio|gym|shop|agency|plumber|lawyer|coach/i.test(t) ? 'business site' : 'landing page';
  const topic = TOPIC.exec(t)?.[1]?.trim();
  const style = /luxur|premium|elegant/i.test(t) ? 'luxury' : /fun|playful|kids|colou?rful/i.test(t) ? 'playful' : /dark|bold|modern|tech|ai\b/i.test(t) ? 'bold-dark' : /bakery|cafe|café|family|friendly|warm|local/i.test(t) ? 'warm-friendly' : 'clean-light';
  return normalizeBrief({
    understood: `A ${kind}${topic ? ` for ${topic}` : ''}.`,
    kind,
    audience: topic ? `People looking for ${topic}` : 'Visitors who just heard about you',
    goal: kind === 'online store' ? 'Buy something' : kind === 'portfolio' ? 'Get in touch' : 'Get in touch or sign up',
    sections: SECTIONS[kind] ?? SECTIONS['landing page'],
    vibe: style === 'luxury' ? ['elegant', 'calm', 'premium'] : style === 'playful' ? ['fun', 'bright', 'friendly'] : style === 'bold-dark' ? ['bold', 'modern', 'confident'] : style === 'warm-friendly' ? ['warm', 'friendly', 'welcoming'] : ['clean', 'calm', 'trustworthy'],
    style,
    palette: 'Chosen to match the style',
    extras: ['Scroll animations', 'Works well on phones', 'Contact form'],
    build: /react/i.test(t) ? 'react' : /vue/i.test(t) ? 'vue' : /angular/i.test(t) ? 'angular' : 'plain',
    questions: [],
    assumptions: ['Names, prices and photos are placeholders until you give real ones.'],
  });
}

/** The brief as the instructions the team reads. Only confirmed choices; nothing about how it was guessed. */
const ORDERING = {
  contact: (c) => `Customers order by message or call. Each product has an "Order" button that opens ${c.email ? `an email to ${c.email}` : 'a message'}${c.phone ? ` or calls ${c.phone}` : ''} (mailto: and tel: links), with the product name filled in. Show how to order clearly.`,
  form: (c) => `An order form (name, what they want, quantity, pickup or delivery, notes) that opens the visitor's email app addressed to ${c.email || '[add your email]'} with the order filled in (a mailto: link built in JavaScript). Say plainly that the shop confirms the order by reply.`,
  paylink: (c) => `Each product's "Buy" button goes to ${c.payLink || '[add your payment link]'} and opens in a new tab. Say that payment happens on their secure payment page.`,
  catalog: () => 'Show the products only. No ordering buttons.',
};

/** The owner's real details as instructions: use exactly these, and mark everything else as a placeholder. */
export function detailsText(b) {
  const c = b?.content;
  if (!c) return '';
  const given = [
    c.name && `Name: ${c.name}`, c.tagline && `Tagline: ${c.tagline}`, c.address && `${b.kind === 'event page' ? 'Venue' : 'Address'}: ${c.address}`,
    c.hours && `${b.kind === 'event page' ? 'Date and time' : 'Opening hours'}: ${c.hours}`, c.phone && `Phone: ${c.phone}`, c.email && `Email: ${c.email}`, c.links && `Links: ${c.links}`,
    c.about && `Their story, in their words:\n${c.about}`,
  ].filter(Boolean);
  const items = c.items.map((it, i) => `${i + 1}. ${it.name}${it.price ? ` | price: ${it.price}` : ''}${it.description ? ` | ${it.description}` : ''}${it.imagePath ? ` | photo: ${it.imagePath}` : ''}`);
  const pics = c.images.filter((i) => i.path).map((i) => `${i.role === 'logo' ? 'Logo' : i.role === 'hero' ? 'Main picture (top of the page)' : 'Gallery picture'}: ${i.path}`);
  const sections = Object.entries(c.sectionText).map(([k, v]) => `Section "${k}":\n${v}`);
  const store = b.kind === 'online store';
  if (!given.length && !items.length && !pics.length && !sections.length && !store) return '';
  return [
    "The CEO's REAL details. Use these exactly as written: never reword a name, price, address or hour, and never round or convert a price.",
    ...given.map((g) => `- ${g}`),
    items.length && `${store ? 'Products' : 'Items'} (keep the order, show every price exactly as given):\n${items.join('\n')}`,
    pics.length && `Pictures already saved in the project folder (use these paths, do not rename or replace them):\n${pics.map((p) => `- ${p}`).join('\n')}`,
    sections.length && `Text for sections (use as the section's main text; fix only spelling and grammar):\n${sections.join('\n')}`,
    store && `How customers order: ${ORDERING[c.orderMode](c)}${c.delivery ? `\nDelivery, pickup or shipping: ${c.delivery}` : ''}\nThis is a static site: it has no cart server and never handles card numbers. Say nothing that suggests it takes payments itself.`,
    "Anything above that was not given stays a clearly marked placeholder such as \"[Add your address]\" or \"[Add a photo]\". Never invent an address, price, hour, review, name or number.",
  ].filter(Boolean).join('\n');
}

/** Whether the owner gave any real details: when they did, the model's guessed placeholders no longer apply. */
const hasDetails = (c) => Boolean(c && (c.name || c.tagline || c.about || c.address || c.phone || c.email || c.hours || c.links || c.items.length || c.images.length || Object.keys(c.sectionText).length));

export function siteBriefText(b) {
  if (!b) return '';
  const style = STYLES.find((s) => s.id === b.style);
  const build = BUILDS.find((x) => x.id === b.build);
  const answered = (b.questions ?? []).filter((q) => q.answer);
  return [
    'The CEO confirmed what they have in mind for this site. Build exactly this; the request above is the short version.',
    b.understood && `- What it is: ${b.understood}`,
    `- Kind: ${b.kind}${b.audience ? `, for ${b.audience}` : ''}`,
    b.goal && `- The one thing a visitor should do: ${b.goal}`,
    b.sections?.length && `- Sections, top to bottom: ${b.sections.join(', ')}`,
    b.vibe?.length && `- It should feel: ${b.vibe.join(', ')}`,
    style && `- Style: ${style.label}. ${style.about}`,
    b.palette && `- Colours: ${b.palette}`,
    b.extras?.length && `- Also include: ${b.extras.join(', ')}`,
    build && `- Build it as: ${build.label}. ${build.about}`,
    ...answered.map((q) => `- ${q.question} ${q.answer}`),
    b.assumptions?.length && !hasDetails(b.content) && `- Placeholders to use, never invented facts: ${b.assumptions.join('; ')}`,
    b.notes && `- In the CEO's words: ${b.notes}`,
    detailsText(b) || null,
    'Use the design, animation and mobile skills that fit this style. Make the site feel designed for this one person, not like a template.',
  ].filter(Boolean).join('\n');
}
