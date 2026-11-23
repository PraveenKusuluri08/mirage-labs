import { useEffect, useRef, useState } from 'react';
import { api } from '../api';

type Status = 'working' | 'waiting' | 'blocked' | 'idle';
interface Desk { id: string; cwd: string | null; project: string; title: string; status: Status; why: string | null; lastAt: number; lastText: string; branch: string | null; driving: boolean }
interface Room { cwd: string | null; name: string; desks: Desk[] }
interface SessionList { rooms: Room[]; counts: Record<Status, number> }
interface Step { t: number; who: 'you' | 'claude' | 'tool' | 'error'; text: string }
interface Feed extends Desk { steps: Step[]; runError: string | null }

const LABEL: Record<Status, string> = { working: 'Working', waiting: 'Your move', blocked: 'Blocked', idle: 'Idle' };

function ago(t: number) {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** Polls while mounted; skips a tick when the tab is hidden. */
function usePoll<T>(path: string | null, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) {
      setData(null);
      return undefined;
    }
    let live = true;
    const load = () => {
      if (document.hidden) return;
      api.get<T>(path).then((d) => { if (live) { setData(d); setError(null); } }, (e) => { if (live) setError((e as Error).message); });
    };
    load();
    const id = setInterval(load, ms);
    return () => { live = false; clearInterval(id); };
  }, [path, ms, tick]);
  return { data, error, refresh: () => setTick((n) => n + 1) };
}

/**
 * Your Claude Code sessions, the ones from terminals: each project a room, each session a desk.
 * Open one to read what it did and send it a message; that resumes the same session in its folder.
 */
export function SessionsView() {
  const list = usePoll<SessionList>('/api/sessions', 4000);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const rooms = (list.data?.rooms ?? []).map((r) => ({ ...r, desks: r.desks.filter((d) => filter === 'all' || d.status === filter) })).filter((r) => r.desks.length);
  const c = list.data?.counts;

  return (
    <div className="sessions">
      <div className="ss-main">
        <div className="ss-head">
          <div>
            <h2>Claude Code sessions</h2>
            <p className="muted small">The sessions you run in terminals, from the last 7 days. Read from this Mac only.</p>
          </div>
          {c && (
            <div className="ss-filters" role="tablist">
              {(['all', 'waiting', 'blocked', 'working', 'idle'] as const).map((k) => (
                <button key={k} role="tab" aria-selected={filter === k} className={`ss-filter ${filter === k ? 'on' : ''} ${k}`} onClick={() => setFilter(k)}>
                  {k !== 'all' && <i className={`ss-dot ${k}`} />}
                  {k === 'all' ? 'All' : LABEL[k]} <b>{k === 'all' ? c.working + c.waiting + c.blocked + c.idle : c[k]}</b>
                </button>
              ))}
            </div>
          )}
        </div>
        {list.error && <div className="error-box">{list.error}</div>}
        {list.data && rooms.length === 0 && <p className="muted">{filter === 'all' ? 'No Claude Code sessions on this Mac in the last 7 days.' : `Nothing is ${LABEL[filter as Status].toLowerCase()} right now.`}</p>}
        <div className="ss-rooms">
          {rooms.map((r) => (
            <section key={r.cwd ?? r.name} className="ss-room">
              <header><b>{r.name}</b><span className="muted small" title={r.cwd ?? ''}>{r.cwd?.replace(/^\/Users\/[^/]+/, '~')}</span></header>
              <div className="ss-desks">
                {r.desks.map((d) => (
                  <button key={d.id} className={`ss-desk ${d.status} ${openId === d.id ? 'open' : ''}`} onClick={() => setOpenId(d.id)}>
                    <span className="ss-monitor" aria-hidden="true" />
                    <span className="ss-words">
                      <b>{d.title}</b>
                      <span className="ss-meta"><i className={`ss-dot ${d.status}`} />{LABEL[d.status]} · {ago(d.lastAt)}{d.branch ? ` · ${d.branch}` : ''}</span>
                      {d.lastText && <span className="ss-last">{d.lastText}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      {openId && <SessionPanel id={openId} onClose={() => setOpenId(null)} onChanged={list.refresh} />}
    </div>
  );
}

function SessionPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const feed = usePoll<Feed>(`/api/sessions/${id}`, 2500);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const f = feed.data?.id === id ? feed.data : null;
  const count = f?.steps.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count, id]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      feed.refresh();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const send = () => text.trim() && act(async () => { await api.post(`/api/sessions/${id}/message`, { text }); setText(''); });

  return (
    <aside className="ss-panel" aria-label="Session">
      <div className="ss-panel-head">
        <div className="ss-words">
          <b>{f?.title ?? 'Loading…'}</b>
          {f && <span className="ss-meta"><i className={`ss-dot ${f.status}`} />{LABEL[f.status]}{f.driving ? ' · sent from here' : ''} · {f.project}</span>}
        </div>
        {f?.driving && <button className="small-btn" disabled={busy} onClick={() => act(() => api.post(`/api/sessions/${id}/stop`, {}))}>Stop</button>}
        <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {f?.status === 'blocked' && f.why && <div className="error-box small">{f.why}</div>}
      <div className="ss-feed">
        {f?.steps.map((s, i) => (
          <div key={i} className={`ss-step ${s.who}`}>
            {s.who === 'tool' ? <span>⚙ {s.text}</span> : s.who === 'error' ? <span>⚠ {s.text}</span> : <><b>{s.who === 'you' ? 'You' : 'Claude'}</b><p>{s.text}</p></>}
          </div>
        ))}
        {f?.driving && <div className="ss-step tool"><span className="gl-spin" aria-hidden="true" /> Working…</div>}
        <div ref={end} />
      </div>
      {(error || f?.runError) && <div className="error-box small">{error ?? f?.runError}</div>}
      <div className="ss-compose">
        <textarea
          value={text}
          rows={3}
          placeholder={f?.driving ? 'Wait for it to finish, or stop it' : 'Message this session…'}
          disabled={busy || f?.driving}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }}
        />
        <div className="ss-compose-row">
          <span className="muted small">Resumes this session in {f?.cwd?.replace(/^\/Users\/[^/]+/, '~') ?? 'its folder'}. Anything that would ask for permission is refused. Don’t send while it is open in a terminal.</span>
          <button className="primary small-btn" disabled={busy || !text.trim() || f?.driving} onClick={send}>Send ⌘↵</button>
        </div>
      </div>
    </aside>
  );
}
