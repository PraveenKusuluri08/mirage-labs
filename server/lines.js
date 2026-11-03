import fs from 'node:fs';
import path from 'node:path';
import { agentById } from './roster.js';
import { persona } from './prompts.js';

/**
 * Production lines: a job moves down a line of stations like a product on a conveyor belt.
 * Each station has one specialist and one defined output (a card you can read, edit or send back).
 * A reviewer checks the work at the end and sends weak parts back for one round of rework.
 */

const str = { type: 'string' };
const strs = { type: 'array', items: { type: 'string' } };

const INSTAGRAM = {
  id: 'instagram_post',
  name: 'Instagram post',
  icon: '📸',
  match: (text) => mentionsInstagram(text) && (/\b(post|caption|carousel|reel|content|story)\b/i.test(text) || (/\b(create|make|write|draft|design|do|need|want)\b/i.test(text) && !/\b(research|analy[sz]e|analytics|audit|strategy|report)\b/i.test(text))),
  stations: [
    {
      id: 'brief', label: 'Brief', agent: 'maya', tools: [],
      job: 'Turn the request into a clear creative brief for one Instagram post. Use what you know about the CEO to pick the audience and tone.',
      bar: 'The brief names one specific audience, one goal and one angle. No vague words like "engaging content".',
      schema: {
        type: 'object',
        properties: {
          topic: str, audience: str, goal: str, angle: { ...str, description: 'The single idea the post is built on' },
          tone: str, format: { type: 'string', enum: ['single image', 'carousel', 'reel cover'] }, cta: { ...str, description: 'What the viewer should do' },
          mustInclude: strs, avoid: strs,
        },
        required: ['topic', 'audience', 'goal', 'angle', 'tone', 'format', 'cta', 'mustInclude', 'avoid'],
      },
    },
    {
      id: 'research', label: 'Research', agent: 'lena', tools: ['WebSearch', 'WebFetch'],
      job: 'Find what is true and current for this brief: facts, numbers, what people are saying, what is trending. Search the web and open the best sources.',
      bar: '3 to 6 findings. Every finding has a real source link and a date. Prefer the last 90 days. Never invent a source; if you cannot find support, say so in gaps.',
      schema: {
        type: 'object',
        properties: {
          findings: {
            type: 'array', minItems: 1, maxItems: 6,
            items: { type: 'object', properties: { point: str, why: { ...str, description: 'Why it matters for this post' }, source: str, url: str, date: str }, required: ['point', 'why', 'source', 'url', 'date'] },
          },
          trend: { ...str, description: 'One sentence on the bigger trend' },
          gaps: { ...str, description: 'What could not be confirmed' },
        },
        required: ['findings', 'trend', 'gaps'],
      },
    },
    {
      id: 'hook', label: 'Hook', agent: 'priya', tools: [],
      job: 'Write three opening lines that stop the scroll, each a different style (a surprising fact, a bold claim, a question or a relatable moment). Score each and pick the best.',
      bar: 'Each hook is under 125 characters, specific to the research, and makes the audience want the next line. Scores are honest, 1 to 10.',
      schema: {
        type: 'object',
        properties: {
          options: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', properties: { text: str, style: str, score: { type: 'number' }, why: str }, required: ['text', 'style', 'score', 'why'] } },
          pick: { type: 'number', description: 'Index of the best option, 0 to 2' },
        },
        required: ['options', 'pick'],
      },
    },
    {
      id: 'caption', label: 'Caption', agent: 'priya', tools: [],
      job: 'Write the full caption. Start with the chosen hook as the first line, then short paragraphs with one concrete point from the research, then the call to action.',
      bar: 'Under 2,200 characters, short lines that read well on a phone, no claim that is not in the research, 5 to 15 relevant hashtags that are not in the caption body.',
      schema: {
        type: 'object',
        properties: { caption: str, hashtags: { ...strs, description: 'Each starts with #' }, cta: str },
        required: ['caption', 'hashtags', 'cta'],
      },
    },
    {
      id: 'visual', label: 'Visual', agent: 'mei', tools: [],
      job: 'Design the image. Until an image service is connected, write a precise image brief a designer or image tool can follow, plus a ready-to-paste prompt for an image generator.',
      bar: 'Text on the image is 8 words or fewer. The layout and colors are specific. Alt text describes the image for people who cannot see it.',
      schema: {
        type: 'object',
        properties: {
          size: { type: 'string', enum: ['1080x1350 (portrait)', '1080x1080 (square)', '1080x1920 (story/reel)'] },
          concept: str, layout: str, textOnImage: str, palette: { ...strs, description: 'Hex colors' }, style: str, altText: str,
          imagePrompt: { ...str, description: 'A detailed prompt for an image generator' },
        },
        required: ['size', 'concept', 'layout', 'textOnImage', 'palette', 'style', 'altText', 'imagePrompt'],
      },
    },
    {
      id: 'review', label: 'Review', agent: 'diego', tools: [],
      job: 'Check the whole post against the brief and the research before it is ready. Be strict: you are the last check before the CEO posts it.',
      bar: 'Check: the hook is in the first line and under 125 characters; every claim is backed by a finding; tone and audience match the brief; the call to action is clear; 5 to 15 hashtags; text on the image is 8 words or fewer. Send back only the one station that most needs work.',
      schema: {
        type: 'object',
        properties: {
          checks: { type: 'array', items: { type: 'object', properties: { check: str, pass: { type: 'boolean' }, note: str }, required: ['check', 'pass', 'note'] } },
          verdict: { type: 'string', enum: ['ready', 'rework'] },
          reworkStation: { type: 'string', enum: ['', 'hook', 'caption', 'visual'] },
          notes: { ...str, description: 'What to fix, specifically' },
        },
        required: ['checks', 'verdict', 'reworkStation', 'notes'],
      },
    },
  ],
};

