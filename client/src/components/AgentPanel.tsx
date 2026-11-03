import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Agent, Conversation, LogEntry, Message, Task, Team, TeamId } from '../types';
import { prettyModel, toolIcon } from '../layout';
import { Avatar } from './Character';
import { AskAgent } from './AskAgent';

interface Props {
  agents: Agent[];
  teams: Record<TeamId, Team>;
  tasks: Task[];
  messages: Message[];
  logs: Record<string, LogEntry[]>;
  conversations: Record<string, Conversation[]>;
  canAsk: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCollapse?: () => void;
}

export const STATUS_LABEL: Record<Agent['status'], string> = { idle: 'Free', queued: 'Waiting', thinking: 'Planning', working: 'Working' };

export const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const fmtDur = (ms: number) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`);

export function Markdown({ children }: { children: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export const ASK_SUGGESTIONS: Record<string, string[]> = {
  dev: ['How much have we saved?', 'What was saved most recently?'],
  elena: ['How is the company doing today?', 'Did the latest request finish?'],
  arjun: ['What did we build recently, in plain words?'],
  victor: ['How much have we used today?'],
  maya: ['What happened with the last thing I asked?', 'Is it finished, and what should I do next?'],
  nora: ['What can the personal assistant team do?', 'Do I have anything waiting on my approval?'],
  leo: ['Summarize my unread email', 'Search my inbox for Amazon'],
  ava: ['How does shopping approval work?', 'What is left on today\'s spending cap?'],
};

export function AgentPanel({ agents, teams, tasks, messages, logs, conversations, canAsk, selectedId, onSelect, onCollapse }: Props) {
  const agent = agents.find((a) => a.id === selectedId);
  if (!agent) return <Directory agents={agents} teams={teams} onSelect={onSelect} onCollapse={onCollapse} />;
  if (agent.id === 'samira') {
    return <ReceptionDesk agent={agent} team={teams[agent.team]} agents={agents} onBack={() => onSelect(null)} onSelect={onSelect} />;
  }
  return (
    <AgentDetail
      key={agent.id}
      agent={agent}
      team={teams[agent.team]}
      tasks={tasks}
      messages={messages}
      log={logs[agent.id] ?? []}
      conversation={conversations[agent.id] ?? []}
      canAsk={canAsk}
      agents={agents}
      onBack={() => onSelect(null)}
      onSelect={onSelect}
    />
  );
}

function ReceptionDesk({ agent, team, agents, onBack, onSelect }: {
  agent: Agent; team: Team; agents: Agent[]; onBack: () => void; onSelect: (id: string) => void;
}) {
  const people = agents.filter((a) => a.id !== agent.id);
  return (
    <div className="panel-body scroll detail">
      <button className="link back" onClick={onBack}>← Back</button>
      <div className="agent-head">
        <Avatar look={agent.look} size={52} />
        <div>
          <div className="agent-name">{agent.name}</div>
          <div className="muted small">{agent.role} · <span style={{ color: team?.color }}>{team?.name ?? 'Lobby'}</span></div>
        </div>
      </div>
      <div className="now-card">
        <div className="now-activity">Welcome to Mirage Labs.</div>
        <div className="now-task">Who would you like to speak with? I’ll connect you.</div>
      </div>
      <div className="section">
        <div className="section-title">Connect with</div>
        <div className="reception-list">
          {people.map((p) => (
            <button key={p.id} className="dir-row" onClick={() => onSelect(p.id)} title={`Talk to ${p.name}`}>
              <Avatar look={p.look} size={28} />
              <div className="dir-info">
                <div className="dir-name">{p.name}</div>
                <div className="muted small">{p.role}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Directory({ agents, teams, onSelect, onCollapse }: { agents: Agent[]; teams: Record<TeamId, Team>; onSelect: (id: string) => void; onCollapse?: () => void }) {
  const busy = agents.filter((a) => a.status !== 'idle').length;
  return (
    <div className="panel-body scroll">
      <div className="panel-head">
        <span className="panel-title">Team</span>
        <span className="muted small">{busy ? `${busy} busy` : 'all free'}</span>
        {onCollapse && <button className="icon-btn ghost" onClick={onCollapse} title="Hide panel">⟨</button>}
      </div>
      {(Object.values(teams) as Team[]).map((team) => (
        <div key={team.id} className="dir-team">
          <div className="dir-team-name"><i style={{ background: team.color }} />{team.name}</div>
          {team.members.map((id) => {
            const a = agents.find((x) => x.id === id);
            if (!a) return null;
            const active = a.status !== 'idle';
            return (
              <button key={id} className={`dir-row ${a.status}`} onClick={() => onSelect(id)} title={`${a.name} · ${a.role}`}>
                <Avatar look={a.look} size={28} />
                <div className="dir-info">
                  <div className="dir-name">{a.name} <span className="dir-role">{a.role}</span></div>
                  {active && <div className="dir-activity">{a.activityTool ? `${toolIcon(a.activityTool)} ` : ''}{a.activity || STATUS_LABEL[a.status]}</div>}
                </div>
                <span className={`sdot ${a.status}`} title={STATUS_LABEL[a.status]} />
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function AgentDetail({ agent, team, tasks, messages, log, conversation, canAsk, agents, onBack, onSelect }: {
  agent: Agent; team: Team; tasks: Task[]; messages: Message[]; log: LogEntry[]; conversation: Conversation[]; canAsk: boolean; agents: Agent[]; onBack: () => void; onSelect: (id: string) => void;
}) {
  const mine = useMemo(() => tasks.filter((t) => t.agentId === agent.id).sort((a, b) => b.createdAt - a.createdAt), [tasks, agent.id]);
  const current = mine.find((t) => t.id === agent.currentTaskId) ?? null;
  const focus = current ?? mine[0] ?? null;
  const done = mine.filter((t) => t.status === 'done');
  const latest = done.find((t) => t.kind !== 'chat');
  const now = useNow(Boolean(current));
  const talk = messages.filter((m) => m.from === agent.id || m.to === agent.id).slice(-6).reverse();
  const nameOf = (id: string) => (id === 'ceo' ? 'You' : agents.find((a) => a.id === id)?.name ?? id);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const steps = focus?.toolCalls ?? [];
  const visibleSteps = showAllSteps ? steps : steps.slice(-6);

  return (
    <div className="panel-body scroll detail">
      <button className="link back" onClick={onBack}>← Team</button>
      <div className="agent-head">
        <Avatar look={agent.look} size={52} />
        <div>
          <div className="agent-name">{agent.name}</div>
          <div className="muted small">{agent.role} · <span style={{ color: team.color }}>{team.name}</span></div>
        </div>
        <span className={`status-pill ${agent.status}`}>{STATUS_LABEL[agent.status]}</span>
      </div>

      <div className={`now-card ${agent.status}`}>
        {current ? (
          <>
            <div className="now-label">Now · {fmtDur(now - (current.startedAt ?? current.createdAt))}</div>
            <div className="now-activity">
              <span className="now-icon">{agent.activityTool ? toolIcon(agent.activityTool) : agent.status === 'thinking' ? '💭' : '⚙️'}</span>
              <span>{agent.activity || 'Working…'}</span>
            </div>
            <div className="now-task">{current.title}</div>
          </>
        ) : (
          <>
            <div className="now-activity"><span>{agent.status === 'queued' ? 'Waiting for a free slot' : 'Free for work'}</span></div>
            <div className="now-task muted">{done.length} tasks done · {agent.toolCallCount} actions</div>
          </>
        )}
        {(focus?.model || agent.model) && <div className="model-tag" title="Model used">{prettyModel(focus?.model ?? agent.model)}</div>}
      </div>
      {agent.lastError && agent.status === 'idle' && <div className="error-box">Last task failed: {agent.lastError}</div>}

      <div className="section">
        <div className="section-title">Ask {agent.name}</div>
        <AskAgent agent={agent} conversation={conversation} canAsk={canAsk} suggestions={ASK_SUGGESTIONS[agent.id] ?? []} />
      </div>

      {focus && steps.length > 0 && (
        <details className="section fold" open={Boolean(current)}>
          <summary className="section-title">{current ? 'Steps so far' : 'Steps in last task'} · {steps.length}</summary>
          {steps.length > 6 && !showAllSteps && (
            <button className="link small" onClick={() => setShowAllSteps(true)}>Show all {steps.length} steps</button>
          )}
          <div className="steps">
            {visibleSteps.map((c) => (
              <details key={c.id} className={`step ${c.status}`}>
                <summary>
                  <span className="step-icon">{toolIcon(c.name)}</span>
                  <span className="step-text">{c.summary}</span>
                  <span className="step-state">{c.status === 'running' ? <span className="spinner" /> : c.status === 'error' ? '✗' : '✓'}</span>
                </summary>
                <div className="label">Input</div>
                <pre>{c.input}</pre>
                {c.result != null && (<><div className="label">Result</div><pre>{c.result}</pre></>)}
              </details>
            ))}
          </div>
        </details>
      )}

      {latest?.output && (
        <details className="section fold">
          <summary className="section-title">Latest result · {latest.title}</summary>
          <Markdown>{latest.output}</Markdown>
        </details>
      )}

      {talk.length > 0 && (
        <details className="section fold">
          <summary className="section-title">Conversations · {talk.length}</summary>
          {talk.map((m) => {
            const out = m.from === agent.id;
            const peer = out ? m.to : m.from;
            return (
              <button key={m.id} className={`talk ${out ? 'out' : 'in'}`} onClick={() => peer !== 'ceo' && onSelect(peer)}>
                <span className="talk-who">{out ? `To ${nameOf(peer)}` : `From ${nameOf(peer)}`}</span>
                <span>{m.summary}</span>
              </button>
            );
          })}
        </details>
      )}

      {mine.length > 0 && (
        <details className="section fold">
          <summary className="section-title">History · {mine.length}</summary>
          {mine.slice(0, 12).map((t) => (
            <details key={t.id} className="history-task">
              <summary>
                <span className={`dot ${t.status}`} />
                <span className="task-title">{t.title}</span>
                <span className="muted small">{t.startedAt && t.finishedAt ? fmtDur(t.finishedAt - t.startedAt) : t.status}</span>
              </summary>
              <div className="small muted">
                {fmtTime(t.createdAt)} · {t.toolCalls.length} actions{t.model ? ` · ${prettyModel(t.model)}` : ''}
              </div>
              {t.error && <div className="error-box">{t.error}</div>}
              {t.output && <Markdown>{t.output}</Markdown>}
            </details>
          ))}
        </details>
      )}

      <details className="section fold">
        <summary className="section-title">Raw activity log</summary>
        <RawLog log={log} agents={agents} />
      </details>
    </div>
  );
}

function RawLog({ log, agents }: { log: LogEntry[]; agents: Agent[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log.length]);
  const name = (id?: string) => (id === 'ceo' ? 'CEO' : agents.find((a) => a.id === id)?.name ?? id);
  return (
    <div className="rawlog" ref={ref}>
      {!log.length && <div className="empty">Nothing yet.</div>}
      {log.slice(-150).map((e) => (
        <div key={e.id} className={`raw-line ${e.kind}`}>
          <span className="muted">{fmtTime(e.t)}</span>{' '}
          {e.kind === 'tool_use' ? `${toolIcon(e.name)} ${e.text}` : e.kind === 'handoff' ? `${e.direction === 'in' ? '📥' : '📤'} ${name(e.peer)}: ${e.text?.replace(/^[←→] [^:]+: /, '')}` : e.text?.slice(0, 300)}
        </div>
      ))}
    </div>
  );
}
