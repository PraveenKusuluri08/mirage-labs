import { useEffect, useRef, useState } from 'react';
import type { Agent, DeployHost, Message, Mission, Task, Team, TeamId } from '../types';
import { api } from '../api';
import { prettyModel } from '../layout';
import { Markdown, fmtTime } from './AgentPanel';
import { Avatar } from './Character';
import { ResultCardView } from './ResultCard';
import { GoLive } from './GoLive';

interface Props {
  missions: Mission[];
  tasks: Task[];
  messages: Message[];
  agents: Agent[];
  teams: Record<TeamId, Team>;
  missionId: string | null;
  onPickMission: (id: string) => void;
  onSelectAgent: (id: string) => void;
  onOpenBlueprint: (m: Mission) => void;
  onOpenBriefing: (m: Mission) => void;
  canControl: boolean;
  isMac: boolean;
  /** Show just one tab without the tab bar (phone layout). */
  fixedTab?: Tab;
  onCollapse?: () => void;
  onOpenLine?: () => void;
  deployHosts?: DeployHost[];
}

export const STATUS: Record<Mission['status'], string> = {
  awaiting_mac_approval: 'Waiting for approval',
  awaiting_loop_check: 'Check this fix',
  planning: 'Getting started',
  awaiting_quote: 'Price needs your OK',
  over_cap: 'Paused at the price cap',
  in_progress: 'Working on it',
  awaiting_approval: 'Waiting for your OK',
  needs_input: 'Waiting for your answer',
  finalizing: 'Almost ready',
  done: 'Ready',
  failed: 'Didn’t finish',
  cancelled: 'Stopped',
};

function plainError(error: string) {
  try {
    const parsed = JSON.parse(error) as { message?: string; error?: { message?: string } };
    return parsed.error?.message || parsed.message || error;
  } catch {
    return error;
  }
}

export type Tab = 'mission' | 'chat' | 'history';