/** Edit distance, for spotting a misspelt word ("instagrapm", "intsagram"). */
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

/** Instagram, IG, insta, or a typo of it. */
export function mentionsInstagram(text = '') {
  return String(text).toLowerCase().split(/[^a-z]+/).some((w) => w === 'ig' || w.startsWith('insta') || (w.length >= 7 && w.length <= 11 && distance(w, 'instagram') <= 2));
}

export const LINES = { [INSTAGRAM.id]: INSTAGRAM };

/** Which line a request belongs to, if any. */
export function lineFor(text) {
  return Object.values(LINES).find((l) => l.match(text))?.id ?? null;
}

export function publicLines() {
  return Object.values(LINES).map((l) => ({ id: l.id, name: l.name, icon: l.icon, stations: l.stations.map((s) => ({ id: s.id, label: s.label, agent: s.agent })) }));
}

/** A fresh line on a job: every station waiting. */
export function newLine(lineId) {
  const def = LINES[lineId];
  return {
    id: def.id,
    name: def.name,
    stations: def.stations.map((s) => ({ id: s.id, label: s.label, agent: s.agent, status: 'waiting', output: null, note: null, edited: false, attempts: 0, startedAt: null, finishedAt: null, error: null })),
    reworks: 0,
    ready: null,
  };
}

function stationSystem(def, st) {
  const agent = agentById[st.agent];
  return `${persona(agent)}

You work one station on a production line for an Instagram post. Your station: ${st.label}.
Your job: ${st.job}
Quality bar: ${st.bar}
The stations before you have done their part; build on their work rather than redoing it. Return only the fields asked for.`;
}

function stationPrompt(m, line, st, request) {
  const before = line.stations.filter((s) => s.output && s.id !== st.id).map((s) => `${s.label}:\n${JSON.stringify(s.output, null, 2)}`).join('\n\n');
  const own = line.stations.find((s) => s.id === st.id);
  const fix = own.note ? `\n\nThis station is being redone. What to fix: ${own.note}${own.output ? `\nThe previous version:\n${JSON.stringify(own.output, null, 2)}` : ''}` : '';
  return `The request:\n"""\n${request}\n"""\n\n${before ? `Work so far:\n${before}` : 'You are the first station.'}${fix}`;
}

