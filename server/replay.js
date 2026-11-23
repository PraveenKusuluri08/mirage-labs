import fs from 'node:fs';
import path from 'node:path';

/**
 * Office Replay: a finished job told back as a short, shareable story. Who planned, who built, who
 * talked to whom, what QA caught, what it cost. It is built from what the office already saved
 * (tasks and messages), so watching it makes no model calls. File contents, tool calls and anything
 * that looks like a key, an email address or a local path are left out.
 */

export const DEFAULT_CTA = 'https://mirage-labs-six.vercel.app';
export const REPLAY_FILE = 'mirage-replay.html';
const MAX_EVENTS = 140;
const MESSAGE_KINDS = new Set(['request', 'assignment', 'handoff', 'report', 'review', 'approval', 'question', 'talk', 'note', 'hire']);

const SECRET = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}/g,
  /\b(ghp|gho|ghs|github_pat|xox[abp]|AKIA)[A-Za-z0-9_-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
  /\b[A-Fa-f0-9]{32,}\b/g,
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/g,
];

/** Text safe to show anyone: no keys, emails, local paths or long blobs. */
export function scrub(text, n = 180) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (const re of SECRET) s = s.replace(re, '[hidden]');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  s = s.replace(/(?:~|\/(?:Users|home|private|tmp|var))\/[^\s"'`)]+/g, (p) => p.split('/').filter(Boolean).at(-1) ?? 'a file');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

const STEP = { plan: 'Planning the job', blueprint: 'Drawing the blueprint', consolidate: 'Putting the pieces together', final: 'Writing the report' };

/**
 * The story of one job. `people` maps an agent id to { name, role, team, shirt }; `teams` maps a team
 * id to { name, color }. Events are in real time; the player paces them.
 */
export function buildReplay({ mission: m, tasks = [], messages = [], people = {}, teams = {}, cta = DEFAULT_CTA }) {
  if (!m) throw new Error('No such job');
  const events = [];
  const seen = new Set();
  const add = (e) => {
    if (!(e.t > 0)) return;
    if (e.who && e.who !== 'ceo') seen.add(e.who);
    if (e.to && e.to !== 'ceo') seen.add(e.to);
    events.push(e);
  };

  add({ t: m.createdAt, type: 'start', who: 'ceo', text: scrub(m.prompt, 220) });
  const own = tasks.filter((t) => t.missionId === m.id && t.kind !== 'chat' && !t.quiet && t.startedAt);
  for (const t of own) {
    add({ t: t.startedAt, type: 'work', who: t.agentId, text: scrub(STEP[t.kind] ?? t.title, 120) });
    if (t.finishedAt && ['done', 'failed'].includes(t.status)) {
      add({ t: t.finishedAt, type: t.status === 'done' ? 'done' : 'failed', who: t.agentId, text: t.status === 'done' ? 'Finished' : 'Hit a problem', usd: Math.round((t.costUsd || 0) * 100) / 100 });
    }
  }
  for (const msg of messages) {
    if (msg.missionId !== m.id || !MESSAGE_KINDS.has(msg.kind) || msg.from === msg.to) continue;
    if (msg.from === 'ceo' && msg.kind === 'request') continue; // the brief itself, already the opening line
    add({ t: msg.t, type: 'say', who: msg.from, to: msg.to, kind: msg.kind, text: scrub(msg.summary) });
  }
  for (const q of m.questions ?? []) {
    if (q.answer && q.answeredAt) add({ t: q.answeredAt, type: 'say', who: 'ceo', to: q.from, kind: 'answer', text: scrub(q.answer) });
  }

  const sites = Object.values(m.deploy?.sites ?? {}).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const end = m.finishedAt || Math.max(m.createdAt, ...events.map((e) => e.t));
  add({ t: end + 1, type: 'end', who: 'maya', text: scrub(m.result?.headline || (m.status === 'done' ? 'The job is finished.' : `The job ended: ${m.status}.`), 200) });
  events.sort((a, b) => a.t - b.t);

  const castIds = [...seen].filter((id) => people[id]);
  const cast = castIds.map((id) => ({ id, name: people[id].name, role: people[id].role, team: people[id].team, shirt: people[id].shirt }));
  const usedTeams = [...new Set(cast.map((p) => p.team))].map((id) => ({ id, name: teams[id]?.name ?? id, color: teams[id]?.color ?? '#888' }));
  const counts = {
    people: cast.length,
    messages: events.filter((e) => e.type === 'say').length,
    steps: own.length,
    fixes: own.filter((t) => t.status === 'failed').length + (m.isFix ? 1 : 0),
  };
  return {
    v: 1,
    id: m.id,
    title: scrub(m.prompt, 90),
    status: m.status,
    verdict: m.result?.verdict ?? null,
    startedAt: m.createdAt,
    durationMs: Math.max(0, end - m.createdAt),
    costUsd: Math.round((m.costUsd || 0) * 100) / 100,
    counts,
    liveUrl: sites[0]?.url ?? null,
    cta,
    cast,
    teams: usedTeams,
    events: thin(events).map(({ t, ...e }) => ({ ...e, at: t - m.createdAt })),
  };
}

/** Keeps a long job watchable: drops the oldest chatter first, never the start, the end or the work. */
function thin(events) {
  if (events.length <= MAX_EVENTS) return events;
  const keep = new Set(events.filter((e) => e.type !== 'say'));
  const talk = events.filter((e) => e.type === 'say');
  const room = Math.max(0, MAX_EVENTS - keep.size);
  const every = talk.length / Math.max(1, room);
  for (let i = 0; i < room; i += 1) keep.add(talk[Math.floor(i * every)]);
  return events.filter((e) => keep.has(e));
}

/** Playback seconds for each event: real gaps squeezed so any job plays in about a minute. */
export function pace(events) {
  let s = 0;
  return events.map((e, i) => {
    if (i > 0) {
      const gap = Math.max(0, (e.at - events[i - 1].at) / 1000);
      s += Math.min(2.4, Math.max(e.type === 'say' ? 1.1 : 0.7, Math.sqrt(gap) * 0.3));
    }
    return Math.round(s * 100) / 100;
  });
}

/** Saves a finished job's replay, so it outlives the office trimming old messages. */
export function saveReplay(dataDir, replay) {
  const dir = path.join(dataDir, 'replays');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, `${replay.id.replace(/[^\w-]/g, '')}.json`), JSON.stringify(replay), { mode: 0o600 });
}

