import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Agent, CareerAction, CareerOverview, CareerReport, CareersState, Mission } from '../types';
import { Markdown } from './AgentPanel';
import { Avatar } from './Character';

/**
 * The Careers desk: your career-ops job search in one place. It shows what career-ops knows (jobs waiting,
 * evaluated jobs, your tracker, files it made) and runs any career-ops action as an office job.
 */
interface Props {
  careers: CareersState;
  missions: Mission[];
  agents: Agent[];
  onOpenJob: (id: string) => void;
  /** Spend across the whole office today, for the money tile. */
  spentToday?: number;
}

const STATUS_TONE: Record<string, string> = { applied: 'info', interview: 'ok', offer: 'ok', rejected: 'bad', discarded: 'dim', evaluated: 'accent', skip: 'dim' };
const tone = (status: string) => STATUS_TONE[status.toLowerCase().split(/\s/)[0]] ?? 'dim';

function scoreTone(s: number | null) {
  if (s == null) return 'dim';
  return s >= 4 ? 'ok' : s >= 3.5 ? 'accent' : s >= 3 ? 'warn' : 'bad';
}

function when(iso: string | number | null | undefined) {
  if (!iso) return '';
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso);
  const d = Math.round((Date.now() - t) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString();
}

const fileUrl = (rel: string) => `/api/careers/file?path=${encodeURIComponent(rel)}`;