/** Checks the server can do itself, without a model. */
function measure(line) {
  const out = (id) => line.stations.find((s) => s.id === id)?.output;
  const hook = out('hook');
  const cap = out('caption');
  const vis = out('visual');
  const picked = hook?.options?.[hook.pick ?? 0]?.text ?? '';
  return {
    hookChars: picked.length,
    captionChars: cap?.caption?.length ?? 0,
    hashtags: cap?.hashtags?.length ?? 0,
    imageWords: vis?.textOnImage ? vis.textOnImage.trim().split(/\s+/).length : 0,
  };
}

/** Puts the finished post together from the station cards. */
export function assemble(line) {
  const out = (id) => line.stations.find((s) => s.id === id)?.output ?? {};
  const cap = out('caption');
  const tags = (cap.hashtags ?? []).map((t) => (t.startsWith('#') ? t : `#${t}`));
  return {
    caption: cap.caption ?? '',
    hashtags: tags,
    full: `${cap.caption ?? ''}\n\n${tags.join(' ')}`.trim(),
    visual: out('visual'),
    sources: (out('research').findings ?? []).map((f) => ({ source: f.source, url: f.url, date: f.date })),
    metrics: measure(line),
    review: out('review'),
  };
}

/**
 * Runs the stations in order, from the first one that is not done. After review, sends one station
 * back once if the reviewer asks; then the post is assembled. It lives in the job itself, not in a file.
 */
export async function runLine(office, m, { request, signal, parse }) {
  const line = m.line;
  const def = LINES[line.id];
  const cfg = m.config;
  for (;;) {
    for (const st of line.stations) {
      if (st.status === 'done') continue;
      if (signal?.aborted) throw new Error('Cancelled');
      const sdef = def.stations.find((x) => x.id === st.id);
      st.status = 'working';
      st.startedAt = Date.now();
      st.error = null;
      st.attempts += 1;
      office.sendMessage(m.id, 'maya', st.agent, 'assignment', `${st.label}: ${sdef.job.split('.')[0]}.`);
      office.changed();
      try {
        const res = await office.runTask(st.agent, {
          missionId: m.id,
          cwd: m.workspace,
          signal,
          lean: true,
          kind: 'work',
          title: `${line.name} · ${st.label}`,
          system: stationSystem(def, { ...sdef, agent: st.agent }),
          prompt: stationPrompt(m, line, sdef, request),
          tools: sdef.tools,
          schema: sdef.schema,
          model: st.id === 'brief' || st.id === 'review' ? cfg.planningModel : cfg.workerModel,
          effort: st.id === 'research' ? cfg.effort : 'low',
          mock: { intro: `On the ${st.label.toLowerCase()} station.`, steps: st.id === 'research' ? [{ tool: 'WebSearch', input: { query: request.slice(0, 60) }, result: '8 results' }] : [], structured: MOCK[st.id](request, line) },
        });
        st.output = parse(res);
        st.status = 'done';
        st.note = null;
        st.finishedAt = Date.now();
        office.sendMessage(m.id, st.agent, 'maya', 'handoff', `${st.label} is done and on the belt.`);
      } catch (err) {
        st.status = 'failed';
        st.error = err.message;
        st.finishedAt = Date.now();
        office.changed();
        throw err;
      }
      office.changed();
    }
    const review = line.stations.find((s) => s.id === 'review')?.output;
    if (review?.verdict === 'rework' && review.reworkStation && line.reworks < 1) {
      line.reworks += 1;
      let reset = false;
      for (const st of line.stations) {
        if (st.id === review.reworkStation) reset = true;
        if (reset) {
          st.status = st.id === review.reworkStation ? 'rework' : 'waiting';
          if (st.id === review.reworkStation) st.note = review.notes;
        }
      }
      office.sendMessage(m.id, 'diego', line.stations.find((s) => s.id === review.reworkStation).agent, 'review', `Back to ${review.reworkStation}: ${review.notes}`);
      office.changed();
      continue;
    }
    break;
  }
  line.ready = assemble(line);
}

