import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Agent, UsageLimits, UsageSummary, UsageTokens, UsageWindow } from '../types';

/** $0.004 for tiny amounts, $12.34 for normal ones. */
export const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
const sum = (t: UsageTokens) => t.input + t.output + t.cacheRead + t.cacheWrite;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const level = (v: number | null) => (v == null ? '' : v >= 0.9 ? 'bad' : v >= 0.7 ? 'warn' : 'ok');

function resetsIn(at: number | null, now: number) {
  if (!at) return '';
  const mins = Math.max(0, Math.round((at - now) / 60000));
  const rel = mins < 60 ? `${mins} min` : mins < 2880 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${Math.round(mins / 1440)} days`;
  const d = new Date(at);
  const when = mins < 1440 ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `resets ${when} · in ${rel}`;
}

function Bar({ value, label, sub, tone }: { value: number | null; label: string; sub?: string; tone?: string }) {
  return (
    <div className="us-bar">
      <div className="us-bar-top"><b>{label}</b><span className={`us-pct ${tone ?? level(value)}`}>{value == null ? '–' : pct(value)}</span></div>
      <div className="us-track" role="progressbar" aria-valuenow={value == null ? undefined : Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <i className={tone ?? level(value)} style={{ width: `${Math.max(value == null ? 0 : 2, Math.min(100, (value ?? 0) * 100))}%` }} />
      </div>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
}

function PlanWindow({ w, label, now }: { w: UsageWindow | null; label: string; now: number }) {
  if (!w) return <div className="us-bar"><div className="us-bar-top"><b>{label}</b><span className="us-pct">–</span></div><span className="muted small">Not reported yet. Press Check now.</span></div>;
  return <Bar value={w.used} label={label} sub={resetsIn(w.resetsAt, now)} />;
}

/**
 * The Usage screen: what the work has cost, what's left of your Claude plan, how many tokens went through
 * and how full the model's context window got.
 */
export function UsageModal({ agents, limits, onClose }: { agents: Agent[]; limits?: UsageLimits | null; onClose: () => void }) {
  const [data, setData] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(Date.now());
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;

  const load = useCallback(() => {
    api.get<UsageSummary>('/api/usage').then((d) => { setData(d); setNow(Date.now()); }).catch((e) => setError((e as Error).message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const check = async () => {
    setError(null);
    setChecking(true);
    try {
      await api.post('/api/usage/refresh');
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const live = limits ?? data?.limits ?? null;
  const p = data?.periods;
  const maxDay = Math.max(0.01, ...(data?.days ?? []).map((d) => d.costUsd));
  const cacheShare = p && p.all.tokens.input + p.all.tokens.cacheRead + p.all.tokens.cacheWrite > 0 ? p.all.tokens.cacheRead / (p.all.tokens.input + p.all.tokens.cacheRead + p.all.tokens.cacheWrite) : null;
  const harness = data?.engine === 'harness';
  const dailyUsed = data && data.budgets.dailyUsd > 0 ? data.periods.today.costUsd / data.budgets.dailyUsd : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide usage-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Usage</h2>
            <div className="muted small">Money, your Claude plan, tokens and how full the model’s memory got. Updates while this is open.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        {error && <div className="error-box">{error}</div>}
        {!data ? <div className="muted">Loading…</div> : (
          <>
            <div className="us-hero">
              <div className="us-big"><span>Today</span><b>{money(p!.today.costUsd)}</b><em>{p!.today.tasks} AI tasks</em></div>
              <div className="us-big"><span>Last 7 days</span><b>{money(p!.week.costUsd)}</b><em>{p!.week.tasks} AI tasks</em></div>
              <div className="us-big"><span>All time</span><b>{money(p!.all.costUsd)}</b><em>{p!.all.tasks} AI tasks</em></div>
              <div className="us-big"><span>Average job</span><b>{money(data.averageJobUsd)}</b><em>{data.topJobs.length ? `${data.topJobs.length}+ jobs` : 'no jobs yet'}</em></div>
            </div>
            <p className="us-note muted small">
              {harness
                ? 'These are real charges: the Mirage harness bills your Claude API key at these prices.'
                : 'Prices are what this work would cost at Claude API rates. On a Claude plan you are not charged this per job; it is the value used, and what you would pay on an API key.'}
            </p>
            {dailyUsed != null && <Bar value={Math.min(1, dailyUsed)} label={`Today’s spending limit · ${money(p!.today.costUsd)} of ${money(data.budgets.dailyUsd)}`} sub={data.budgets.jobUsd ? `Each job is capped at ${money(data.budgets.jobUsd)}.` : undefined} />}

            <section className="us-card">
              <div className="us-card-head">
                <b>Your Claude plan</b>
                <span className="muted small">{live ? `checked ${Math.max(0, Math.round((now - live.seenAt) / 60000))} min ago` : 'not checked yet'}</span>
                <button className="small-btn push" disabled={checking} onClick={check} title="Asks Claude for the latest numbers. Costs a fraction of a cent.">{checking ? 'Checking…' : 'Check now'}</button>
              </div>
              {live ? (
                <>
                  <div className="us-bars">
                    <PlanWindow w={live.fiveHour} label="5-hour window" now={now} />
                    <PlanWindow w={live.sevenDay} label="Weekly window" now={now} />
                  </div>
                  {live.overage && (
                    <div className={`us-overage ${live.overage.inUse ? 'on' : ''}`}>
                      <b>{live.overage.inUse ? 'Extra usage is being used' : live.overage.status === 'allowed' ? 'Extra usage is available' : 'Extra usage is off'}</b>
                      <span>{live.overage.inUse
                        ? 'Your plan’s limit is full, so Claude keeps going on extra usage, which can be billed to you on top of your plan. Check Claude settings → Usage for the amount.'
                        : live.overage.status === 'allowed' ? 'If your plan’s limit fills up, Claude can continue on extra usage that may be billed.' : 'When a window fills up, work waits until it resets.'}</span>
                    </div>
                  )}
                </>
              ) : <div className="us-empty">Run a job or press Check now to read your plan’s limits.</div>}
            </section>

            <div className="us-grid">
              <section className="us-card">
                <div className="us-card-head"><b>Tokens</b><span className="muted small">pieces of text the model read and wrote</span></div>
                {p!.all.tracked === 0 ? <div className="us-empty">Token counts start with the next job. Earlier jobs only have their cost.</div> : (
                  <>
                    <table className="us-table">
                      <thead><tr><th /><th>Today</th><th>All tracked</th></tr></thead>
                      <tbody>
                        <tr><td>Sent to the model</td><td>{tok(p!.today.tokens.input + p!.today.tokens.cacheWrite)}</td><td>{tok(p!.all.tokens.input + p!.all.tokens.cacheWrite)}</td></tr>
                        <tr><td>Re-used from memory <span className="muted">(cheap)</span></td><td>{tok(p!.today.tokens.cacheRead)}</td><td>{tok(p!.all.tokens.cacheRead)}</td></tr>
                        <tr><td>Written by the model</td><td>{tok(p!.today.tokens.output)}</td><td>{tok(p!.all.tokens.output)}</td></tr>
                        <tr className="total"><td>Total</td><td>{tok(sum(p!.today.tokens))}</td><td>{tok(sum(p!.all.tokens))}</td></tr>
                      </tbody>
                    </table>
                    <span className="muted small">{cacheShare != null ? `${pct(cacheShare)} of what was sent came from memory, which keeps costs down. ` : ''}Tracked on {p!.all.tracked} of {p!.all.tasks} tasks.</span>
                  </>
                )}
              </section>

              <section className="us-card">
                <div className="us-card-head"><b>Context window</b><span className="muted small">how full the model’s working memory got</span></div>
                {!data.context.recent.length ? <div className="us-empty">Shows after the next job. At 100% a model starts forgetting the start of the conversation.</div> : (
                  <ul className="us-ctx">
                    {data.context.recent.map((r) => {
                      const v = r.window ? r.peak / r.window : null;
                      return (
                        <li key={r.id}>
                          <div className="us-ctx-top"><span className="us-ctx-title">{name(r.agentId)} · {r.title}</span><span className={`us-pct ${level(v)}`}>{v != null ? (v < 0.01 ? '<1%' : pct(v)) : tok(r.peak)}</span></div>
                          <div className="us-track"><i className={level(v)} style={{ width: `${Math.max(2, Math.min(100, (v ?? 0.02) * 100))}%` }} /></div>
                          <span className="muted small">{tok(r.peak)}{r.window ? ` of ${tok(r.window)} tokens` : ' tokens at its fullest'}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            <section className="us-card">
              <div className="us-card-head"><b>Spending, last 14 days</b></div>
              <div className="us-days" role="img" aria-label="Spending per day for the last 14 days">
                {data.days.map((d) => (
                  <div key={d.day} className="us-day" title={`${d.day}: ${money(d.costUsd)} · ${d.tasks} tasks`}>
                    <span className="us-day-amt">{d.costUsd > 0 ? money(d.costUsd).replace(/\.00$/, '') : ''}</span>
                    <i style={{ height: `${Math.max(d.costUsd > 0 ? 6 : 2, (d.costUsd / maxDay) * 100)}%` }} className={d.costUsd > 0 ? 'on' : ''} />
                    <span className="us-day-label">{new Date(`${d.day}T12:00`).toLocaleDateString([], { weekday: 'narrow' })}</span>
                  </div>
                ))}
              </div>
            </section>

            <div className="us-grid">
              <section className="us-card">
                <div className="us-card-head"><b>Biggest jobs</b></div>
                {!data.topJobs.length ? <div className="us-empty">No jobs yet.</div> : (
                  <ul className="us-list">
                    {data.topJobs.map((j) => (
                      <li key={j.id}><span className="us-list-title" title={j.title}>{j.title}</span><span className="muted small">{j.tasks} tasks{sum(j.tokens) ? ` · ${tok(sum(j.tokens))} tokens` : ''}</span><b>{money(j.costUsd)}</b></li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="us-card">
                <div className="us-card-head"><b>By model and by teammate</b></div>
                <ul className="us-list">
                  {data.models.slice(0, 5).map((m) => (
                    <li key={m.model}><span className="us-list-title">{m.model.replace(/^claude-/, '')}</span><span className="muted small">{m.tasks} tasks{m.contextWindow ? ` · ${tok(m.contextWindow)} window` : ''}</span><b>{money(m.costUsd)}</b></li>
                  ))}
                  {data.agents.slice(0, 5).map((a) => (
                    <li key={a.agentId} className="agent"><span className="us-list-title">{name(a.agentId)}</span><span className="muted small">{a.tasks} tasks</span><b>{money(a.costUsd)}</b></li>
                  ))}
                </ul>
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
