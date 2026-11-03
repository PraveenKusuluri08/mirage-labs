// Canned responses for simulation mode so the office can be explored without using Claude.
import fs from 'node:fs';
import path from 'node:path';
import { TEAMS, agentById } from './roster.js';

const RESEARCH_RE = /\b(research|investigate|compare|analy[sz]e|find out|study|market|survey|deep|which|best)\b/i;
const BUILD_RE = /\b(build|create|make|write|implement|code|fix|develop|generate|design|set ?up|deploy|script|app|website|tool|agent)\b/i;
const WEB_RE = /\b(website|web ?site|landing|portfolio|blog|web ?app|frontend|page)\b/i;
const AGENT_RE = /\b(ai agent|agent|chatbot|bot|assistant)\b/i;
const QUESTION_RE = /^(what|who|when|where|how (many|much)|is|are|define)\b/i;
const EMAIL_RE = /\b(email|inbox|gmail|mail|unread|draft|send (a |an )?mail|check my (e-?)?mail)\b/i;
const SHOP_RE = /\b(amazon|doordash|door dash|uber ?eats|instacart|order|buy|purchase|checkout|cart|food delivery|book a)\b/i;
const CONTENT_RE = /\b(instagram|insta|reels?|linkedin|tiktok|youtube|posts?|captions?|content|carousel|thumbnails?|social media|newsletter)\b/i;
const DOC_RE = /\b(documents?|write-?up|reports?|memos?|guides?|handbooks?|articles?|essays?|readmes?|briefings?)\b/i;
const CODE_RE = /\b(website|web ?site|landing|web ?app|frontend|backend|\bapp\b|code|script|component|program|software|\bapi\b)\b/i;

/** A document, report, or guide — not a website, app, or code. */
export function isDocumentRequest(request) {
  return DOC_RE.test(request) && !CODE_RE.test(request);
}

export function documentFor(request) {
  const aboutOffice = /\b(agent|office|application|app|mirage|how .{0,40}work)\b/i.test(request);
  if (!aboutOffice) {
    return `# ${short(request, 80)}\n\nThis document was written in simulation, from the request itself.\n\n## Request\n\n${request}\n\n## Draft\n\n- The request is treated as a document, so Priya writes it and saves \`DOCUMENT.md\` in this mission folder.\n- Nothing here was fetched from the web.\n- Turn simulation off in Settings if you want Claude or ChatGPT to research and write it for real.\n`;
  }
  return `# How the Mirage Labs agents work

You type a request in the bar at the bottom. Maya, the manager, reads it and picks the smallest team that can do it. Each person works in that mission's folder, then Maya puts the outcome on the wall behind her desk and in the panel on the right.

## Who does what

- **Maya (manager)** reads the request, assigns people, and writes the result you read.
- **Research** (Ravi, Lena, Omar, Zara) looks things up when the answer depends on outside facts.
- **Design** (Noah, Mei) draws a blueprint for a website, app, or agent. You approve it before anyone builds.
- **Execution** (Sofia, Kenji) writes code and files.
- **Quality** (Aisha, Diego) checks that a build works.
- **Docs** (Priya) writes documents like this one and saves them as \`DOCUMENT.md\`.
- **Personal assistants** (Nora, Leo, Ava) handle email and shopping. Sending mail or paying always waits for your approval.
- **Leadership** (Elena, Arjun, Victor) and **Dev** watch the company and the data center. They are not the ones who write the document.

## Where the result goes

The request stays on Maya's mission board so you can see what was asked. The document itself is a file in the mission folder, and the same text is what "Read the result" opens. A finished mission stays on that board, with the file name, until you send the next one.

## Simulation

The badge on this mission says simulation. The office still staffs the work and writes this file, but it does not call Claude or ChatGPT. Turn simulation off in Settings when you want a real model to write the document.
`;
}

