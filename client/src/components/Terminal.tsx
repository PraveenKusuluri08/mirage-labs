import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { Agent, Conversation, LogEntry, Task, Team } from '../types';
import { prettyModel } from '../layout';
import { Avatar } from './Character';
import { STATUS_LABEL, fmtTime } from './AgentPanel';

interface Props {
  agent: Agent;
  team?: Team;
  agents: Agent[];
  log: LogEntry[];
  task: Task | null;
  conversation: Conversation[];
  canAsk: boolean;
  onClose: () => void;
}

type Line = { key: string; t: number; cls: string; prompt?: string; text: string };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const lines = (s: string, n: number) => {
  const all = s.split('\n');
  return all.length > n ? `${all.slice(0, n).join('\n')}\n… (${all.length - n} more lines)` : s;
};

/** Turns a tool call into the shell command it most resembles. */
export function toCommand(name = '', input = '', summary = '') {
  let o: Record<string, unknown> = {};
  try {
    o = JSON.parse(input) ?? {};
  } catch {}
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  const short = name.includes('__') ? name.split('__').pop() ?? name : name;
  switch (short) {
    case 'Bash': return str('command') || summary;
    case 'Read': return `cat ${str('file_path')}`;
    case 'Write': return `write ${str('file_path')}  # ${str('content').length} chars`;
    case 'Edit': return `edit ${str('file_path')}`;
    case 'Grep': return `grep -rn "${str('pattern')}" ${str('path') || '.'}`;
    case 'Glob': return `ls ${str('pattern')}`;
    case 'WebSearch': return `search "${str('query')}"`;
    case 'WebFetch': return `curl ${str('url')}`;
    case 'StructuredOutput': return 'submit --report';
    default: return `${short.toLowerCase()} ${summary}`.trim();
  }
}

export function Terminal({ agent, team, agents, log, task, conversation, canAsk, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = `${agent.id}@mirage`;
  const cwd = `~/${team?.id ?? agent.team}`;
  const name = (id?: string) => (id === 'ceo' ? 'you' : agents.find((a) => a.id === id)?.name ?? id ?? '?');

  const out = useMemo(() => {
    const L: Line[] = [];
    const source: LogEntry[] = log.length ? log.slice(-160) : (task?.toolCalls ?? []).flatMap((c) => [
      { id: `${c.id}-u`, t: c.t, kind: 'tool_use' as const, name: c.name, text: c.summary, input: c.input },
      ...(c.result ? [{ id: `${c.id}-r`, t: c.t, kind: 'tool_result' as const, text: c.result, isError: c.status === 'error' }] : []),
    ]);
    for (const e of source) {
      const text = e.text ?? '';
      switch (e.kind) {
        case 'task_start': L.push({ key: e.id, t: e.t, cls: 'sys', text: `▶ job started — ${text}` }); break;
        case 'task_done': L.push({ key: e.id, t: e.t, cls: 'ok', text: `✔ ${text}` }); break;
        case 'tool_use': L.push({ key: e.id, t: e.t, cls: 'cmd', prompt: `${host}:${cwd}$`, text: clip(toCommand(e.name, e.input, text), 400) }); break;
        case 'tool_result': L.push({ key: e.id, t: e.t, cls: e.isError ? 'err' : 'res', text: lines(clip(text, 900), 8) }); break;
        case 'thinking': L.push({ key: e.id, t: e.t, cls: 'think', text: `# ${lines(clip(text, 500), 4)}` }); break;
        case 'handoff': L.push({ key: e.id, t: e.t, cls: 'hand', text: `${e.direction === 'in' ? '⇠ from' : '⇢ to'} ${name(e.peer)}: ${clip(text.replace(/^[←→] [^:]+: /, ''), 300)}` }); break;
        case 'error': L.push({ key: e.id, t: e.t, cls: 'err', text: `✖ ${text}` }); break;
        case 'system': L.push({ key: e.id, t: e.t, cls: 'sys', text }); break;
        default: L.push({ key: e.id, t: e.t, cls: 'txt', text: lines(clip(text, 1400), 14) });
      }
    }
    for (const c of conversation.slice(-12)) {
      L.push({ key: `${c.id}-q`, t: c.t, cls: 'cmd you', prompt: `you@ceo:~$`, text: `ask ${agent.id} "${clip(c.question, 300)}"` });
      if (c.status === 'pending') L.push({ key: `${c.id}-p`, t: c.t + 1, cls: 'sys', text: `… ${agent.name} is thinking` });
      else if (c.status === 'failed') L.push({ key: `${c.id}-a`, t: c.answeredAt ?? c.t + 1, cls: 'err', text: `✖ ${c.error}` });
      else L.push({ key: `${c.id}-a`, t: c.answeredAt ?? c.t + 1, cls: 'txt', text: c.answer ?? '' });
    }
    return L.sort((a, b) => a.t - b.t);
  }, [log, task, conversation, agent.id, agent.name, host, cwd]);

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [out.length, agent.activity]);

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

  const live = agent.status !== 'idle';

  return (
    <div className="term-backdrop" onClick={onClose}>
      <div className="term" style={{ ['--team' as string]: team?.color ?? '#22c55e' }} onClick={(e) => e.stopPropagation()}>
        <div className="term-bezel">
          <div className="term-head">
            <Avatar look={agent.look} size={44} />
            <div className="term-who">
              <b>{agent.name}</b>
              <span>{agent.role} · {team?.name}</span>
            </div>
            <span className={`term-status ${agent.status}`}>{STATUS_LABEL[agent.status]}</span>
            <button className="term-x" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <div className="term-glass">
            <div className="term-bar">
              <i className="d r" /><i className="d y" /><i className="d g" />
              <span>{host}: {cwd} — zsh</span>
              <span className="term-stats">{agent.model ? prettyModel(agent.model) : 'no model yet'} · {agent.toolCallCount} cmds · ${agent.costUsd.toFixed(3)}</span>
            </div>
            <div className="term-screen" ref={ref}>
              <div className="t-line sys">Last login {fmtTime(Date.now())} on ttys00{agent.id.length % 9} — {agent.bio}</div>
              {task && <div className="t-line sys">current job: {task.title} [{task.status}]</div>}
              {!out.length && <div className="t-line sys">No commands yet. Give {agent.name} a job, or ask something below.</div>}
              {out.map((l) => (
                <div key={l.key} className={`t-line ${l.cls}`}>
                  {l.prompt && <span className="t-prompt">{l.prompt} </span>}
                  {l.text}
                </div>
              ))}
              <div className="t-line cmd live">
                <span className="t-prompt">{host}:{cwd}$ </span>
                {live ? clip(agent.activity || 'working…', 200) : ''}
                <span className="t-cursor" />
              </div>
            </div>
            {canAsk && (
              <form className="term-input" onSubmit={(e) => { e.preventDefault(); ask(); }}>
                <span className="t-prompt">you@ceo:~$ ask {agent.id}</span>
                <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={`type a question for ${agent.name} and press Enter`} maxLength={2000} />
                {busy && <span className="spinner" />}
              </form>
            )}
            {error && <div className="term-err">{error}</div>}
          </div>
        </div>
        <div className="term-neck" />
        <div className="term-foot" />
      </div>
    </div>
  );
}