/** Practice outputs for simulation mode. */
const MOCK = {
  brief: (req) => ({ topic: req.slice(0, 80), audience: 'Founders and solo creators curious about AI tools', goal: 'Get saves and follows', angle: 'Which AI tools people actually keep using after a month', tone: 'Friendly, direct, no hype', format: 'single image', cta: 'Save this and follow for weekly tool picks', mustInclude: ['one real number'], avoid: ['hype words like "revolutionary"'] }),
  research: () => ({
    findings: [
      { point: 'Usage limits are the most common complaint about AI coding tools', why: 'A relatable pain point to open with', source: 'Example forum thread (simulated)', url: 'https://example.com/thread', date: '2026-10-12' },
      { point: 'Teams mix two or three tools instead of picking one', why: 'Supports a "stack, not a single tool" angle', source: 'Example survey (simulated)', url: 'https://example.com/survey', date: '2026-09-30' },
      { point: 'Short demo clips get more saves than long reviews', why: 'Shapes the format and CTA', source: 'Example creator report (simulated)', url: 'https://example.com/report', date: '2026-10-02' },
    ],
    trend: 'People are moving from trying every AI tool to settling on a small, dependable stack.',
    gaps: 'Simulated research: no real sources were read.',
  }),
  hook: () => ({
    options: [
      { text: 'Most people quit their AI tool within a month. Here is why.', style: 'surprising fact', score: 7, why: 'Curiosity gap' },
      { text: 'You do not need 10 AI tools. You need 3.', style: 'bold claim', score: 9, why: 'Short, specific, easy to save' },
      { text: 'Which AI tool did you actually keep using?', style: 'question', score: 6, why: 'Invites comments but weaker on scroll' },
    ],
    pick: 1,
  }),
  caption: (req, line) => {
    const h = line.stations.find((s) => s.id === 'hook')?.output;
    const first = h?.options?.[h.pick ?? 0]?.text ?? 'You do not need 10 AI tools. You need 3.';
    return { caption: `${first}\n\nThe biggest complaint we see? Hitting usage limits halfway through real work.\n\nSo the people who stick with AI keep a small stack: one for writing, one for code, one for research.\n\nSave this, then tell me your three in the comments.`, hashtags: ['#AItools', '#productivity', '#creatortips', '#techstack', '#workflow', '#startups'], cta: 'Save and comment your three tools' };
  },
  visual: () => ({ size: '1080x1350 (portrait)', concept: 'Three tool cards stacked like a hand of playing cards', layout: 'Big headline at the top, three cards fanned in the center, small handle at the bottom', textOnImage: 'You need 3 AI tools', palette: ['#0F172A', '#38BDF8', '#F8FAFC'], style: 'Clean flat illustration, soft shadows, lots of space', altText: 'Three fanned cards labeled Write, Code and Research under the headline "You need 3 AI tools"', imagePrompt: 'Flat minimal illustration, portrait 4:5, three rounded cards fanned like playing cards labeled Write, Code, Research, navy background, sky-blue accents, bold white headline "You need 3 AI tools", soft shadows, generous whitespace' }),
  review: (req, line) => ({
    checks: [
      { check: 'Hook is the first line and under 125 characters', pass: true, note: '' },
      { check: 'Every claim is backed by research', pass: true, note: '' },
      { check: 'Tone and audience match the brief', pass: true, note: '' },
      { check: 'Clear call to action', pass: true, note: '' },
      { check: '5 to 15 hashtags', pass: true, note: '' },
      { check: 'Text on image is 8 words or fewer', pass: true, note: '' },
    ],
    verdict: line.reworks === 0 ? 'rework' : 'ready',
    reworkStation: line.reworks === 0 ? 'caption' : '',
    notes: line.reworks === 0 ? 'Tighten the second paragraph and name the actual number from the research.' : '',
  }),
};
