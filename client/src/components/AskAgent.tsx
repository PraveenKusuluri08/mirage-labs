import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Agent, Conversation } from '../types';
import { Markdown, fmtTime } from './AgentPanel';
import { Avatar } from './Character';
import { AttachButton, AttachChips, useAttachments } from './Attach';

interface Props {
  agent: Agent;
  conversation: Conversation[];
  canAsk: boolean;
  suggestions?: string[];
  tall?: boolean;
}

/** Direct Q&A with one agent. Answers arrive through the live office state. */
export function AskAgent({ agent, conversation, canAsk, suggestions = [], tall }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const docs = useAttachments();
  const ref = useRef<HTMLDivElement>(null);
  const last = conversation[conversation.length - 1];

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [conversation.length, last?.status]);

  const ask = async (q = text) => {
    const question = q.trim();
    if ((!question && !docs.ids.length) || busy || docs.busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/agents/${agent.id}/ask`, { question, attachments: docs.ids });
      setText('');
      docs.clear();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`ask ${tall ? 'tall' : ''}`}>
      <div className="ask-log" ref={ref}>
        {!conversation.length && (
          <div className="ask-empty">
            <Avatar look={agent.look} size={34} />
            <span>Ask {agent.name} anything about their work{agent.id === 'dev' ? ', your stored data or mission files' : ''}.</span>
          </div>
        )}
        {conversation.map((c) => (
          <div key={c.id} className="ask-pair">
            <div className="bubble-q">
              <span>{c.question}</span>
              {!!c.attachments?.length && <span className="attach-note">{c.attachments.join(' · ')}</span>}
              <span className="ask-meta">{c.from} · {fmtTime(c.t)}</span>
            </div>
            <div className={`bubble-a ${c.status}`}>
              <Avatar look={agent.look} size={24} />
              <div className="bubble-a-body">
                {c.status === 'pending' ? (
                  <span className="muted"><span className="spinner" /> {agent.name} is {agent.status === 'queued' ? 'finishing another task first' : 'looking into it'}…</span>
                ) : c.status === 'failed' ? (
                  <span className="bad">Couldn't answer: {c.error}</span>
                ) : (
                  <>
                    {c.source === 'memory' && <div className="tag ok">From memory · no model call</div>}
                    <Markdown>{c.answer ?? ''}</Markdown>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      {canAsk ? (
        <>
          {suggestions.length > 0 && !conversation.length && (
            <div className="ask-suggest">
              {suggestions.map((s) => <button key={s} className="ghost-chip" onClick={() => ask(s)}>{s}</button>)}
            </div>
          )}
          <div className="ask-input">
            <AttachButton input={docs.input} busy={docs.busy} count={docs.items.length} onPick={docs.add} />
            <input
              value={text}
              placeholder={`Ask ${agent.name}…`}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && ask()}
              maxLength={2000}
            />
            <button className="primary" disabled={(!text.trim() && !docs.ids.length) || busy || docs.busy} onClick={() => ask()}>Ask</button>
          </div>
          <AttachChips items={docs.items} onRemove={docs.remove} />
          {docs.error && <div className="error-box">{docs.error}</div>}
        </>
      ) : (
        <div className="hint">This device isn't allowed to message agents.</div>
      )}
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
