import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { Agent, Conversation, LogEntry, Mission, Task, Team } from '../types';
import { prettyModel, toolIcon } from '../layout';
import { Avatar } from './Character';
import { Markdown, STATUS_LABEL, fmtDur, fmtTime } from './AgentPanel';
import { toCommand } from './Terminal';

interface Props {
  agent: Agent;
  team?: Team;
  agents: Agent[];
  log: LogEntry[];
  tasks: Task[];
  missions: Mission[];
  conversation: Conversation[];
  canAsk: boolean;
  onClose: () => void;
}

type Tab = 'activity' | 'terminal' | 'chat';

/** One readable row of what someone did. Repeats in a row collapse into one row with a count. */
interface Item {
  key: string;
  t: number;
  kind: 'start' | 'tool' | 'said' | 'thought' | 'msg-out' | 'msg-in' | 'done' | 'error' | 'note';
  icon: string;
  text: string;
  detail?: string;
  failed?: boolean;
  peer?: string;
  count: number;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function toolLabel(name = '', text = '') {
  if (name.startsWith('mcp__')) {
    const [, server, tool] = name.split('__');
    return `${server}: ${(tool ?? '').replace(/_/g, ' ')}${text ? ` — ${text}` : ''}`;
  }
  return text || name;
}

function buildItems(log: LogEntry[]): Item[] {
  const out: Item[] = [];
  const push = (it: Omit<Item, 'count'>) => {
    const last = out[out.length - 1];
    if (last && last.kind === it.kind && last.text === it.text && last.peer === it.peer) {
      last.count += 1;
      last.t = it.t;
      return;
    }
    out.push({ ...it, count: 1 });
  };
  for (const e of log.slice(-300)) {
    const text = (e.text ?? '').trim();
    switch (e.kind) {
      case 'task_start': push({ key: e.id, t: e.t, kind: 'start', icon: '▶', text }); break;
      case 'task_done': push({ key: e.id, t: e.t, kind: 'done', icon: '✓', text: text.replace(/^Finished:\s*/, '') }); break;
      case 'tool_use': push({ key: e.id, t: e.t, kind: 'tool', icon: toolIcon(e.name), text: toolLabel(e.name, text) }); break;
      case 'tool_result': {
        const last = out[out.length - 1];
        if (last?.kind === 'tool' && !last.detail) {
          last.detail = text;
          last.failed = e.isError;
        }
        break;
      }
      case 'text': push({ key: e.id, t: e.t, kind: 'said', icon: '💬', text }); break;
      case 'thinking': push({ key: e.id, t: e.t, kind: 'thought', icon: '💭', text: clip(text, 400) }); break;
      case 'handoff':
        push({ key: e.id, t: e.t, kind: e.direction === 'in' ? 'msg-in' : 'msg-out', icon: e.direction === 'in' ? '←' : '→', text: text.replace(/^[←→] [^:]+: /, ''), peer: e.peer });
        break;
      case 'error': push({ key: e.id, t: e.t, kind: 'error', icon: '!', text }); break;
      default: if (text) push({ key: e.id, t: e.t, kind: 'note', icon: '·', text });
    }
  }
  return out;
}

/** The person's sheet: what they are doing now, a readable timeline, their raw screen, and a chat. */
export function AgentSheet({ agent, team, agents, log, tasks, missions, conversation, canAsk, onClose }: Props) {
  const [tab, setTab] = useState<Tab>('activity');
  const [, tick] = useState(0);
  useEffect(() => {
    if (agent.status === 'idle') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [agent.status]);

  const current = tasks.find((t) => t.id === agent.currentTaskId) ?? null;
  const mine = tasks.filter((t) => t.agentId === agent.id && !t.quiet);
  const last = [...mine].reverse().find((t) => t.status === 'done') ?? null;
  const mission = current?.missionId ? missions.find((m) => m.id === current.missionId) : null;
  const squad = mission?.plan?.assignments.find((a) => a.members?.some((m) => m.assignee === agent.id));
  const items = useMemo(() => buildItems(log), [log]);
  const name = (id?: string) => (id === 'ceo' ? 'You' : agents.find((a) => a.id === id)?.name ?? id ?? '');
  const look = (id?: string) => agents.find((a) => a.id === id)?.look;
  const busy = agent.status === 'working' || agent.status === 'thinking';

  // Close with a short slide-out instead of vanishing.
  const [leaving, setLeaving] = useState(false);
  const close = () => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(onClose, 180);
  };

  return (
    <div className={`drawer-scrim ${leaving ? 'out' : ''}`} onClick={close}>
      <aside className={`drawer ${leaving ? 'out' : ''}`} style={{ ['--team' as string]: team?.color ?? '#0a84ff' }} onClick={(e) => e.stopPropagation()} aria-label={`${agent.name}'s details`}>
        <div className="dr-head">
          <div className="dr-avatar"><Avatar look={agent.look} size={46} /></div>
          <div className="dr-who">
            <h2>{agent.name}</h2>
            <span>{agent.role} · {team?.name}</span>
          </div>
          <span className={`sheet-status ${agent.status}`}><i />{STATUS_LABEL[agent.status]}</span>
          <button className="dr-x" onClick={close} aria-label="Close">✕</button>
        </div>

        <div className={`dr-now ${busy ? 'busy' : ''}`}>
          <span className="dr-now-icon">{busy ? (agent.activityTool ? toolIcon(agent.activityTool) : agent.status === 'thinking' ? '💭' : '⏳') : agent.status === 'queued' ? '⏳' : '☕'}</span>
          <div className="dr-now-text">
            <b>{busy ? agent.activity || 'Getting started…' : agent.status === 'queued' ? 'Waiting for a turn' : last ? `Last: ${last.title}` : 'Free for work'}</b>
            <span>
              {current
                ? `${current.title}${squad?.squad ? ` · ${squad.squad}` : ''} · ${fmtDur(Date.now() - (current.startedAt ?? current.createdAt))} · ${current.toolCalls.length} steps`
                : last?.finishedAt ? `Finished ${fmtTime(last.finishedAt)}` : agent.bio}
            </span>
            {mission && <span className="dr-job" title={mission.prompt}>Job: {clip(mission.prompt, 90)}</span>}
          </div>
          {busy && <div className="now-bar"><i /></div>}
        </div>

        <div className="dr-chips">
          <span><b>{agent.tasksDone.length}</b> jobs</span>
          <span><b>{agent.toolCallCount}</b> steps</span>
          <span><b>${agent.costUsd.toFixed(2)}</b> spent</span>
          {agent.model && <span>{prettyModel(agent.model)}</span>}
        </div>

        <nav className="sheet-tabs dr-tabs">
          {([['activity', 'Activity'], ['terminal', 'Screen'], ['chat', `Chat${conversation.length ? ` · ${conversation.length}` : ''}`]] as [Tab, string][]).map(([id, label]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>

        <div className="dr-body">
          {tab === 'activity' && <Timeline items={items} name={name} look={look} />}
          {tab === 'terminal' && <Screen agent={agent} team={team} log={log} />}
          {tab === 'chat' && <Chat agent={agent} conversation={conversation} canAsk={canAsk} />}
        </div>
      </aside>
    </div>
  );
}

function Timeline({ items, name, look }: { items: Item[]; name: (id?: string) => string; look: (id?: string) => Agent['look'] | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [items.length]);
  if (!items.length) return <div className="sheet-empty">Nothing yet. When they work, every step shows up here in plain words.</div>;
  const groups: { head: Item | null; rows: Item[] }[] = [];
  for (const it of items) {
    if (it.kind === 'start' || !groups.length) groups.push({ head: it.kind === 'start' ? it : null, rows: [] });
    if (it.kind !== 'start') groups[groups.length - 1].rows.push(it);
  }
  return (
    <div className="timeline" ref={ref}>
      {groups.map((g, gi) => (
        <section key={g.head?.key ?? `g${gi}`} className="tl-group">
          {g.head && <div className="tl-start"><span>{g.head.text}</span><time>{fmtTime(g.head.t)}</time></div>}
          {g.rows.map((it) => {
            const peerLook = it.peer ? look(it.peer) : undefined;
            const expandable = Boolean(it.detail) || ((it.kind === 'said' || it.kind === 'msg-in' || it.kind === 'msg-out') && it.text.length > 220);
            const isOpen = open === it.key;
            return (
              <div key={it.key} className={`tl-row ${it.kind} ${it.failed ? 'failed' : ''}`}>
                <div className="tl-dot">{peerLook ? <Avatar look={peerLook} size={22} /> : <span>{it.icon}</span>}</div>
                <div className="tl-main">
                  {(it.kind === 'msg-in' || it.kind === 'msg-out') && <div className="tl-peer">{it.kind === 'msg-out' ? `To ${name(it.peer)}` : `From ${name(it.peer)}`}</div>}
                  {it.kind === 'said' && isOpen ? <Markdown>{it.text}</Markdown> : (
                    <div className="tl-text">{isOpen || !expandable ? it.text : clip(it.text, 220)}</div>
                  )}
                  {it.detail && isOpen && <pre className="tl-detail">{clip(it.detail, 2400)}</pre>}
                  {(it.count > 1 || it.failed || expandable) && (
                    <div className="tl-meta">
                      {it.count > 1 && <span className="tl-count">×{it.count}</span>}
                      {it.failed && <span className="tl-fail">failed</span>}
                      {expandable && <button className="link small" onClick={() => setOpen(isOpen ? null : it.key)}>{isOpen ? 'Less' : it.detail ? 'Show result' : 'More'}</button>}
                    </div>
                  )}
                </div>
                <time className="tl-time">{fmtTime(it.t)}</time>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function Screen({ agent, team, log }: { agent: Agent; team?: Team; log: LogEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const host = `${agent.id}@mirage`;
  const cwd = `~/${team?.id ?? agent.team}`;
  const lines = useMemo(() => {
    const out: { key: string; cls: string; prompt?: boolean; text: string; n: number }[] = [];
    for (const e of log.slice(-200)) {
      const text = e.kind === 'tool_use' ? toCommand(e.name, e.input, e.text) : (e.text ?? '');
      const cls = e.kind === 'tool_use' ? 'cmd' : e.kind === 'tool_result' ? (e.isError ? 'err' : 'res') : e.kind === 'error' ? 'err' : e.kind === 'task_done' ? 'ok' : e.kind === 'text' ? 'txt' : 'sys';
      const body = clip(text, cls === 'res' ? 600 : 1200);
      const last = out[out.length - 1];
      if (last && last.text === body && last.cls === cls) { last.n += 1; continue; }
      out.push({ key: e.id, cls, prompt: e.kind === 'tool_use', text: body, n: 1 });
    }
    return out;
  }, [log]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lines.length]);
  return (
    <div className="screen" ref={ref}>
      <div className="screen-bar"><i /><i /><i /><span>{host}: {cwd}</span></div>
      <div className="screen-body">
        {!lines.length && <div className="s-line sys">No commands yet.</div>}
        {lines.map((l) => (
          <div key={l.key} className={`s-line ${l.cls}`}>
            {l.prompt && <span className="s-prompt">{host}:{cwd}$ </span>}
            {l.text}
            {l.n > 1 && <span className="s-count"> ×{l.n}</span>}
          </div>
        ))}
        {agent.status !== 'idle' && <div className="s-line cmd"><span className="s-prompt">{host}:{cwd}$ </span>{agent.activity}<span className="s-cursor" /></div>}
      </div>
    </div>
  );
}

function Chat({ agent, conversation, canAsk }: { agent: Agent; conversation: Conversation[]; canAsk: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const last = conversation[conversation.length - 1];
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [conversation.length, last?.status]);
  const ask = async () => {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/agents/${agent.id}/ask`, { question: q, attachments: [] });
      setText('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sheet-chat">
      <div className="chat-log" ref={ref}>
        {!conversation.length && <div className="sheet-empty">Ask {agent.name} anything — what they are doing, what they found, or to explain a result. They answer right away, even mid-job.</div>}
        {conversation.map((c) => (
          <div key={c.id} className="chat-pair">
            <div className="chat-q">{c.question}<time>{fmtTime(c.t)}</time></div>
            <div className={`chat-a ${c.status}`}>
              {c.status === 'pending' ? <span className="typing"><i /><i /><i /></span> : c.status === 'failed' ? <span className="bad">Couldn't answer: {c.error}</span> : <Markdown>{c.answer ?? ''}</Markdown>}
            </div>
          </div>
        ))}
      </div>
      {canAsk && (
        <form className="chat-input" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Message ${agent.name}`} maxLength={2000} />
          <button className="primary" disabled={!text.trim() || busy}>{busy ? '…' : 'Send'}</button>
        </form>
      )}
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
