// Builds everything the showcase recording needs, in ~/mirage-demo, without touching your real office:
//   data/                an empty office with your installed design skills
//   workspace/           where the demo jobs save their files
//   career-ops-data/     a FICTIONAL job-search profile (Alex Rivera, made-up companies)
//   assets/              illustrated bakery photos to upload on camera
// Run:  node docs/showcase/seed-demo.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BASE = path.join(os.homedir(), 'mirage-demo');
const D = { data: path.join(BASE, 'data'), work: path.join(BASE, 'workspace'), career: path.join(BASE, 'career-ops-data'), assets: path.join(BASE, 'assets') };
for (const d of Object.values(D)) fs.mkdirSync(d, { recursive: true });
const write = (rel, text) => {
  const f = path.join(D.career, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};

// ---- skills: the ones you installed, copied so the demo office has them
const skillsSrc = path.join(ROOT, 'data', 'skills');
if (fs.existsSync(skillsSrc)) {
  fs.cpSync(skillsSrc, path.join(D.data, 'skills'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'data', 'skills.json'), path.join(D.data, 'skills.json'));
}

// ---- Careers: a fictional candidate and made-up companies
write('cv.md', `# CV -- Alex Rivera

**Location:** Austin, TX
**Email:** alex@example.com

## Professional Summary

AI engineer building agent systems, retrieval pipelines and evaluation tooling. Ships to production, measures what matters.

## Work Experience

### Northbeam Labs -- Remote
**Senior AI Engineer** · 2024 - Present
- Built a support agent used by 2,000 people, cutting ticket handling time by 35%.
- Designed a retrieval pipeline with hybrid search and reranking.

### Tallow & Finch -- Austin, TX
**ML Engineer** · 2021 - 2024
- Shipped a demand forecasting model used by 40 stores.
`);
write('config/profile.yml', `candidate:
  full_name: "Alex Rivera"
  email: "alex@example.com"
  location: "Austin, TX"

target_roles:
  primary:
    - "Senior AI Engineer"
    - "LLM Engineer"

narrative:
  headline: "AI engineer building agent systems, retrieval and evaluation tooling"
`);
const JOBS = [
  ['lumen-labs', 'Lumen Labs', 'Senior AI Engineer, Agents', 'Remote, US', '185000-235000 USD', '2026-10-24'],
  ['northwind-ai', 'Northwind AI', 'LLM Engineer, Retrieval', 'Austin, TX', '170000-215000 USD', '2026-10-22'],
  ['kestrel', 'Kestrel Systems', 'ML Platform Engineer', 'Remote, US', '160000-200000 USD', '2026-10-20'],
  ['orchard-health', 'Orchard Health', 'Applied AI Engineer', 'New York, NY', '175000-220000 USD', '2026-10-27'],
  ['pivot-robotics', 'Pivot Robotics', 'Machine Learning Engineer, Perception', 'Boston, MA', '', '2026-10-26'],
  ['saffron', 'Saffron Pay', 'AI Engineer, Fraud', 'Remote, US', '165000-205000 USD', '2026-10-25'],
  ['tidewater', 'Tidewater Data', 'Staff ML Engineer', 'Seattle, WA', '210000-260000 USD', '2026-10-23'],
  ['harbor-learning', 'Harbor Learning', 'LLM Product Engineer', 'Remote, US', '150000-190000 USD', '2026-10-21'],
  ['quill', 'Quill Cloud', 'Senior Backend Engineer, AI', 'Denver, CO', '165000-210000 USD', '2026-10-19'],
  ['mosaic-media', 'Mosaic Media', 'Applied Scientist, Generative AI', 'Los Angeles, CA', '', '2026-10-18'],
  ['fernhill', 'Fernhill Energy', 'Data and ML Engineer', 'Remote, US', '140000-180000 USD', '2026-10-17'],
  ['basalt', 'Basalt Security', 'Machine Learning Engineer, Threat Detection', 'Remote, US', '170000-220000 USD', '2026-10-16'],
];
const url = (slug, title) => `https://jobs.example.com/${slug}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
write('data/pipeline.md', `# Pipeline — Pending URLs\n\n## Pending\n\n${JOBS.map(([s, c, t, l, pay, d]) => `- [ ] ${url(s, t)} | ${c} | ${t} | ${l}${pay ? ` | ${pay}` : ''} | posted: ${d}`).join('\n')}\n`);
const EVAL = [
  ['001', 0, 4.4, 'Apply', 'Agents are the day job here, and the pay is above your range.'],
  ['002', 1, 4.0, 'Apply', 'Retrieval work matches your CV almost line for line.'],
  ['003', 2, 3.6, 'Consider', 'Platform work, a step sideways from your target.'],
];
const report = (num, j, score, decision, why) => `# Evaluation: ${JOBS[j][1]} — ${JOBS[j][2]}

**Date:** 2026-10-28
**Score:** ${score}/5
**URL:** ${url(JOBS[j][0], JOBS[j][2])}
**Decision:** ${decision}
**Legitimacy:** High Confidence

**Why:** ${why}

## A) Role summary

| Field | Value |
|---|---|
| Company | ${JOBS[j][1]} |
| Role | ${JOBS[j][2]} |
| Location | ${JOBS[j][3]} |
| Pay | ${JOBS[j][4] || 'Not listed'} |

## B) Fit with your CV

- Your support-agent work (2,000 users, 35% faster tickets) is the same kind of system.
- Hybrid search and reranking appear in the posting twice.
- Gap: the posting mentions a frontend component; your CV shows little of it.

## C) Level and pay

The level matches your seniority. The range sits above your usual target.

## D) Next step

${decision === 'Apply' ? 'Apply on the company page, and read the tailored CV first.' : 'Worth a look if you want to move toward platform work.'}
`;
for (const [num, j, score, decision, why] of EVAL) write(`reports/${num}-${JOBS[j][0]}-2026-10-28.md`, report(num, j, score, decision, why));
write('data/applications.md', `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
${EVAL.map(([n, j, s, d]) => `| ${Number(n)} | 2026-10-28 | ${JOBS[j][1]} | ${JOBS[j][2]} | ${s}/5 | Evaluated | ✅ | [${n}](../reports/${n}-${JOBS[j][0]}-2026-10-28.md) | ${d} |`).join('\n')}
`);
const cols = ['timestamp', 'status', 'companies', 'boards', 'found', 'filtered_title', 'filtered_tier', 'filtered_location', 'filtered_posting_age', 'filtered_salary', 'filtered_content', 'filtered_cooldown', 'dupes', 'new_added', 'errors'];
write('data/scan-runs.tsv', `${cols.join('\t')}\n${[new Date(Date.now() - 20 * 3600e3).toISOString(), 'completed', 94, 1, 14529, 14363, 0, 116, 23, 0, 0, 0, 0, 12, 0].join('\t')}\n`);
fs.mkdirSync(path.join(D.career, 'output'), { recursive: true });
fs.mkdirSync(path.join(D.career, 'jds'), { recursive: true });

// ---- pictures: illustrated bakery photos and a logo, drawn here so there are no licensing questions
const BG = (a, b) => `<defs><radialGradient id="g" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="800" height="600" fill="url(#g)"/>`;
const board = '<ellipse cx="400" cy="440" rx="300" ry="62" fill="#b9854e"/><ellipse cx="400" cy="430" rx="290" ry="54" fill="#d9a766"/>';
const SVG = {
  sourdough: `${BG('#fbe9c8', '#e8c48b')}${board}<ellipse cx="400" cy="360" rx="205" ry="112" fill="#8c4f22"/><ellipse cx="400" cy="340" rx="195" ry="100" fill="#b86e32"/><ellipse cx="400" cy="325" rx="170" ry="78" fill="#cf8a45"/>${[[-90, 0], [-30, -6], [30, -6], [90, 0]].map(([x, r]) => `<path d="M${400 + x - 38} ${322 + (r ? 8 : 0)} q 38 -34 76 0" stroke="#f3d6a2" stroke-width="9" fill="none" stroke-linecap="round"/>`).join('')}<g fill="#fff8ea" opacity=".7">${Array.from({ length: 40 }, (_, i) => `<circle cx="${230 + ((i * 53) % 340)}" cy="${290 + ((i * 29) % 90)}" r="${2 + (i % 3)}"/>`).join('')}</g>`,
  croissant: `${BG('#fdeed3', '#ecc58f')}${board}<g transform="translate(400 345)"><path d="M-210 40 Q -120 -140 0 -150 Q 120 -140 210 40 Q 120 -30 0 -40 Q -120 -30 -210 40Z" fill="#a8581f"/>${[-150, -85, -20, 45, 110].map((x, i) => `<ellipse cx="${x * 0.95}" cy="${-70 + Math.abs(x) * 0.22}" rx="${46 - Math.abs(x) * 0.08}" ry="64" transform="rotate(${x * 0.28} ${x} -40)" fill="${i % 2 ? '#d58b3a' : '#e2a24f'}" stroke="#a8581f" stroke-width="4"/>`).join('')}</g>`,
  babka: `${BG('#f8e6cf', '#dcb283')}${board}<rect x="205" y="262" width="390" height="150" rx="38" fill="#4b2a18"/><rect x="215" y="270" width="370" height="132" rx="32" fill="#7a4a2b"/>${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${230 + i * 60} 278 q 30 28 0 56 q -30 28 0 56" stroke="#3a1d10" stroke-width="13" fill="none" stroke-linecap="round"/>`).join('')}<g fill="#f4e3c7" opacity=".55">${Array.from({ length: 24 }, (_, i) => `<circle cx="${230 + ((i * 41) % 340)}" cy="${280 + ((i * 17) % 100)}" r="3"/>`).join('')}</g>`,
  hero: `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd9a0"/><stop offset="1" stop-color="#fbe7c6"/></linearGradient></defs><rect width="800" height="600" fill="url(#s)"/><circle cx="400" cy="330" r="190" fill="#f6b25e" opacity=".55"/><circle cx="400" cy="330" r="130" fill="#f08c3c" opacity=".8"/><rect y="330" width="800" height="270" fill="#8a5330"/><rect y="330" width="800" height="14" fill="#c98e55"/>${[130, 300, 500, 670].map((x, i) => `<ellipse cx="${x}" cy="300" rx="${i % 2 ? 62 : 80}" ry="${i % 2 ? 38 : 46}" fill="${['#b86e32', '#d58b3a', '#a8581f', '#cf8a45'][i]}"/>`).join('')}`,
  logo: `<rect width="800" height="600" fill="#fbf3e4"/><circle cx="400" cy="300" r="190" fill="#c73e2b"/><circle cx="400" cy="320" r="120" fill="#f6b25e"/><path d="M270 400 a 130 130 0 0 1 260 0Z" fill="#fbf3e4"/><path d="M290 400 a 110 110 0 0 1 220 0Z" fill="#b86e32"/>`,
};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
for (const [name, body] of Object.entries(SVG)) {
  await page.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">${body}</svg></body>`);
  await page.screenshot({ path: path.join(D.assets, `${name}.png`) });
}
// the tailored CV for the first evaluated job, as a real PDF
await page.setContent(`<body style="font:14px/1.5 Georgia,serif;margin:48px;color:#222"><h1 style="margin:0">Alex Rivera</h1><div style="color:#666">Austin, TX · alex@example.com</div><h3>Summary</h3><p>AI engineer building agent systems, retrieval pipelines and evaluation tooling. Tailored for Lumen Labs: Senior AI Engineer, Agents.</p><h3>Experience</h3><b>Northbeam Labs</b>, Senior AI Engineer, 2024 to present<ul><li>Built a support agent used by 2,000 people, cutting ticket handling time by 35%.</li><li>Designed a retrieval pipeline with hybrid search and reranking.</li></ul><b>Tallow &amp; Finch</b>, ML Engineer, 2021 to 2024<ul><li>Shipped a demand forecasting model used by 40 stores.</li></ul></body>`);
await page.pdf({ path: path.join(D.career, 'output', 'cv-alex-rivera-001-lumen-labs-2026-10-28.pdf'), format: 'Letter' });
await browser.close();
console.log('seeded', BASE, '\n', fs.readdirSync(D.assets).join(', '), '\n', fs.readdirSync(path.join(D.career, 'reports')).join(', '));