export function loadReplay(dataDir, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'replays', `${String(id).replace(/[^\w-]/g, '')}.json`), 'utf8'));
  } catch {
    return null;
  }
}

/** The small "watch how it was built" link added to a live site's front page. */
export function addBadge(html) {
  const badge = `<a href="/${REPLAY_FILE}" target="_blank" rel="noopener" style="position:fixed;right:14px;bottom:14px;z-index:2147483647;display:inline-flex;align-items:center;gap:7px;padding:8px 13px;border-radius:999px;background:#111;color:#fff;font:600 12.5px/1 system-ui,-apple-system,sans-serif;text-decoration:none;box-shadow:0 4px 18px rgba(0,0,0,.25)"><span style="display:inline-block;width:0;height:0;border-left:7px solid #f59e0b;border-top:4.5px solid transparent;border-bottom:4.5px solid transparent"></span>Built by AI agents · watch how</a>`;
  const s = String(html);
  if (s.includes(REPLAY_FILE)) return s;
  return /<\/body>/i.test(s) ? s.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${badge}</body>`) : `${s}${badge}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A single self-contained page that plays the replay. No outside scripts, so it works from any host. */
export function renderReplayHtml(replay) {
  const times = pace(replay.events);
  const data = JSON.stringify({ ...replay, events: replay.events.map((e, i) => ({ ...e, s: times[i] })) }).replace(/</g, '\\u003c');
  const title = `How AI agents built: ${replay.title}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Mirage Labs</title>
<meta name="description" content="Watch a team of AI agents plan, build, test and ship this job, step by step.">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${replay.counts.people} AI agents · ${replay.counts.messages} handoffs · $${replay.costUsd.toFixed(2)}. Watch the replay.">
<style>${CSS}</style></head>
<body>
<header class="top">
  <div class="brand"><span class="logo">◆</span> Mirage Labs <span class="tag">Office Replay</span></div>
  <h1 id="title"></h1>
  <div class="chips" id="chips"></div>
</header>
<main class="stage">
  <section class="floor"><svg id="floor" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid meet" role="img" aria-label="The office floor"></svg>
    <div class="endcard" id="endcard" hidden>
      <div class="end-in">
        <div class="end-kicker" id="endKicker"></div>
        <h2 id="endHead"></h2>
        <div class="end-stats" id="endStats"></div>
        <div class="end-actions">
          <a class="btn ghost" id="openSite" target="_blank" rel="noopener" hidden>Open the result ↗</a>
          <button class="btn ghost" id="again">↺ Watch again</button>
          <a class="btn primary" id="cta" target="_blank" rel="noopener">Build yours with Mirage Labs →</a>
        </div>
      </div>
    </div>
  </section>
  <aside class="feed" aria-live="polite"><div class="feed-h">What happened</div><ol id="feed"></ol></aside>
</main>
<footer class="bar">
  <button id="play" class="pp" aria-label="Pause">❚❚</button>
  <input id="scrub" type="range" min="0" max="1000" value="0" aria-label="Replay position">
  <span id="clock" class="clock">0:00</span>
  <button id="speed" class="sp">1×</button>
</footer>
<script id="data" type="application/json">${data}</script>
<script>${PLAYER}</script>
</body></html>`;
}

const CSS = `
:root{--bg:#0d0f12;--panel:#15181d;--line:#262b33;--text:#eef0f3;--dim:#9aa3ae;--accent:#f59e0b;--ok:#22c55e;--bad:#ef4444}
@media (prefers-color-scheme: light){:root:not([data-theme="dark"]){--bg:#f6f5f2;--panel:#fff;--line:#e3e0da;--text:#17181a;--dim:#6b7280}}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;flex-direction:column;min-height:100vh}
.top{padding:16px 20px 8px}
.brand{font-weight:700;font-size:13px;letter-spacing:.02em;display:flex;align-items:center;gap:8px}
.logo{color:var(--accent)}.tag{font-weight:600;color:var(--dim);border:1px solid var(--line);border-radius:999px;padding:2px 8px;font-size:11.5px}
h1{font-size:clamp(18px,2.6vw,26px);margin:8px 0 8px;line-height:1.25;text-wrap:balance}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{font-size:12.5px;color:var(--dim);background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:3px 10px}
.chip b{color:var(--text);font-variant-numeric:tabular-nums}
.stage{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:14px;padding:8px 20px;min-height:0}
.floor{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:14px;overflow:hidden;min-height:340px}
svg{width:100%;height:100%;display:block}
.feed{background:var(--panel);border:1px solid var(--line);border-radius:14px;display:flex;flex-direction:column;min-height:0;max-height:calc(100vh - 210px)}
.feed-h{font-size:12px;font-weight:700;color:var(--dim);text-transform:uppercase;letter-spacing:.06em;padding:12px 14px 6px}
#feed{list-style:none;margin:0;padding:0 8px 10px;overflow:auto;flex:1}
#feed li{padding:7px 8px;border-radius:8px;font-size:13.5px;animation:in .35s ease-out}
#feed li .w{font-weight:650}#feed li .x{color:var(--dim)}#feed li.now{background:color-mix(in srgb,var(--accent) 12%,transparent)}
@keyframes in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.bar{display:flex;align-items:center;gap:12px;padding:12px 20px 18px}
.pp,.sp{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:10px;height:36px;min-width:44px;font:600 14px system-ui;cursor:pointer}
#scrub{flex:1;accent-color:var(--accent)}.clock{font-variant-numeric:tabular-nums;color:var(--dim);font-size:13px;min-width:36px}
.endcard{position:absolute;inset:0;display:grid;place-items:center;background:color-mix(in srgb,var(--bg) 82%,transparent);backdrop-filter:blur(6px);padding:16px}
.end-in{max-width:560px;text-align:center;animation:in .5s ease-out}
.end-kicker{color:var(--accent);font-weight:700;font-size:13px;letter-spacing:.04em;text-transform:uppercase}
.end-in h2{font-size:clamp(20px,3vw,28px);margin:8px 0 14px;line-height:1.25;text-wrap:balance}
.end-stats{display:flex;justify-content:center;flex-wrap:wrap;gap:18px;margin-bottom:20px}
.end-stats div{font-size:12.5px;color:var(--dim)}.end-stats b{display:block;font-size:24px;color:var(--text);font-variant-numeric:tabular-nums}
.end-actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;height:42px;padding:0 16px;border-radius:11px;font:650 14px system-ui;text-decoration:none;cursor:pointer;border:1px solid var(--line)}
.btn.ghost{background:transparent;color:var(--text)}.btn.primary{background:var(--accent);color:#111;border-color:transparent}
.zone-name{font:700 12px system-ui;letter-spacing:.06em;text-transform:uppercase}
.nm{font:600 12px system-ui;fill:var(--text)}.rl{font:11px system-ui;fill:var(--dim)}
.bub{font:500 12.5px system-ui;fill:#111}
@media (max-width:760px){.stage{grid-template-columns:1fr;padding:8px 16px}.top{padding:14px 16px 6px}.bar{padding:10px 16px 16px}.feed{max-height:260px}.floor{min-height:300px}}
@media (prefers-reduced-motion: reduce){#feed li,.end-in{animation:none}}
`;

// The player: draws the office from the replay at any moment t, so scrubbing and replaying are exact.
const PLAYER = `
(function(){
var R=JSON.parse(document.getElementById('data').textContent);
var E=R.events, T=(E.length?E[E.length-1].s:0)+2.5;
var NS='http://www.w3.org/2000/svg', svg=document.getElementById('floor');
var $=function(id){return document.getElementById(id)};
function el(tag,attrs,parent,text){var n=document.createElementNS(NS,tag);for(var k in attrs)n.setAttribute(k,attrs[k]);if(text!=null)n.textContent=text;(parent||svg).appendChild(n);return n}
function money(v){return '$'+(v||0).toFixed(2)}
function dur(ms){var m=Math.round(ms/60000);return m<1?'under a minute':m<60?m+' min':Math.floor(m/60)+' h '+(m%60)+' min'}
function who(id){if(id==='ceo')return {name:'You',role:'CEO',shirt:'#f59e0b'};for(var i=0;i<R.cast.length;i++)if(R.cast[i].id===id)return R.cast[i];return {name:id,role:'',shirt:'#888'}}

$('title').textContent=R.title;
var chips=[[R.counts.people,'AI agents'],[R.counts.messages,'handoffs'],[R.counts.steps,'steps'],[money(R.costUsd),'total cost'],[dur(R.durationMs),'start to finish']];
chips.forEach(function(c){var s=document.createElement('span');s.className='chip';s.innerHTML='<b></b> ';s.firstChild.textContent=c[0];s.appendChild(document.createTextNode(c[1]));$('chips').appendChild(s)});

// Layout: the CEO's desk on the left, one zone per team in a grid.
var pos={ceo:{x:80,y:310}}, W=1000,H=620, teams=R.teams, cols=Math.min(3,Math.max(1,Math.ceil(Math.sqrt(teams.length)))), rows=Math.ceil(teams.length/cols)||1;
var gx=170, gw=(W-gx-20)/cols, gh=(H-40)/rows;
el('rect',{x:20,y:250,width:120,height:120,rx:14,fill:'none',stroke:'#f59e0b','stroke-opacity':.5,'stroke-dasharray':'5 5'});
el('text',{x:80,y:244,'text-anchor':'middle',class:'zone-name',fill:'#f59e0b'},null,'CEO');
teams.forEach(function(tm,i){
  var c=i%cols,r=Math.floor(i/cols),x=gx+c*gw+8,y=20+r*gh+8,w=gw-16,h=gh-16;
  el('rect',{x:x,y:y,width:w,height:h,rx:16,fill:tm.color,'fill-opacity':.08,stroke:tm.color,'stroke-opacity':.45});
  el('text',{x:x+14,y:y+24,class:'zone-name',fill:tm.color},null,tm.name);
  var mem=R.cast.filter(function(p){return p.team===tm.id}), per=Math.min(mem.length,3), lines=Math.ceil(mem.length/per)||1;
  mem.forEach(function(p,j){var cc=j%per, rr=Math.floor(j/per);pos[p.id]={x:x+w*(cc+1)/(per+1),y:y+38+(h-50)*(rr+.5)/lines}});
});
var lines=el('g',{}), people=el('g',{}), bubbles=el('g',{});
var nodes={};
function person(id){
  var p=who(id), q=pos[id]; if(!q) return;
  var g=el('g',{transform:'translate('+q.x+','+q.y+')'},people);
  var ring=el('circle',{r:27,fill:'none',stroke:'#f59e0b','stroke-width':3,opacity:0},g);
  el('circle',{r:21,fill:p.shirt||'#888'},g);
  el('text',{y:6,'text-anchor':'middle',fill:'#fff',style:'font:700 15px system-ui'},g,(p.name||'?').slice(0,1));
  var badge=el('text',{x:16,y:-14,'text-anchor':'middle',style:'font:700 15px system-ui',opacity:0},g,'✓');
  el('text',{y:40,'text-anchor':'middle',class:'nm'},g,p.name);
  var task=el('text',{y:55,'text-anchor':'middle',class:'rl'},g,p.role||'');
  nodes[id]={ring:ring,badge:badge,task:task,role:p.role||''};
}
person('ceo'); R.cast.forEach(function(p){person(p.id)});

function clip(s,n){s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s}
function wrap(s,n){var w=String(s).split(' '),out=[],cur='';w.forEach(function(x){if((cur+' '+x).trim().length>n){if(cur)out.push(cur);cur=x}else cur=(cur+' '+x).trim()});if(cur)out.push(cur);return out.slice(0,3)}

var feed=$('feed'), shown=0;
function verb(e){
  if(e.type==='start')return ['You','asked: “'+e.text+'”'];
  if(e.type==='work')return [who(e.who).name,'started: '+e.text];
  if(e.type==='done')return [who(e.who).name,'finished'+(e.usd?' ('+money(e.usd)+')':'')];
  if(e.type==='failed')return [who(e.who).name,'hit a problem and flagged it'];
  if(e.type==='say')return [who(e.who).name+' → '+who(e.to).name,e.text];
  return ['Maya',e.text];
}
function feedTo(n){
  if(n<shown){feed.innerHTML='';shown=0}
  for(;shown<n;shown++){var v=verb(E[shown]),li=document.createElement('li'),b=document.createElement('span');b.className='w';b.textContent=v[0];var x=document.createElement('span');x.className='x';x.textContent=' '+v[1];li.appendChild(b);li.appendChild(x);feed.appendChild(li)}
  var prev=feed.querySelector('.now');if(prev)prev.classList.remove('now');if(feed.lastChild){feed.lastChild.classList.add('now');feed.scrollTop=feed.scrollHeight}
}

function draw(t){
  var n=0;while(n<E.length&&E[n].s<=t)n++;
  var working={},done={},failed={};
  for(var i=0;i<n;i++){var e=E[i];if(e.type==='work'){working[e.who]=e.text;delete done[e.who]}if(e.type==='done'){delete working[e.who];done[e.who]=1}if(e.type==='failed'){delete working[e.who];failed[e.who]=1}}
  for(var id in nodes){var nd=nodes[id],on=!!working[id];
    nd.ring.setAttribute('opacity',on?(0.55+0.45*Math.sin(t*5)):0);
    nd.badge.setAttribute('opacity',done[id]||failed[id]?1:0);nd.badge.textContent=failed[id]&&!done[id]?'!':'✓';nd.badge.setAttribute('fill',failed[id]&&!done[id]?'#ef4444':'#22c55e');
    nd.task.textContent=on?clip(working[id],26):nd.role;nd.task.style.fill=on?'#f59e0b':''}
  lines.innerHTML='';bubbles.innerHTML='';
  for(var j=Math.max(0,n-6);j<n;j++){var m=E[j],age=t-m.s;
    if(m.type==='say'&&age<2.2&&pos[m.who]&&pos[m.to]){var a=pos[m.who],b=pos[m.to],k=Math.min(1,age/0.9);
      el('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#f59e0b','stroke-opacity':.35*(1-age/2.2),'stroke-width':2,'stroke-dasharray':'4 6'},lines);
      el('circle',{cx:a.x+(b.x-a.x)*k,cy:a.y+(b.y-a.y)*k,r:6,fill:'#f59e0b'},lines);
      bubble(a,m.text,1-Math.max(0,age-1.6)/0.6)}
    if((m.type==='start')&&age<2.4)bubble(pos.ceo,m.text,1-Math.max(0,age-1.8)/0.6)}
  feedTo(n);
  var over=t>=T-0.05;$('endcard').hidden=!over;
  $('scrub').value=Math.round(t/T*1000);$('clock').textContent=Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
}
function bubble(a,text,op){
  var ls=wrap(clip(text,110),34),w=Math.max.apply(null,ls.map(function(l){return l.length}))*6.6+20,h=ls.length*16+12;
  var x=Math.min(W-w-6,Math.max(6,a.x-w/2)),y=Math.max(6,a.y-48-h);
  var g=el('g',{opacity:Math.max(0,Math.min(1,op))},bubbles);
  el('rect',{x:x,y:y,width:w,height:h,rx:10,fill:'#fff',stroke:'#e5e7eb'},g);
  ls.forEach(function(l,i){el('text',{x:x+10,y:y+20+i*16,class:'bub'},g,l)});
}

// End card
var ok=R.status==='done';
$('endKicker').textContent=ok?'Done · '+dur(R.durationMs)+' · '+money(R.costUsd):'Stopped · '+R.status;
$('endHead').textContent=(E.length&&E[E.length-1].type==='end')?E[E.length-1].text:R.title;
[[R.counts.people,'agents'],[R.counts.messages,'handoffs'],[R.counts.steps,'steps'],[money(R.costUsd),'cost']].forEach(function(s){var d=document.createElement('div'),b=document.createElement('b');b.textContent=s[0];d.appendChild(b);d.appendChild(document.createTextNode(s[1]));$('endStats').appendChild(d)});
if(R.liveUrl&&/^https:\\/\\//.test(R.liveUrl)){$('openSite').href=R.liveUrl;$('openSite').hidden=false}
if(/^https:\\/\\//.test(R.cta||'')){$('cta').href=R.cta}else{$('cta').hidden=true}

var t=0,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches,speed=1,last=null;
function setPlay(p){playing=p;$('play').textContent=p?'❚❚':'▶';$('play').setAttribute('aria-label',p?'Pause':'Play');last=null}
setPlay(playing);
function loop(now){if(playing){if(last!=null)t=Math.min(T,t+(now-last)/1000*speed);last=now;if(t>=T)setPlay(false)}draw(t);requestAnimationFrame(loop)}
$('play').onclick=function(){if(t>=T)t=0;setPlay(!playing)};
$('again').onclick=function(){t=0;setPlay(true)};
$('speed').onclick=function(){speed=speed===1?2:speed===2?4:1;this.textContent=speed+'×'};
$('scrub').oninput=function(){t=this.value/1000*T;last=null};
if(!playing)t=T;
requestAnimationFrame(loop);
})();
`;