export function CareersView({ careers, missions, agents, onOpenJob, spentToday = 0 }: Props) {
  const [data, setData] = useState<CareerOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobText, setJobText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [reading, setReading] = useState<{ title: string; text: string; file: string } | null>(null);
  const [picking, setPicking] = useState<CareerAction | null>(null);
  const [extra, setExtra] = useState('');
  const [count, setCount] = useState(3);
  const [filter, setFilter] = useState('');

  const runs = useMemo(() => missions.filter((m) => m.career).slice(-12).reverse(), [missions]);
  const spend = useMemo(() => {
    const all = missions.filter((m) => m.career);
    const start = new Date().setHours(0, 0, 0, 0);
    return { total: all.reduce((n, m) => n + (m.costUsd || 0), 0), today: all.filter((m) => m.createdAt >= start).reduce((n, m) => n + (m.costUsd || 0), 0), runs: all.length };
  }, [missions]);
  const running = runs.filter((m) => !['done', 'failed', 'cancelled'].includes(m.status));
  const finishedKey = runs.filter((m) => m.status === 'done').map((m) => m.id).join(',');
  const byId = (id: string) => agents.find((a) => a.id === id);

  const load = useCallback(() => {
    api.get<CareerOverview>('/api/careers').then(setData).catch((e) => setError((e as Error).message));
  }, []);
  // Reload when a career run finishes: it may have added a report, a CV or a tracker row.
  useEffect(load, [load, finishedKey]);

  const run = async (actionId: string, input: Record<string, unknown> = {}) => {
    setError(null);
    setBusy(actionId);
    try {
      const m = await api.post<Mission>('/api/careers/run', { action: actionId, ...input });
      setPicking(null);
      setExtra('');
      onOpenJob(m.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openReport = async (r: CareerReport) => {
    try {
      const res = await fetch(fileUrl(`reports/${r.file}`), { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Could not open the report');
      setReading({ title: `${r.company} · ${r.role}`, text: await res.text(), file: r.file });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!careers.found) {
    return (
      <div className="careers empty">
        <div className="cr-empty">
          <span className="cr-empty-icon">💼</span>
          <b>Install career-ops to use the Careers desk</b>
          <span className="muted">career-ops is a free, open-source job search system. Install it as a Claude plugin, run its setup once, and this desk picks up your CV, jobs and tracker.</span>
          <a className="primary small-btn" href="https://github.com/santifer/career-ops" target="_blank" rel="noreferrer">Get career-ops ↗</a>
        </div>
      </div>
    );
  }

  const p = data?.profile;
  const pending = data?.pipeline?.pending ?? [];
  const shownJobs = filter ? pending.filter((j) => `${j.company} ${j.role} ${j.location}`.toLowerCase().includes(filter.toLowerCase())) : pending;
  const reports = data?.reports ?? [];
  const tracker = data?.tracker ?? [];
  // The tailored CV career-ops made for a report: output/cv-…-{num}-{company}-….pdf
  const cvFor = (r: CareerReport) => (r.num ? data?.outputs?.find((f) => /\.pdf$/i.test(f.file) && f.file.includes(`-${r.num}-`))?.file : undefined);
  const reportOf = (ref: string) => reports.find((r) => ref && (ref.endsWith(r.file) || (r.num && ref.includes(`${r.num}-`))));
  /** Opens the job's own page to apply on, and shows the tailored CV in Finder ready to drag into the form. */
  const applyTo = (r: CareerReport) => {
    if (r.url) window.open(r.url, '_blank', 'noopener');
    const cv = cvFor(r);
    if (cv) api.post('/api/careers/reveal', { path: `output/${cv}` }).catch(() => {});
  };
  const applied = tracker.filter((t) => /applied|interview|offer/i.test(t.status)).length;
  const interviews = tracker.filter((t) => /interview/i.test(t.status)).length;
  const tools = careers.actions.filter((a) => !['evaluate', 'scan', 'pipeline'].includes(a.id));

  return (
    <div className="careers">
      <header className="cr-hero">
        <div className="cr-hello">
          <span className="cr-kicker">Career desk · career-ops {data?.version ?? careers.version}</span>
          <h2>{p?.name ? `Hi ${p.name.split(' ')[0]}.` : 'Your job search.'} {pending.length ? <>{data?.pipeline?.pendingCount} jobs are waiting for you.</> : 'Nothing waiting right now.'}</h2>
          {p?.headline && <p>{p.headline}</p>}
          {!!p?.roles.length && <div className="cr-roles">{p.roles.map((r) => <span key={r}>{r}</span>)}</div>}
        </div>
        <div className="cr-stats">
          <div className="cr-stat"><b>{data?.pipeline?.pendingCount ?? '–'}</b><span>Waiting</span></div>
          <div className="cr-stat"><b>{reports.length}</b><span>Evaluated</span></div>
          <div className="cr-stat"><b>{applied}</b><span>Applied</span></div>
          <div className="cr-stat"><b>{interviews}</b><span>Interviews</span></div>
          <div className="cr-stat wide"><b>{data?.lastScan ? when(data.lastScan.at) : 'never'}</b><span>Last scan{data?.lastScan ? ` · ${data.lastScan.found.toLocaleString()} checked` : ''}</span></div>
          <div className="cr-stat money" title="What the career runs cost, as Claude reports it. On a Claude plan this is the equivalent API price; you pay real money only when the office runs on an API key.">
            <b>${spend.total.toFixed(2)}</b>
            <span>Spent on {spend.runs} career run{spend.runs === 1 ? '' : 's'} · ${spend.today.toFixed(2)} today</span>
            <span className="cr-money-office">Whole office today: ${spentToday.toFixed(2)}</span>
          </div>
        </div>
      </header>

      {error && <div className="error-box">{error}</div>}

      <form className="cr-eval" onSubmit={(e) => { e.preventDefault(); if (jobText.trim()) run('evaluate', { text: jobText }).then(() => setJobText('')); }}>
        <span className="cr-eval-icon">🎯</span>
        <textarea rows={jobText.includes('\n') ? 4 : 1} value={jobText} onChange={(e) => setJobText(e.target.value)} placeholder="Paste a job link or the whole job description to evaluate it" />
        <button className="primary" disabled={!jobText.trim() || busy !== null}>{busy === 'evaluate' ? 'Starting…' : 'Evaluate'}</button>
      </form>
      <div className="cr-eval-note muted small">Scores the fit, writes a report and a tailored CV, and adds it to your tracker. Nothing is ever submitted or sent for you.</div>

      {runs.length > 0 && (
        <section className="cr-card">
          <div className="cr-card-head"><b>{running.length ? `Working on ${running.length}` : 'Recent runs'}</b></div>
          <div className="cr-runs">
            {runs.slice(0, 6).map((m) => {
              const a = byId(m.plan?.assignments[0]?.members?.[0]?.assignee ?? '');
              const live = !['done', 'failed', 'cancelled'].includes(m.status);
              return (
                <button key={m.id} className={`cr-run ${m.status}`} onClick={() => onOpenJob(m.id)}>
                  {a && <Avatar look={a.look} size={28} />}
                  <span className="cr-run-words">
                    <b>{m.career?.label}</b>
                    <span>{live ? `${a?.name ?? 'The team'} is on it${a?.activity ? ` · ${a.activity}` : '…'}` : m.status === 'done' ? (m.career?.needs ? `Needs you: ${m.career.needs.gate.replace(/_/g, ' ')}` : `Done ${when(m.finishedAt)}`) : m.error ?? m.status}</span>
                  </span>
                  {m.costUsd > 0 && <span className="cr-cost">${m.costUsd.toFixed(2)}</span>}
                  <span className={`cr-pill ${live ? 'accent' : m.status === 'done' ? (m.career?.needs ? 'warn' : 'ok') : 'bad'}`}>{live ? 'Working' : m.status === 'done' ? (m.career?.needs ? 'Needs you' : 'Done') : 'Stopped'}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="cr-grid">
        <section className="cr-card">
          <div className="cr-card-head">
            <b>Jobs to review</b>
            <span className="muted small">{pending.length ? 'found by your scans' : ''}</span>
            <div className="cr-head-actions">
              <button className="small-btn" disabled={busy !== null} onClick={() => run('scan')}>🔭 Find new jobs</button>
              <span className="cr-count">
                <button className="small-btn" disabled={busy !== null || !pending.length} onClick={() => run('pipeline', { count })}>📥 Review next</button>
                <select value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many">{[1, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
              </span>
            </div>
          </div>
          {pending.length > 8 && <input className="cr-filter" type="search" placeholder={`Filter ${pending.length} jobs`} value={filter} onChange={(e) => setFilter(e.target.value)} />}
          {!pending.length ? (
            <div className="cr-none">No jobs waiting. Find new jobs scans the companies in your portals list.</div>
          ) : (
            <ul className="cr-jobs">
              {shownJobs.slice(0, 60).map((j, i) => (
                <li key={`${j.url}-${i}`} className={j.report ? 'is-done' : ''}>
                  <span className="cr-logo">{j.company.slice(0, 1)}</span>
                  <span className="cr-job-words">
                    <b>{j.role || 'Role'}</b>
                    <span>{j.company}{j.location ? ` · ${j.location}` : ''}</span>
                    <span className="cr-meta">{j.salary && <em>{j.salary.replace(/(\d{3})000/g, '$1k')}</em>}{j.posted && <i>posted {when(j.posted)}</i>}</span>
                  </span>
                  <span className="cr-job-actions">
                    {j.url && <a className="small-btn" href={j.url} target="_blank" rel="noreferrer" title="Open the posting">↗</a>}
                    {j.report ? (
                      <button className="small-btn" onClick={() => { const r = reports.find((x) => x.file === j.report); if (r) openReport(r); }}>
                        <span className={`cr-mini ${scoreTone(j.score ?? null)}`}>{j.score != null ? j.score.toFixed(1) : '✓'}</span> Read
                      </button>
                    ) : (
                      <button className="small-btn primary" disabled={busy !== null || !j.url} onClick={() => run('evaluate', { text: j.url, title: `${j.role} at ${j.company}` })}>Evaluate</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="cr-card">
          <div className="cr-card-head"><b>Evaluated jobs</b><span className="muted small">{reports.length ? 'best fit first' : ''}</span></div>
          {!reports.length ? (
            <div className="cr-none">No evaluations yet. Evaluate a job above, or Review next on the waiting list. Each one gets a score out of 5 and a full report.</div>
          ) : (
            <ul className="cr-reports">
              {[...reports].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).map((r) => (
                <li key={r.file} className="cr-report">
                  <div className="cr-report-top">
                    <span className={`cr-score ${scoreTone(r.score)}`}>{r.score != null ? r.score.toFixed(1) : '–'}</span>
                    <span className="cr-job-words">
                      <b>{r.role || r.file}</b>
                      <span>{r.company}{r.date ? ` · ${when(r.date)}` : ''}</span>
                    </span>
                  </div>
                  <div className="cr-report-actions">
                    {r.url && <button className="small-btn primary" onClick={() => applyTo(r)} title={cvFor(r) ? 'Opens the job page and shows your tailored CV in Finder, ready to upload' : 'Opens the job page'}>Apply ↗</button>}
                    {cvFor(r)
                      ? <a className="small-btn" href={fileUrl(`output/${cvFor(r)}`)} target="_blank" rel="noreferrer" title="Your CV tailored to this job">📄 Tailored CV</a>
                      : <button className="small-btn" disabled={busy !== null} onClick={() => run('pdf', { report: r.file, title: `${r.role} at ${r.company}` })} title="Make a CV tailored to this job">📄 Make CV</button>}
                    <button className="small-btn" onClick={() => openReport(r)}>Read</button>
                    <button className="small-btn" disabled={busy !== null} onClick={() => run('interview-prep', { report: r.file, title: `${r.role} at ${r.company}` })} title="Interview prep">🎤 Prep</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!!data?.outputs?.length && (
            <div className="cr-files">
              <span className="muted small">Files career-ops made</span>
              {data.outputs.slice(0, 8).map((f) => <a key={f.file} href={fileUrl(`output/${f.file}`)} target="_blank" rel="noreferrer">{/\.pdf$/i.test(f.file) ? '📄' : '📝'} {f.file}</a>)}
            </div>
          )}
        </section>
      </div>

      <section className="cr-card">
        <div className="cr-card-head"><b>Applications</b><span className="muted small">{tracker.length ? `${tracker.length} in your tracker` : ''}</span></div>
        {!tracker.length ? (
          <div className="cr-none">Your tracker is empty. Every job you evaluate lands here, and you can mark it Applied, Interview or Offer as it moves.</div>
        ) : (
          <div className="cr-table-wrap">
            <table className="cr-table">
              <thead><tr><th>Company</th><th>Role</th><th>Score</th><th>Status</th><th>Date</th><th>Notes</th></tr></thead>
              <tbody>
                {tracker.map((t) => (
                  <tr key={`${t.num}-${t.company}`}>
                    <td>{(() => { const r = reportOf(t.report); return r?.url ? <a className="cr-link" href={r.url} target="_blank" rel="noreferrer"><b>{t.company}</b> ↗</a> : <b>{t.company}</b>; })()}</td>
                    <td>{t.role}</td>
                    <td>{t.score}</td>
                    <td><span className={`cr-pill ${tone(t.status)}`}>{t.status}</span></td>
                    <td className="muted">{t.date}</td>
                    <td className="muted">{t.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="cr-card">
        <div className="cr-card-head"><b>More from career-ops</b></div>
        <div className="cr-tools">
          {tools.map((a) => (
            <button key={a.id} className={`cr-tool ${picking?.id === a.id ? 'on' : ''}`} disabled={busy !== null} onClick={() => (a.input ? setPicking(picking?.id === a.id ? null : a) : run(a.id))}>
              <span className="cr-tool-icon">{a.icon}</span>
              <b>{a.label}</b>
              <span>{a.about}</span>
            </button>
          ))}
        </div>
        {picking && (
          <form className="cr-pick" onSubmit={(e) => { e.preventDefault(); run(picking.id, picking.input === 'company' ? { text: extra } : { report: extra, title: reports.find((r) => r.file === extra)?.company }); }}>
            <b>{picking.icon} {picking.label}</b>
            {picking.input === 'company' ? (
              <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Company name, e.g. Anthropic" autoFocus />
            ) : reports.length ? (
              <select value={extra} onChange={(e) => setExtra(e.target.value)}>
                <option value="">Pick an evaluated job…</option>
                {reports.map((r) => <option key={r.file} value={r.file}>{r.company} · {r.role}{r.score != null ? ` (${r.score.toFixed(1)})` : ''}</option>)}
              </select>
            ) : (
              <span className="muted small">Evaluate a job first: this works from its report.</span>
            )}
            <button className="primary small-btn" disabled={!extra.trim() || busy !== null}>{busy === picking.id ? 'Starting…' : 'Run'}</button>
            <button type="button" className="link" onClick={() => setPicking(null)}>Cancel</button>
          </form>
        )}
      </section>

      <div className="cr-foot muted small">Your data stays in {data?.dataRoot ?? careers.dataRoot}. Runs use career-ops’ own instructions, so results match what you get in Claude.</div>

      {reading && (
        <div className="apps-sheet" onClick={() => setReading(null)}>
          <div className="apps-sheet-card skill-reader cr-reader" onClick={(e) => e.stopPropagation()}>
            <div className="skill-top">
              <span className="cr-logo">{reading.title.slice(0, 1)}</span>
              <div className="skill-name"><b>{reading.title}</b><span className="muted small">{reading.file}</span></div>
              {(() => { const r = reports.find((x) => x.file === reading.file); return r?.url ? <button className="small-btn primary" onClick={() => applyTo(r)}>Apply ↗</button> : null; })()}
              {(() => { const r = reports.find((x) => x.file === reading.file); const cv = r && cvFor(r); return cv ? <a className="small-btn" href={fileUrl(`output/${cv}`)} target="_blank" rel="noreferrer">📄 Tailored CV</a> : null; })()}
              <button className="small-btn" onClick={() => run('cover', { report: reading.file, title: reading.title })}>✉️ Cover letter</button>
              <button className="small-btn" onClick={() => run('contacto', { report: reading.file, title: reading.title })}>🤝 Outreach</button>
              <button className="link" onClick={() => setReading(null)}>Close ✕</button>
            </div>
            <div className="skill-doc"><Markdown>{reading.text}</Markdown></div>
          </div>
        </div>
      )}
    </div>
  );
}