export function MissionBoard({ missions, tasks, messages, agents, teams, missionId, onPickMission, onSelectAgent, onOpenBlueprint, onOpenBriefing, canControl, isMac, fixedTab, onCollapse, onOpenLine, deployHosts = [] }: Props) {
  const [ownTab, setTab] = useState<Tab>('mission');
  const tab = fixedTab ?? ownTab;
  const mission = missions.find((m) => m.id === missionId) ?? missions[missions.length - 1] ?? null;
  const missionMessages = mission ? messages.filter((m) => m.missionId === mission.id) : messages;
  const held = isMac ? missions.filter((m) => m.status === 'awaiting_mac_approval' && m.id !== mission?.id) : [];

  return (
    <div className="panel-body">
      {!fixedTab && (
        <div className="tabs">
          <button className={tab === 'mission' ? 'on' : ''} onClick={() => setTab('mission')}>This job</button>
          <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>Team chat</button>
          <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>All jobs</button>
          {onCollapse && <button className="icon-btn ghost push" onClick={onCollapse} title="Hide panel">⟩</button>}
        </div>
      )}

      {tab === 'mission' && held.length > 0 && (
        <div className="held-list">
          {held.map((m) => (
            <button key={m.id} className="held" onClick={() => onPickMission(m.id)}>📱 {m.source} sent a mission — review</button>
          ))}
        </div>
      )}

      {tab === 'mission' && (mission ? (
        <MissionView mission={mission} tasks={tasks} agents={agents} teams={teams} canControl={canControl} isMac={isMac} onSelectAgent={onSelectAgent} onOpenBlueprint={onOpenBlueprint} onOpenBriefing={onOpenBriefing} onRetried={onPickMission} onOpenLine={onOpenLine} deployHosts={deployHosts} />
      ) : (
        <div className="empty big">
          Nothing here yet. Type what you need in the box at the bottom, and the team takes it from there.
        </div>
      ))}

      {tab === 'chat' && <TeamChat messages={missionMessages} agents={agents} />}

      {tab === 'history' && (
        <div className="list">
          {!missions.length && <div className="empty">No jobs yet.</div>}
          {[...missions].reverse().map((m) => (
            <button key={m.id} className={`history ${m.id === mission?.id ? 'on' : ''}`} onClick={() => { onPickMission(m.id); setTab('mission'); }}>
              <span className="history-prompt">{m.prompt}</span>
              <span className="history-meta">
                <span className={`status-pill ${m.status}`}>{STATUS[m.status]}</span>
                <span className="muted small">{whenLabel(m.createdAt)}{m.files?.length ? ` · ${m.files.length} file${m.files.length > 1 ? 's' : ''}` : ''}{m.source ? ` · from ${m.source}` : ''}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const TOOL_WORDS: [RegExp, string][] = [
  [/^mcp__/, 'Using a connected app'],
  [/^(search_files|Glob|Grep|LS)$/i, 'Looking through the files'],
  [/^Read$/i, 'Reading a file'],
  [/^(Write|Edit|MultiEdit)$/i, 'Writing'],
  [/^WebSearch$/i, 'Searching the web'],
  [/^WebFetch$/i, 'Reading a web page'],
  [/^Bash$/i, 'Running a step on the Mac'],
];

/** "Using search_files" means nothing to most people; say what it is doing instead. */
function plainActivity(text: string) {
  const tool = /^Using (\S+)$/.exec(text?.trim() ?? '')?.[1];
  if (!tool) return text || 'Working…';
  return TOOL_WORDS.find(([re]) => re.test(tool))?.[1] ?? 'Working…';
}

function howLong(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} sec`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hr${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${Math.round(h / 24)} days`;
}

function whenLabel(t: number) {
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

function TeamChat({ messages, agents }: { messages: Message[]; agents: Agent[] }) {
  const who = (id: string) => agents.find((a) => a.id === id);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  if (!messages.length) return <div className="empty">No conversations yet. When a job is running, people talk here in the order they speak.</div>;
  return (
    <div className="list chat">
      {messages.map((m) => {
        const from = who(m.from);
        const to = m.to === 'ceo' ? 'you' : who(m.to)?.name ?? m.to;
        return (
          <div key={m.id} className={`chat-msg ${m.kind}`}>
            {from ? <Avatar look={from.look} size={28} /> : <div className="ceo-avatar">👤</div>}
            <div className="chat-body">
              <div className="chat-head"><b>{from?.name ?? 'You'}</b> <span className="muted">→ {to}</span> <span className="muted small">{fmtTime(m.t)}</span></div>
              <div className="chat-text">{m.summary}</div>
            </div>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

function useTick(active: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => set((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
}

const FILE_KIND: Record<string, { icon: string; label: string }> = {
  docx: { icon: 'W', label: 'Word document' },
  pptx: { icon: 'P', label: 'PowerPoint deck' },
  pdf: { icon: 'PDF', label: 'PDF' },
  xlsx: { icon: 'X', label: 'Excel spreadsheet' },
  csv: { icon: 'CSV', label: 'Spreadsheet' },
  md: { icon: 'MD', label: 'Notes' },
  html: { icon: '</>', label: 'Web page' },
  htm: { icon: '</>', label: 'Web page' },
  css: { icon: 'CSS', label: 'Styles' },
  js: { icon: 'JS', label: 'Script' },
  json: { icon: '{ }', label: 'Data' },
  png: { icon: 'IMG', label: 'Picture' },
  jpg: { icon: 'IMG', label: 'Picture' },
  svg: { icon: 'SVG', label: 'Picture' },
};

/** Words written for the team ("ready for CEO review") read better spoken to you. */
function forYou(text: string) {
  return text
    .replace(/\b(?:the )?CEO's\b/g, 'your')
    .replace(/\b(?:the )?CEO (review|approval|sign-off|feedback)\b/gi, 'your $1')
    .replace(/\bthe CEO\b/g, 'you')
    .replace(/\bCEO\b/g, 'you');
}

function firstSentence(text: string, max = 150) {
  const one = (text.split('\n')[0] ?? '').split(/(?<=[.!?])\s/)[0].trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

const names = (ids: string[], agents: Agent[]) => {
  const list = ids.map((id) => agents.find((a) => a.id === id)?.name ?? id);
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
};

const STATION_ABOUT: Record<string, string> = {
  brief: 'Work out who the post is for and what it should say',
  research: 'Find what is working on Instagram right now, with sources',
  hook: 'Write a few opening lines and pick the one that stops the scroll',
  caption: 'Write the caption and hashtags',
  visual: 'Describe the image to make: layout, colours and text',
  review: 'Check everything against the quality bar',
};
const lineName = (name: string) => `Your ${/post$/i.test(name) ? name : `${name} post`}`;

type StepState = 'done' | 'now' | 'next' | 'stuck' | 'skipped';
const STEP_WORD: Record<StepState, string> = { done: 'Done', now: 'Now', next: 'Next', stuck: 'Didn’t finish', skipped: 'Skipped' };
interface JobStep { id: string; state: StepState; title: string; sub?: string; people: string[]; color?: string; report?: string | null; skills?: string[] }

/** Every job as the same simple list: what each step is, who does it, and whether it is done. */
function jobSteps(mission: Mission, tasks: Task[], teams: Record<TeamId, Team>): JobStep[] {
  const ended = mission.status === 'failed' || mission.status === 'cancelled';
  const halt: StepState = mission.status === 'cancelled' ? 'skipped' : 'stuck';
  if (mission.line) {
    return mission.line.stations.map((s) => ({
      id: s.id,
      title: s.label,
      sub: s.status === 'rework' ? 'Being redone after the review' : s.edited ? 'You edited this' : STATION_ABOUT[s.id],
      people: [s.agent],
      state: s.status === 'done' ? 'done' : s.status === 'failed' ? 'stuck' : ended ? halt : s.status === 'waiting' ? 'next' : 'now',
    }));
  }
  const planTask = tasks.find((t) => t.kind === 'plan');
  const finalTask = tasks.find((t) => t.kind === 'final');
  const assignments = mission.plan?.assignments ?? [];
  const planned = Boolean(mission.plan) || planTask?.status === 'done';
  const steps: JobStep[] = [{
    id: 'plan',
    title: assignments.length || !planned ? 'Understand what you need and pick the team' : 'Work out your answer',
    people: ['maya'],
    state: planned ? 'done' : ended ? halt : mission.status === 'awaiting_mac_approval' || mission.status === 'awaiting_loop_check' ? 'next' : 'now',
  }];
  for (const a of assignments) {
    const team = teams[a.team];
    const people = [...new Set(a.members?.map((m) => m.assignee) ?? (team ? [team.lead] : []))];
    const title = a.members?.length === 1 && a.members[0].title ? a.members[0].title : a.squad || team?.name || 'Work on it';
    const state: StepState = a.status === 'done' ? 'done' : a.status === 'failed' ? 'stuck' : ended ? halt : a.status === 'running' ? 'now' : 'next';
    steps.push({ id: a.id, title: forYou(title), sub: forYou(firstSentence(a.objective)), people, color: team?.color, state, report: a.report, skills: a.skillsUsed ?? a.skills });
  }
  if (assignments.length) {
    steps.push({
      id: 'final',
      title: 'Put it all together for you',
      people: ['maya'],
      state: mission.status === 'done' ? 'done' : ended ? halt : mission.status === 'finalizing' || finalTask?.status === 'running' ? 'now' : 'next',
    });
  }
  return steps;
}

function headline(mission: Mission, working: Agent[], agents: Agent[]): { icon: string; title: string; text: string; tone: string } {
  const asker = mission.questions?.find((q) => !q.answer)?.from;
  const files = mission.files ?? [];
  switch (mission.status) {
    case 'awaiting_mac_approval':
      return { icon: '📱', title: 'Waiting for approval', text: `Sent from ${mission.source ?? 'another device'}. It starts once someone approves it on the Mac.`, tone: 'you' };
    case 'awaiting_loop_check':
      return { icon: '🔁', title: 'Check this fix first', text: 'This looks like the same fix again. It hasn’t started, so nothing has been spent.', tone: 'you' };
    case 'awaiting_quote':
      return { icon: '💲', title: 'Price needs your OK', text: `About $${mission.quote?.estimateUsd.toFixed(2) ?? '?'}. Nothing more is spent until you say go.`, tone: 'you' };
    case 'over_cap':
      return { icon: '⏸', title: 'Paused at the price cap', text: `It has spent $${mission.costUsd.toFixed(2)} of its $${mission.capUsd?.toFixed(2) ?? '?'} cap. Keep going, or stop and keep what’s done.`, tone: 'you' };
    case 'planning':
      return { icon: '🧭', title: 'Getting started', text: 'Maya is reading your request and choosing who should work on it.', tone: 'work' };
    case 'in_progress':
      return { icon: '⚙️', title: 'Working on it', text: working.length ? `${names(working.map((a) => a.id), agents)} ${working.length > 1 ? 'are' : 'is'} on it right now.` : 'The team is on it.', tone: 'work' };
    case 'needs_input':
      return { icon: '✋', title: 'Waiting for your answer', text: `${asker ? names([asker], agents) : 'Someone'} has a question. The job is paused until you reply below.`, tone: 'you' };
    case 'awaiting_approval':
      return { icon: '✋', title: 'Waiting for your OK', text: 'The plan is ready. Look it over, then approve it or ask for changes.', tone: 'you' };
    case 'finalizing':
      return { icon: '✍️', title: 'Almost ready', text: 'The work is done. Maya is putting it together for you.', tone: 'work' };
    case 'done': {
      const kinds = [...new Set(files.map((f) => FILE_KIND[f.split('.').pop()?.toLowerCase() ?? '']?.label ?? 'file'))];
      const text = mission.line?.ready ? (mission.line.media?.length ? '' : 'Almost there: the post needs a picture.')
        : files.length ? `Your ${kinds.join(' and ')}${files.length > 1 ? 's are' : ' is'} ready below.`
          : mission.fromMemory ? 'Answered from earlier work, so it took no time.'
            : '';
      if (mission.line?.ready && !mission.line.media?.length) return { icon: '📷', title: 'Almost ready', text, tone: 'you' };
      return { icon: '✓', title: 'Ready', text, tone: 'ok' };
    }
    case 'failed':
      return { icon: '!', title: 'This didn’t finish', text: 'Something went wrong part-way. Anything finished is kept below, and you can try again.', tone: 'bad' };
    default:
      return { icon: '■', title: 'Stopped', text: 'You stopped this job. Anything finished so far is kept below.', tone: 'muted' };
  }
}

function MissionView({ mission, tasks, agents, teams, canControl, isMac, onSelectAgent, onOpenBlueprint, onOpenBriefing, onRetried, onOpenLine, deployHosts }: {
  mission: Mission; tasks: Task[]; agents: Agent[]; teams: Record<TeamId, Team>; canControl: boolean; isMac: boolean; onSelectAgent: (id: string) => void; onOpenBlueprint: (m: Mission) => void; onOpenBriefing: (m: Mission) => void; onRetried: (id: string) => void; onOpenLine?: () => void; deployHosts: DeployHost[];
}) {
  const active = !['done', 'failed', 'cancelled'].includes(mission.status);
  useTick(active);
  const elapsed = (mission.finishedAt ?? Date.now()) - mission.createdAt;
  const mTasks = tasks.filter((t) => t.missionId === mission.id);
  const taskIds = new Set(mTasks.map((t) => t.id));
  const working = active ? agents.filter((a) => a.currentTaskId && taskIds.has(a.currentTaskId) && a.status !== 'idle') : [];
  const models = [...new Set(mTasks.map((t) => prettyModel(t.model)).filter(Boolean))];
  const cfg = mission.config;
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [folderMsg, setFolderMsg] = useState<string | null>(null);
  const agentOf = (id: string) => agents.find((a) => a.id === id);

  const review = async (action: 'approve' | 'revise') => {
    setError(null);
    try {
      await api.post(`/api/missions/${mission.id}/blueprint`, { action, feedback });
      setFeedback('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    setError(null);
    try {
      const created = await api.post<{ id: string }>(`/api/missions/${mission.id}/retry`);
      onRetried(created.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRetrying(false);
    }
  };

  const macDecision = async (action: 'approve' | 'reject') => {
    setError(null);
    try {
      await api.post(`/api/missions/${mission.id}/mac-approval`, { action });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const decide = async (what: 'quote' | 'cap' | 'loop-check', action: string) => {
    setError(null);
    try {
      await api.post(`/api/missions/${mission.id}/${what}`, { action });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const steps = jobSteps(mission, mTasks, teams);
  const doneSteps = steps.filter((s) => s.state === 'done').length;
  const head = headline(mission, working, agents);
  const asking = Boolean(mission.questions?.some((q) => !q.answer));
  const talk = <MissionTalk mission={mission} agents={agents} canControl={canControl} onFollowUp={onRetried} />;
  const files = mission.files ?? [];
  const hasResult = mission.status === 'done' || Boolean(mission.line?.ready) || files.length > 0;

  return (
    <div className="list mission job">
      <div className={`job-hero tone-${head.tone}`}>
        <div className="jh-top">
          <span className="jh-icon" aria-hidden="true">{active && head.tone === 'work' ? <span className="spinner" /> : head.icon}</span>
          <div className="jh-words">
            <div className="jh-title">{head.title}</div>
            {head.text && <div className="jh-text">{head.text}</div>}
          </div>
        </div>
        {steps.length > 1 && (
          <div className="jh-track" aria-label={`${doneSteps} of ${steps.length} steps done`}>
            {steps.map((st, i) => {
              const a = agentOf(st.people[0] ?? '');
              return (
                <span key={st.id} className="jt-item">
                  {i > 0 && <span className={`jt-link ${steps[i - 1].state === 'done' ? 'done' : ''}`} />}
                  <button className={`jt-step ${st.state}`} title={`${st.title}${a ? ` · ${a.name}` : ''} · ${STEP_WORD[st.state]}`} onClick={() => a && onSelectAgent(a.id)}>
                    {a ? <Avatar look={a.look} size={26} /> : <span>{i + 1}</span>}
                    <i className="jt-badge">{st.state === 'done' ? '✓' : st.state === 'stuck' ? '!' : ''}</i>
                  </button>
                </span>
              );
            })}
          </div>
        )}
        <div className="jh-ask">
          <p title={mission.prompt}>“{mission.prompt}”</p>
          {!!mission.attachments?.length && <span className="jh-note">📎 {mission.broughtForward ? 'Using files from the earlier job: ' : ''}{mission.attachments.join(', ')}</span>}
          {mission.broughtForward && !mission.attachments?.length && <span className="jh-note">📎 Using the files from the earlier job</span>}
          {!!mission.broughtIn?.length && <span className="jh-note">Also helping: {names(mission.broughtIn, agents)}</span>}
        </div>
        {mission.quote && <PriceLine mission={mission} />}
        <div className="jh-foot">
          <span className="muted small">{active ? `Started ${howLong(elapsed)} ago` : `Took ${howLong(elapsed)}`}{mission.source ? ` · sent from ${mission.source}` : ''}{mission.simulation ? ' · practice run' : ''}</span>
          {active && canControl && <button className="small-btn ghost-danger" onClick={() => api.post(`/api/missions/${mission.id}/cancel`)}>Stop</button>}
          {mission.status === 'failed' && canControl && <button className="primary small-btn" disabled={retrying} onClick={retry}>{retrying ? 'Starting…' : 'Try again'}</button>}
        </div>
      </div>

      {working.length > 0 && (
        <div className="job-now">
          {working.map((a) => (
            <button key={a.id} className="jn-row" onClick={() => onSelectAgent(a.id)} title={`See what ${a.name} is doing`}>
              <Avatar look={a.look} size={30} />
              <span className="jn-words"><b>{a.name}</b><span>{plainActivity(a.activity)}</span></span>
              <span className="jn-live" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {mission.error && (
        <div className="job-problem">
          <b>What went wrong</b>
          <span>{plainError(mission.error)}</span>
          {mission.status === 'failed' && <span className="muted small">Each step already tried 3 times on its own. “Try again” starts the whole job over.</span>}
        </div>
      )}
      {error && <div className="error-box">{error}</div>}

      {mission.status === 'awaiting_mac_approval' && (
        <div className="job-needs">
          <div className="jn-head">✋ Needs you</div>
          <p>{mission.source ?? 'A paired device'} sent this job. Should it run on this Mac?</p>
          {isMac ? (
            <div className="row">
              <button className="primary" onClick={() => macDecision('approve')}>Yes, run it</button>
              <button className="danger" onClick={() => macDecision('reject')}>No, turn it down</button>
            </div>
          ) : (
            <div className="hint">Waiting for someone to approve it on the Mac.</div>
          )}
        </div>
      )}

      {mission.status === 'awaiting_loop_check' && mission.loopCheck && (
        <div className="job-needs">
          <div className="jn-head">✋ Needs you</div>
          <p>{mission.loopCheck.text}</p>
          {mission.loopCheck.spentUsd > 0 && <p className="muted small">Spent on fixes for this work so far: ${mission.loopCheck.spentUsd.toFixed(2)}.</p>}
          {canControl ? (
            <div className="row">
              <button className="primary" onClick={() => decide('loop-check', 'stronger')}>Try a stronger model</button>
              <button onClick={() => decide('loop-check', 'anyway')}>Run it anyway</button>
              <button className="ghost-danger" onClick={() => decide('loop-check', 'stop')}>Don’t run it</button>
            </div>
          ) : <div className="hint">Waiting for someone to decide on the Mac.</div>}
          <span className="muted small">Tip: saying exactly what you see (“the menu button does nothing on iPhone”) helps more than “fix it again”.</span>
        </div>
      )}

      {mission.status === 'awaiting_quote' && mission.quote && (
        <div className="job-needs">
          <div className="jn-head">✋ Needs you</div>
          <p>Maya planned the work. Here’s the price before anyone starts:</p>
          <QuoteTable quote={mission.quote} />
          {canControl && (
            <div className="row">
              <button className="primary" onClick={() => decide('quote', 'approve')}>Go ahead, up to ${mission.quote.capUsd.toFixed(2)}</button>
              <button className="ghost-danger" onClick={() => decide('quote', 'cancel')}>Not now</button>
            </div>
          )}
        </div>
      )}

      {mission.status === 'over_cap' && (
        <div className="job-needs">
          <div className="jn-head">✋ Needs you</div>
          <p>This job reached its price cap of ${mission.capUsd?.toFixed(2)} (quoted about ${mission.quote?.estimateUsd.toFixed(2)}). Steps already running will finish; nothing new starts until you decide.</p>
          {canControl && (
            <div className="row">
              <button className="primary" onClick={() => decide('cap', 'raise')}>Keep going (+${Math.max(0.5, (mission.quote?.estimateUsd ?? 1) / 2).toFixed(2)})</button>
              <button className="ghost-danger" onClick={() => decide('cap', 'stop')}>Stop and keep what’s done</button>
            </div>
          )}
        </div>
      )}

      {mission.status === 'done' && mission.isFix && mission.changedFiles === 0 && (
        <div className="job-problem">
          <b>This fix changed nothing</b>
          <span>No file was added, changed or removed. If the problem is still there, describe exactly what you see, or try the Quality preset.</span>
        </div>
      )}

      {mission.status === 'awaiting_approval' && mission.blueprint && canControl && (
        <div className="job-needs">
          <div className="jn-head">✋ Needs you</div>
          <p>{agentOf(mission.blueprint.author)?.name ?? 'The design team'} drew up a plan. Have a look before anything gets built.</p>
          <button onClick={() => onOpenBlueprint(mission)}>🎨 Look at the plan</button>
          <textarea rows={2} value={feedback} placeholder="Want changes? e.g. add a pricing page…" onChange={(e) => setFeedback(e.target.value)} />
          <div className="row">
            <button className="primary" onClick={() => review('approve')}>Looks good, build it</button>
            <button disabled={!feedback.trim()} onClick={() => review('revise')}>Ask for changes</button>
          </div>
        </div>
      )}

      {asking && (
        <div className="job-needs plain">
          <div className="jn-head">✋ Needs you</div>
          {talk}
        </div>
      )}

      {mission.line && (
        <div className={`job-line ${mission.line.ready ? 'ready' : ''}`}>
          <div className="jl-track">
            {mission.line.stations.map((s) => <span key={s.id} className={`lm-dot ${s.status}`} title={`${s.label}: ${s.status}`} />)}
          </div>
          <div className="jl-words">
            <b>{lineName(mission.line.name)} {!mission.line.ready ? 'is being made' : mission.line.media?.length ? 'is ready' : 'needs a picture'}</b>
            <span>{!mission.line.ready ? 'Watch each step happen, and change anything along the way.' : mission.line.media?.length ? 'See it on a phone preview, edit any part, then copy it.' : 'Upload your own photos, or generate one with AI.'}</span>
          </div>
          {onOpenLine && <button className="primary small-btn" onClick={onOpenLine}>{!mission.line.ready ? 'Watch it' : mission.line.media?.length ? 'See the post' : '📷 Add a picture'}</button>}
        </div>
      )}

      {hasResult && (
        <div className="job-section">
          <div className="js-title">{mission.status === 'done' ? 'Your result' : 'Finished so far'}</div>
          {files.length > 0 && (
            <div className="file-cards">
              {files.map((f, i) => {
                const ext = f.split('.').pop()?.toLowerCase() ?? '';
                const kind = FILE_KIND[ext];
                return (
                  <div key={f} className={`file-card ${ext}`}>
                    <span className="fc-icon">{kind?.icon ?? '📄'}</span>
                    <span className="fc-words"><span className="fc-name">{f}</span><span className="fc-kind">{kind?.label ?? 'File'}{isMac ? '' : ' · saved on the Mac'}</span></span>
                    {isMac && <button className={`small-btn ${i === 0 ? 'primary' : ''}`} onClick={() => api.post(`/api/missions/${mission.id}/open-file`, { name: f }).catch((e) => setError((e as Error).message))}>{/^html?$/.test(ext) ? 'Open in browser' : 'Open'}</button>}
                  </div>
                );
              })}
            </div>
          )}
          {mission.status === 'done' && <ResultCardView mission={mission} agents={agents} onOpenBriefing={onOpenBriefing} onOpenLine={onOpenLine} />}
          {['done', 'failed', 'cancelled'].includes(mission.status) && !mission.scratch && <ReplayBar mission={mission} />}
          {mission.status === 'done' && <GoLive mission={mission} hosts={deployHosts} isMac={isMac} />}
          {mission.blueprint && mission.status !== 'awaiting_approval' && (
            <button className="job-link" onClick={() => onOpenBlueprint(mission)}>🎨 See the plan the team drew (version {mission.blueprint.version})</button>
          )}
        </div>
      )}

      {!asking && mission.status !== 'awaiting_mac_approval' && (
        <div className="job-section">
          {(canControl || !!mission.ceoNotes?.length || !!mission.questions?.length) && <div className="js-title">{active ? 'Tell the team something' : 'Want something changed?'}</div>}
          {talk}
        </div>
      )}

      <details className="job-section job-steps-wrap" open={active || undefined}>
        <summary className="js-title">{active ? 'Steps' : 'How it was done'} · {doneSteps} of {steps.length}</summary>
        <ol className="job-steps">
          {steps.map((s, i) => (
            <li key={s.id} className={`job-step ${s.state}`} style={s.color ? { ['--step-color' as string]: s.color } : undefined}>
              <span className="jst-dot">{s.state === 'now' ? <span className="spinner" /> : s.state === 'done' ? '✓' : s.state === 'stuck' ? '!' : s.state === 'skipped' ? '–' : i + 1}</span>
              <div className="jst-main">
                <div className="jst-head">
                  <span className="jst-title" title={s.sub}>{s.title}</span>
                  <span className={`jst-state ${s.state}`}>{STEP_WORD[s.state]}</span>
                </div>
                <div className="jst-people">
                  {s.people.map((id) => {
                    const a = agentOf(id);
                    if (!a) return null;
                    return (
                      <button key={id} className="jst-person" onClick={() => onSelectAgent(id)} title={`${a.name} · ${a.role}`}>
                        <Avatar look={a.look} size={18} /> {a.name}
                      </button>
                    );
                  })}
                </div>
                {!!s.skills?.length && (
                  <div className="jst-skills" title="Skills this squad followed">
                    {s.skills.map((k) => <span key={k}>✦ {k}</span>)}
                  </div>
                )}
                {s.report && s.state === 'done' && (
                  <details className="jst-report">
                    <summary>See {s.people.length === 1 ? `${names(s.people, agents)}’s` : 'their'} work</summary>
                    <Markdown>{s.report}</Markdown>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ol>
      </details>

      <details className="job-details">
        <summary>Details</summary>
        <dl>
          <dt>Mode</dt><dd>{mission.simulation ? 'Practice run (no real AI, nothing sent anywhere)' : 'Real run'}</dd>
          {mission.fromMemory && <><dt>Answer</dt><dd>Reused from an earlier job</dd></>}
          {cfg && <><dt>Speed setting</dt><dd style={{ textTransform: 'capitalize' }}>{cfg.preset}</dd></>}
          {mission.brief && <><dt>What you meant</dt><dd>{mission.brief.understood} Style: {mission.brief.style.replace(/-/g, ' ')} · {mission.brief.sections.join(', ')}</dd></>}
          <dt>AI requests</dt><dd>{mission.calls ?? 0}{mission.costUsd ? ` · about $${mission.costUsd.toFixed(2)}` : ''}</dd>
          {(() => {
            const mine = tasks.filter((t) => t.missionId === mission.id);
            const tokens = mine.reduce((n, t) => n + (t.tokens ? t.tokens.input + t.tokens.output + t.tokens.cacheRead + t.tokens.cacheWrite : 0), 0);
            const peak = mine.reduce((m, t) => Math.max(m, t.peakContext ?? 0), 0);
            const win = mine.find((t) => t.contextWindow)?.contextWindow ?? null;
            if (!tokens) return null;
            const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
            return <><dt>Tokens</dt><dd>{k(tokens)} in total{peak ? ` · fullest memory ${k(peak)}${win ? ` of ${k(win)} (${Math.max(1, Math.round((peak / win) * 100))}%)` : ''}` : ''}</dd></>;
          })()}
          {models.length > 0 && <><dt>Models</dt><dd>{models.join(', ')}</dd></>}
          <dt>Started</dt><dd>{new Date(mission.createdAt).toLocaleString()}</dd>
          {mission.scratch ? (
            <><dt>Saved</dt><dd>Nothing on your Mac. The result lives here in the app.</dd></>
          ) : mission.workspace && (
            <><dt>Saved in</dt><dd><FolderPath mission={mission} isMac={isMac} message={folderMsg} onOpen={async (which) => {
              setFolderMsg(null);
              try {
                await api.post(`/api/missions/${mission.id}/open-folder`, { which });
                setFolderMsg(which === 'parent' ? 'Opened in Finder' : 'Opened this job’s folder in Finder');
              } catch (e) {
                setFolderMsg((e as Error).message);
              }
            }} /></dd></>
          )}
        </dl>
      </details>
    </div>
  );
}

/** Questions from the team, your answers, and a reply box that talks to the job in either direction. */
function MissionTalk({ mission, agents, canControl, onFollowUp }: { mission: Mission; agents: Agent[]; canControl: boolean; onFollowUp: (id: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const questions = mission.questions ?? [];
  const open = questions.find((q) => !q.answer);
  const finished = ['done', 'failed', 'cancelled'].includes(mission.status);
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const look = (id: string) => agents.find((a) => a.id === id)?.look;
  if (mission.status === 'awaiting_mac_approval') return null;

  const send = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const res = await api.post<{ mission?: { id: string }; noted?: boolean; answered?: string }>(`/api/missions/${mission.id}/reply`, { text: said });
      setText('');
      if (res.mission) onFollowUp(res.mission.id);
      else setSent(res.noted ? 'Sent to Maya. Everyone still working on this job will see it.' : 'Answer sent. They are carrying on.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const placeholder = open
    ? `Answer ${name(open.from)}…`
    : finished
      ? 'Ask a follow-up…'
      : 'Add a note for the team…';

  return (
    <div className={`talk ${open ? 'asking' : ''} ${!questions.length && !mission.ceoNotes?.length ? 'bare' : ''}`}>
      {questions.map((q) => {
        const lk = look(q.from);
        return (
          <div key={q.id} className="talk-pair">
            <div className="talk-q">
              {lk && <Avatar look={lk} size={26} />}
              <div><b>{name(q.from)} asks</b><span>{q.question}</span></div>
            </div>
            {q.answer ? <div className="talk-a"><b>You</b><span>{q.answer}</span></div> : <div className="talk-wait">⏸ The job is paused until you answer.</div>}
          </div>
        );
      })}
      {(mission.ceoNotes ?? []).map((n) => <div key={n.t} className="talk-a note"><b>You added</b><span>{n.text}</span></div>)}
      {canControl && (
        <div className="talk-input">
          <span className="talk-ic" aria-hidden="true">{open ? '↩' : finished ? '✦' : '✎'}</span>
          <textarea
            rows={1}
            value={text}
            placeholder={placeholder}
            autoFocus={Boolean(open)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            maxLength={2000}
          />
          <button className="primary talk-send" disabled={!text.trim() || busy} onClick={send} title="Enter to send · Shift+Enter for a new line">{busy ? '…' : open ? 'Answer' : finished ? 'Follow up' : 'Send'}</button>
        </div>
      )}
      {sent && <div className="hint">{sent}</div>}
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

function FolderPath({ mission, isMac, message, onOpen }: {
  mission: Mission; isMac: boolean; message: string | null; onOpen: (which: 'parent' | 'job') => void;
}) {
  if (!mission.workspace) return null;
  const bits = mission.workspace.split('/').filter(Boolean);
  const job = bits.at(-1) ?? 'folder';
  const parent = bits.at(-2);
  return (
    <div className="folder-path muted small mono">
      <span>📁</span>
      {isMac && parent ? (
        <button type="button" title="Open the Mirage Labs folder in Finder" onClick={() => onOpen('parent')}>{parent}</button>
      ) : (
        <span>{parent}</span>
      )}
      {parent && <span>/</span>}
      {isMac ? (
        <button type="button" title="Open this job’s folder in Finder" onClick={() => onOpen('job')}>{job}</button>
      ) : (
        <span title="Open this folder on the Mac running the office">{job}</span>
      )}
      {message && <span className="folder-msg">{message}</span>}
    </div>
  );
}

/** Quoted, spent so far and the cap, as one line under the request. */
function PriceLine({ mission }: { mission: Mission }) {
  const q = mission.quote!;
  const spent = mission.costUsd || 0;
  const pct = Math.min(100, Math.round((spent / (mission.capUsd || q.capUsd)) * 100));
  return (
    <details className="jh-price">
      <summary>
        <span>💲 Quoted <b>${q.estimateUsd.toFixed(2)}</b></span>
        <span className="jp-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
        <span className="muted">spent ${spent.toFixed(2)} · cap ${(mission.capUsd ?? q.capUsd).toFixed(2)}</span>
      </summary>
      <QuoteTable quote={q} />
    </details>
  );
}

function QuoteTable({ quote }: { quote: NonNullable<Mission['quote']> }) {
  return (
    <div className="quote-table">
      {quote.spentAtQuoteUsd > 0 && <div><span>Planning (already done)</span><span>${quote.spentAtQuoteUsd.toFixed(2)}</span></div>}
      {quote.lines.map((l, i) => <div key={i}><span>{l.label}</span><span>${l.usd.toFixed(2)}</span></div>)}
      <div className="qt-total"><span>Most likely</span><span>${quote.lowUsd.toFixed(2)}–${quote.highUsd.toFixed(2)}</span></div>
      <div className="qt-total"><span>Never more than, without asking you</span><span>${quote.capUsd.toFixed(2)}</span></div>
      <p className="muted small">{quote.basis === 'history' ? 'Priced from what similar steps cost in your past jobs.' : quote.basis === 'mixed' ? 'Priced from your past jobs where there are enough, typical costs otherwise.' : 'Priced from typical costs. It gets more accurate as you run more jobs.'}</p>
    </div>
  );
}

/** Office Replay: watch the job played back in a minute, or download it as one page to share anywhere. */
function ReplayBar({ mission }: { mission: Mission }) {
  return (
    <div className="replay-bar">
      <span className="rb-icon" aria-hidden="true">▶</span>
      <div className="rb-words">
        <b>Office Replay</b>
        <span>Watch how the team planned, built and checked this, in about a minute. Nothing is shown from your files.</span>
      </div>
      <a className="small-btn primary" href={`/replay/${mission.id}`} target="_blank" rel="noreferrer">Watch</a>
      <a className="small-btn" href={`/replay/${mission.id}?download=1`}>Download</a>
    </div>
  );
}