const short = (s, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'deliverable';

/** Content creation: scouts and reference hunters in parallel, then planners, then writers. */
function contentPlan(request, connectors) {
  const ref = connectors.find((c) => c === 'drive' || c.startsWith('drive')) || connectors.find((c) => c.includes('folder')) || connectors[0];
  const social = connectors.find((c) => c.startsWith('zapier'));
  const linkedin = /linkedin/i.test(request);
  const a = [
    { id: 't', squad: 'Trend Scouts', team: 'research', objective: `Find what is working right now for: ${short(request, 80)}`, dependsOn: [], connectors: [],
      members: [{ assignee: 'lena', title: 'Trending formats and hooks', instructions: 'Find the formats, hooks and topics performing best this week.' }, ...(linkedin ? [] : [{ assignee: 'omar', title: 'Competitor and creator scan', instructions: 'Look at 5 similar creators and note what works.' }])] },
  ];
  if (ref) {
    a.push({ id: 'r', squad: 'Reference Hunters', team: 'research', objective: 'Pull brand kit, past posts and reference files from the connected drive', dependsOn: [], connectors: [ref],
      members: [{ assignee: 'zara', title: 'Dig through the drive references', instructions: `Use the ${ref} connector to list and read brand and reference files.` }] });
  }
  a.push({ id: 'p', squad: 'Content Planners', team: 'design', objective: 'Plan the posts: concepts, visuals and calendar', dependsOn: a.map((x) => x.id), connectors: [],
    members: [{ assignee: 'mei', title: 'Post concepts and visual direction', instructions: 'Turn the findings into concrete post concepts with a visual direction.' }, ...(linkedin ? [] : [{ assignee: 'noah', title: 'Posting calendar', instructions: 'Lay out the week as a calendar.' }])] });
  a.push({ id: 'w', squad: linkedin ? 'Post Writer' : 'Caption Writers', team: 'docs', objective: 'Write the final copy: captions, hooks and hashtags', dependsOn: ['p'], connectors: social ? [social] : [],
    members: [{ assignee: 'priya', title: linkedin ? 'Write the LinkedIn post' : 'Captions, hooks and hashtags', instructions: 'Write the final ready-to-post copy and save it as DOCUMENT.md.' }] });
  return {
    intro: 'Content job — forming squads for research, references, planning and writing.',
    structured: { summary: `Squads: ${a.map((x) => x.squad).join(' → ')}.`, directAnswer: '', depth: 'standard', projectType: 'other', assignments: a },
  };
}

export function managerPlan(request, connectors = []) {
  if (/\b(do it|something|surprise me)\b/i.test(request) && request.length < 40 && !/CEO answered/i.test(request)) {
    return { intro: 'Not sure what is wanted — asking first.', structured: { summary: 'Asking the CEO first.', question: 'What should the team make, and for which platform?', directAnswer: '', depth: 'quick', projectType: 'other', assignments: [] } };
  }
  if (CONTENT_RE.test(request) && !EMAIL_RE.test(request) && !CODE_RE.test(request)) return contentPlan(request, connectors);
  if (QUESTION_RE.test(request) && request.length < 70 && !BUILD_RE.test(request) && !EMAIL_RE.test(request) && !SHOP_RE.test(request)) {
    return {
      intro: 'Simple question — I can answer this myself.',
      structured: { summary: 'Answering directly; no team needed.', directAnswer: `**Simulated answer** to: _${request}_`, depth: 'quick', projectType: 'other', assignments: [] },
    };
  }
  const email = EMAIL_RE.test(request);
  const shop = SHOP_RE.test(request);
  if (email || shop) {
    const members = [];
    if (email && shop) {
      members.push({ assignee: 'nora', title: 'Coordinate email and shopping', instructions: 'Split the request: Leo handles mail, Ava handles the cart. Summarize for the CEO.' });
      members.push({ assignee: 'leo', title: 'Handle the email part', instructions: 'Read or draft mail. Any send waits for CEO approval.' });
      members.push({ assignee: 'ava', title: 'Handle the shopping part', instructions: 'Fill the cart then wait for checkout approval.' });
    } else if (email) {
      members.push({ assignee: 'leo', title: 'Check and handle email', instructions: `Personal email request: ${short(request, 120)}. List or search mail, summarize, draft if asked. Never send without approval.` });
    } else {
      members.push({ assignee: 'ava', title: 'Shop and stop at checkout', instructions: `Shopping request: ${short(request, 120)}. Fill the cart, show the total, wait for CEO approval. Do not pay.` });
    }
    return {
      intro: 'Personal request — routing to the concierge desk.',
      structured: {
        summary: shop && email ? 'Nora coordinates Leo (email) and Ava (shopping).' : email ? 'Leo will handle email.' : 'Ava will handle shopping and stop at checkout.',
        directAnswer: '',
        depth: 'quick',
        projectType: 'personal',
        assignments: [{ id: 'p', team: 'assistant', objective: short(request, 90), dependsOn: [], members }],
      },
    };
  }
  if (isDocumentRequest(request)) {
    return {
      intro: 'This is a document. Priya will write it and save the file.',
      structured: {
        summary: 'Priya writes the document and saves DOCUMENT.md in the mission folder.',
        directAnswer: '',
        depth: 'standard',
        projectType: 'document',
        assignments: [{
          id: 'w',
          team: 'docs',
          objective: `Write the document: ${short(request, 90)}`,
          dependsOn: [],
          members: [{ assignee: 'priya', title: 'Write the document', instructions: 'Write a clear Markdown document that answers the request. Save it as DOCUMENT.md.' }],
        }],
      },
    };
  }
  const research = RESEARCH_RE.test(request);
  const build = BUILD_RE.test(request);
  const web = WEB_RE.test(request);
  const agent = AGENT_RE.test(request);
  const deep = /\bdeep|thorough/i.test(request);
  const a = [];
  if (research || !build) {
    a.push({
      id: 'r', team: 'research', objective: `Research: ${short(request, 90)}`, dependsOn: [],
      members: deep
        ? [{ assignee: 'lena', title: 'Primary sources and facts', instructions: 'Find primary sources.' }, { assignee: 'omar', title: 'Options and trade-offs', instructions: 'Compare options.' }]
        : [{ assignee: 'lena', title: 'Key facts and sources', instructions: 'Find the key facts.' }],
    });
  }
  if (build && (web || agent)) {
    a.push({
      id: 'd', team: 'design', objective: `Blueprint for: ${short(request, 90)}`, dependsOn: a.map((x) => x.id),
      members: [{ assignee: web ? 'mei' : 'noah', title: web ? 'Pages, wireframes and style' : 'Agent architecture', instructions: 'Create the blueprint.' }],
    });
  }
  if (build) {
    a.push({
      id: 'x', team: 'execution', objective: `Build: ${short(request, 90)}`, dependsOn: a.map((x) => x.id),
      members: web
        ? [{ assignee: 'kenji', title: 'Pages and components', instructions: 'Build the pages.' }, { assignee: 'aisha', title: 'Styles and content', instructions: 'Build the styles.' }]
        : [{ assignee: 'kenji', title: 'Core implementation', instructions: 'Implement it.' }],
    });
    a.push({ id: 'q', team: 'quality', objective: 'Verify the build works', dependsOn: ['x'], members: [{ assignee: 'diego', title: 'Run and review', instructions: 'Verify.' }] });
  } else {
    a.push({ id: 'p', team: 'docs', objective: 'Write the CEO report', dependsOn: ['r'], members: [{ assignee: 'priya', title: 'CEO report', instructions: 'Write it up.' }] });
  }
  return {
    intro: 'Reading the request and staffing it with as few people as possible.',
    structured: {
      summary: `Routing through ${a.map((x) => TEAMS[x.team].name).join(' → ')}.`,
      directAnswer: '',
      depth: deep ? 'deep' : 'standard',
      projectType: web ? 'website' : agent ? 'ai_agent' : build ? 'app' : 'research',
      assignments: a,
    },
  };
}

const NOTES = {
  lena: '@Kenji: The most-recommended option has great docs — start from its quickstart.',
  omar: '@Sofia: Watch out for licensing on option B.',
  kenji: '@Diego: Tests live in tests/ — run them with the command in README.',
  aisha: '@Kenji: I put shared colors in styles/theme.css, please import it.',
};

export function work(agent, title, request = '', { team = agent.team, connectors = [] } = {}) {
  const file = `${slug(title)}.md`;
  const email = EMAIL_RE.test(`${title} ${request}`);
  const shop = SHOP_RE.test(`${title} ${request}`);
  const assistantSteps = () => {
    if (agent.id === 'ava' || (shop && !email)) {
      return [
        { tool: 'WebSearch', input: { query: title }, result: 'Opened the store page (simulated Chrome).' },
        { tool: 'purchase_request_approval', input: { merchant: shop && /doordash/i.test(`${title} ${request}`) ? 'DoorDash' : 'Amazon', items: short(title, 80), amountUsd: 34.5 }, result: 'Waiting for CEO approval at checkout.' },
      ];
    }
    if (agent.id === 'leo' || email) {
      const send = /\b(send|reply|draft|write back)\b/i.test(`${title} ${request}`);
      const steps = [
        { tool: 'email_list', input: { limit: 8 }, result: '3 unread: Priya (docs draft), Amazon (shipped), DoorDash (receipt).' },
      ];
      if (send) {
        steps.push({ tool: 'email_request_send', input: { to: 'priya@miragelabs.local', subject: 'Re: Weekly docs draft', body: 'Looks good — ship it Friday.' }, result: 'Waiting for CEO approval to send.' });
      }
      return steps;
    }
    return [
      { tool: 'email_list', input: { limit: 5 }, result: 'Inbox triaged (simulated).' },
    ];
  };
  const steps = {
    research: [
      { tool: 'WebSearch', input: { query: title }, result: '10 results: docs, benchmarks, community threads…' },
      { tool: 'WebFetch', input: { url: 'https://example.com/primary-source', prompt: 'Extract key facts' }, result: 'Extracted 6 key facts.' },
      { tool: 'Write', input: { file_path: `notes/${agent.id}-${file}` }, result: 'File written.' },
    ],
    execution: [
      { tool: 'Read', input: { file_path: 'BLUEPRINT.md' }, result: 'Read blueprint.' },
      { tool: 'Write', input: { file_path: `src/${slug(title)}.html` }, result: 'File written.' },
      { tool: 'Bash', input: { command: 'npm test' }, result: '4 passed' },
    ],
    quality: [
      { tool: 'Glob', input: { pattern: 'src/**/*' }, result: 'src/…' },
      { tool: 'Bash', input: { command: 'npm test' }, result: '4 passed' },
    ],
    design: [
      { tool: 'Read', input: { file_path: 'notes/' }, result: 'Read the squad notes.' },
      { tool: 'Write', input: { file_path: `plan/${slug(title)}.md` }, body: `# ${title}\n\nSimulated plan for: ${request}\n`, result: 'File written.' },
    ],
    docs: [
      { tool: 'Write', input: { file_path: 'DOCUMENT.md' }, body: documentFor(request || title), result: 'Wrote DOCUMENT.md' },
    ],
    assistant: assistantSteps(),
  }[team] ?? [];
  for (const c of [...connectors].reverse()) {
    steps.unshift(
      { tool: `mcp__${c}__search_files`, input: { query: short(title, 40) }, result: `Found 6 matching files in ${c}: brand-kit.pdf, past-posts/, moodboard.png…` },
      { tool: `mcp__${c}__read_file`, input: { path: 'brand-kit.pdf' }, result: 'Colors: coral + navy. Voice: friendly, short sentences. (simulated)' },
    );
  }
  const saved = steps.find((s) => s.tool === 'Write')?.input.file_path;
  const assistantText = agent.team === 'docs'
    ? `- Wrote \`DOCUMENT.md\` for: ${short(request || title, 140)}.\n- Open the mission result, or the file in this mission's folder.`
    : agent.team === 'assistant'
    ? agent.id === 'ava'
      ? `- Filled a simulated cart.\n- Checkout is waiting for your approval (nothing was paid).`
      : agent.id === 'leo'
        ? steps.some((s) => s.tool === 'email_request_send')
          ? `- Checked simulated Gmail (3 unread).\n- A send is waiting for your approval. Nothing went out yet.`
          : `- Checked simulated Gmail.\n- Unread: Priya (docs draft), Amazon (shipped), DoorDash (receipt).\n- Nothing was sent.`
        : `- Coordinated the concierge desk (simulated).`
    : `- Completed: ${title} (simulated).\n- Key point A, key point B.${saved ? `\n- Saved \`${saved}\`.` : ''}${NOTES[agent.id] ? `\n\n${NOTES[agent.id]}` : ''}`;
  const asks = /\bask me\b/i.test(request) && !/CEO answered/i.test(request) && ['lena', 'mei', 'priya'].includes(agent.id);
  return {
    intro: `On it — ${title.toLowerCase()}.`,
    steps,
    text: asks ? `${assistantText}\n\nASK_CEO: Which tone do you want for this — playful or professional?` : assistantText,
  };
}

export function blueprint(request) {
  const web = WEB_RE.test(request) || !AGENT_RE.test(request);
  return {
    intro: 'Sketching the blueprint for the CEO to review.',
    structured: web
      ? {
          title: short(request, 50), kind: 'website',
          summary: 'A clean, fast marketing site with a strong hero, social proof and a simple contact flow.',
          pages: [
            { name: 'Home', path: '/', purpose: 'Convert visitors', sections: [
              { name: 'Top bar', layout: 'nav', content: 'Logo, links, call-to-action button' },
              { name: 'Hero', layout: 'hero', content: 'Headline, subheading, primary button, product image' },
              { name: 'Features', layout: 'features', content: 'Three key benefits with icons' },
              { name: 'Testimonials', layout: 'testimonials', content: 'Three customer quotes' },
              { name: 'Call to action', layout: 'cta', content: 'Start today banner' },
              { name: 'Footer', layout: 'footer', content: 'Links, social, copyright' },
            ] },
            { name: 'Blog', path: '/blog', purpose: 'Content', sections: [
              { name: 'Top bar', layout: 'nav', content: 'Navigation' },
              { name: 'Posts', layout: 'cards', content: 'Post cards with cover image' },
              { name: 'Footer', layout: 'footer', content: 'Links' },
            ] },
            { name: 'Contact', path: '/contact', purpose: 'Leads', sections: [
              { name: 'Top bar', layout: 'nav', content: 'Navigation' },
              { name: 'Contact form', layout: 'form', content: 'Name, email, message, send' },
              { name: 'Footer', layout: 'footer', content: 'Links' },
            ] },
          ],
          architecture: [],
          style: { palette: ['#0f172a', '#f59e0b', '#fef3c7', '#14b8a6'], fonts: 'Inter / Playfair Display', mood: 'Warm, confident, minimal' },
          techStack: ['Astro', 'Tailwind CSS', 'Netlify'],
          buildSteps: ['Scaffold Astro project', 'Build layout + nav/footer', 'Home sections', 'Blog list from Markdown', 'Contact form', 'Deploy'],
          openQuestions: ['Do you have a logo and brand colors?'],
        }
      : {
          title: short(request, 50), kind: 'ai_agent',
          summary: 'A tool-using assistant with a chat UI, an agent loop on a Claude model, web search and a memory store.',
          pages: [
            { name: 'Chat', path: '/', purpose: 'Talk to the agent', sections: [
              { name: 'Header', layout: 'nav', content: 'Agent name and settings' },
              { name: 'Conversation', layout: 'chat', content: 'Messages with tool-call chips' },
              { name: 'Composer', layout: 'form', content: 'Message box and send' },
            ] },
          ],
          architecture: [
            { id: 'ui', name: 'Chat UI', kind: 'ui', description: 'React chat interface', connectsTo: ['api'] },
            { id: 'api', name: 'API server', kind: 'api', description: 'Streams responses', connectsTo: ['agent'] },
            { id: 'agent', name: 'Agent loop', kind: 'agent', description: 'Plan → call tools → answer', connectsTo: ['llm', 'search', 'memory'] },
            { id: 'llm', name: 'Claude model', kind: 'model', description: 'Reasoning and tool use', connectsTo: [] },
            { id: 'search', name: 'Web search tool', kind: 'tool', description: 'Fresh information', connectsTo: ['web'] },
            { id: 'memory', name: 'Memory store', kind: 'data', description: 'Conversation + facts (SQLite)', connectsTo: [] },
            { id: 'web', name: 'Search API', kind: 'external', description: 'Third-party search', connectsTo: [] },
          ],
          style: { palette: ['#111827', '#6366f1', '#f9fafb'], fonts: 'Inter', mood: 'Calm, focused' },
          techStack: ['TypeScript', 'Node.js', 'Claude API', 'SQLite'],
          buildSteps: ['Agent loop with tool schema', 'Web search tool', 'Memory store', 'Streaming API', 'Chat UI'],
          openQuestions: ['Which tools beyond web search?'],
        },
  };
}

const mbText = (b) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export function chat(agent, question, { stats, missions, attachments = [] }) {
  const last = missions[missions.length - 1];
  if (attachments.length) {
    return {
      intro: 'Reading what you attached.',
      steps: [],
      text: `I can see you attached ${attachments.join(', ')}.\n\nThis is a practice answer, so I am not reading the file for real. Turn simulation off in Settings if you want me to use the document.`,
    };
  }
  if (agent.id === 'dev' && stats) {
    const top = stats.missions.slice(0, 3).map((m) => `- ${m.files} files, about ${mbText(m.bytes)}`).join('\n');
    const recent = stats.recentFiles.slice(0, 3).map((f) => `- ${String(f.path).split('/').pop()}`).join('\n');
    return {
      intro: 'Let me look at what we have saved.',
      steps: [
        { tool: 'Glob', input: { pattern: '*/**' }, result: `${stats.totalFiles} files` },
        ...(stats.recentFiles[0] ? [{ tool: 'Read', input: { file_path: stats.recentFiles[0].path }, result: '(file contents)' }] : []),
      ],
      text: `We have saved about **${mbText(stats.totalBytes)}** across **${stats.totalFiles} files** from ${stats.folderCount} requests.\n\nThe biggest piles of work:\n${top || '- nothing saved yet'}\n\nSaved most recently:\n${recent || '- nothing yet'}\n\nThis is a practice answer. Turn simulation off in Settings for a real look at the files.`,
    };
  }
  return {
    intro: 'Good question.',
    steps: [],
    text: `${last ? `The latest thing you asked was “${short(last.prompt, 80)}”. It ${last.status === 'done' ? 'finished' : last.status === 'failed' ? 'did not finish' : 'is still in progress'}.` : 'You have not sent a request yet. Tell Maya what you want from the bar at the bottom.'}\n\nThis is a practice answer, so I am not looking anything up. Turn simulation off in Settings if you want a real reply.`,
  };
}

export function final(request, assignments, workspace) {
  let body = '';
  if (workspace) {
    try { body = fs.readFileSync(path.join(workspace, 'DOCUMENT.md'), 'utf8').trim(); } catch { /* no document was written */ }
  }
  const people = assignments.map((a) => {
    const names = [...new Set((a.members ?? []).map((m) => agentById[m.assignee]?.name).filter(Boolean))];
    const who = names.length ? names.join(' and ') : 'Someone';
    return `- **${who}** finished: ${a.objective}`;
  }).join('\n');
  const text = body
    ? `**What happened**\nThe write-up is ready.\n\n**What each person did**\n${people}\n\n**What to do next**\nOpen the write-up and read it. Nothing else is needed from you.`
    : `**What happened**\nThis was a practice run, so nothing was built for real.\n\n**What each person did**\n${people || '- No one was assigned.'}\n\n**What to do next**\nTurn simulation off in Settings, then ask again if you want it done for real.`;
  const names = assignments.flatMap((a) => (a.members ?? []).map((m) => agentById[m.assignee]?.name)).filter(Boolean);
  const structured = {
    headline: body ? 'Your write-up is ready: 3 options compared side by side.' : `Practice run: here is how the team would answer "${request.slice(0, 60)}".`,
    verdict: body ? 'ready' : 'partial',
    highlights: [
      { icon: '🏆', title: 'Best overall pick', detail: 'Example Tool A: easiest to start with, free for up to 10 people (simulated).', source: 0 },
      { icon: '💸', title: 'Cheapest option', detail: 'Example Tool B costs $5 per person each month, half the price of the others (simulated).', source: 1 },
      { icon: '⚠️', title: 'Watch out for', detail: 'Example Tool C locks reports behind its top plan (simulated).', source: -1 },
    ],
    numbers: [{ value: '3', label: 'options compared' }, { value: '$5', label: 'lowest price per seat' }],
    sources: [
      { title: 'Example pricing page (simulated)', url: 'https://example.com/pricing', date: '2026-10-14' },
      { title: 'Example review (simulated)', url: 'https://example.com/review', date: '2026-09-30' },
    ],
    confidence: 'medium',
    confidenceWhy: 'Practice data only; turn simulation off for real sources',
    next: body ? { label: 'Open the write-up', detail: 'Skim the comparison table and pick one to trial.' } : { label: 'Turn simulation off', detail: 'Then ask again to get real answers with real sources.' },
    people: names.map((n) => ({ name: n, did: 'Did their part of the job (simulated)' })),
    answer: text,
  };
  return { intro: 'Pulling the team reports together for the CEO.', text, structured };
}

/** Writes the missing document for an already finished simulated document request. */
export function backfillDocuments(missions) {
  let changed = false;
  for (const m of missions) {
    if (m.status !== 'done' || !m.simulation || !isDocumentRequest(m.prompt) || !m.workspace) continue;
    const file = path.join(m.workspace, 'DOCUMENT.md');
    if (!fs.existsSync(file)) {
      fs.mkdirSync(m.workspace, { recursive: true });
      fs.writeFileSync(file, documentFor(m.prompt));
      changed = true;
    }
    if (!String(m.finalReport || '').includes('**What happened**')) {
      m.finalReport = final(m.prompt, m.plan?.assignments ?? [], m.workspace).text;
      changed = true;
    }
  }
  return changed;
}

const TALK_LINES = [
  'Honestly, I think the simple version wins here. Fewer moving parts.',
  'I disagree a little. The simple version breaks the moment someone asks a follow-up.',
  'Fair point. Maybe we start simple and add the follow-up path later?',
  'That works for me. I would still keep one clear example in the first version.',
  'Agreed. I can take the example if nobody else wants it.',
  'I like it. Let us see what the CEO thinks before we go further.',
];
const ROOM_LINES = [
  'Did anyone else see the new coffee machine? It looks like a spaceship.',
  'Lena, that source you found yesterday was really good. Thanks.',
  'Would you rather debug for a day or write docs for a day?',
  'PASS',
  'I think the orchard trees are growing faster than the cabins.',
  'Omar, you are not allowed to say "trade-off" until lunch.',
  'Honest question: does anyone here actually like Mondays?',
];
export function roomLine(agent, n) {
  const line = ROOM_LINES[(agent.id.length + n) % ROOM_LINES.length];
  return line === 'PASS' ? line : `(simulated) ${line}`;
}

export function talkLine(agent, turn) {
  const i = (agent.id.length + turn) % TALK_LINES.length;
  return `(simulated) ${TALK_LINES[i]}`;
}
