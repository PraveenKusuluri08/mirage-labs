import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { CodeChanges, Mission, Repo } from '../types';

/**
 * Developer edition: review what the agents changed in your code, edit it, run your checks,
 * and commit and push yourself. Agents can never commit or push; only these buttons do.
 */
interface Props {
  repos: Repo[];
  missions: Mission[];
  missionId: string | null;
  onPickMission: (id: string) => void;
}

const STATUS: Record<string, string> = { A: 'added', M: 'changed', D: 'deleted', R: 'renamed', C: 'copied' };

/** Splits one unified diff into a diff per file. */
function splitDiff(diff: string) {
  const out: Record<string, string[]> = {};
  let cur: string | null = null;
  for (const line of diff.split('\n')) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m) {
      cur = m[2];
      out[cur] = [];
      continue;
    }
    if (cur && !/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to))/.test(line)) out[cur].push(line);
  }
  return out;
}

export function CodeView({ repos, missions, missionId, onPickMission }: Props) {
  const jobs = useMemo(() => [...missions].filter((m) => m.repo && !m.repo.discarded).reverse(), [missions]);
  const job = jobs.find((m) => m.id === missionId) ?? jobs[0] ?? null;
  const [changes, setChanges] = useState<CodeChanges | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ path: string; content: string; original: string } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!job) return setChanges(null);
    try {
      const c = await api.get<CodeChanges>(`/api/missions/${job.id}/code`);
      setChanges(c);
      setFile((f) => (f && c.files.some((x) => x.path === f) ? f : c.files[0]?.path ?? null));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [job?.id]);

  useEffect(() => {
    setChanges(null);
    setEdit(null);
    setError(null);
    setNote(null);
    setMessage(job ? `${job.prompt.split('\n')[0].slice(0, 70)}` : '');
    load();
  }, [job?.id]);

  // Refresh while the job is still working or checks are running.
  useEffect(() => {
    const live = job && (!['done', 'failed', 'cancelled'].includes(job.status) || changes?.check?.status === 'running');
    if (!live) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [job?.id, job?.status, changes?.check?.status, load]);

  const act = async (label: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(label);
    setError(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const perFile = useMemo(() => splitDiff(changes?.diff ?? ''), [changes?.diff]);
  const working = job && !['done', 'failed', 'cancelled'].includes(job.status);

  return (
    <div className="code-view">
      <div className="code-side">
        <ProjectList repos={repos} />
        <div className="section-title">Code jobs</div>
        {!jobs.length && <div className="muted small">Pick a project in the message bar (⎇) and ask for a change. Each job gets its own branch.</div>}
        {jobs.map((m) => (
          <button key={m.id} className={`code-job ${job?.id === m.id ? 'on' : ''}`} onClick={() => onPickMission(m.id)}>
            <b>{m.prompt.split('\n')[0].slice(0, 60)}</b>
            <span className="mono small">⎇ {m.repo!.name} · {m.repo!.branch}</span>
            <span className="small muted">{m.repo!.pushed ? 'Pushed' : m.repo!.committed ? `Committed ${m.repo!.committed.sha}` : ['done', 'failed', 'cancelled'].includes(m.status) ? 'Ready for review' : 'Agents working…'}</span>
          </button>
        ))}
      </div>

      <div className="code-main">
        {!job ? (
          <div className="code-empty">
            <h3>Review code before it goes anywhere</h3>
            <p className="muted">Connect a project on the left, then pick it in the message bar and ask for a change. The agents work on a separate branch. You see every change here, can edit it, run your checks, and only you commit and push.</p>
          </div>
        ) : (
          <>
            <div className="code-head">
              <div>
                <div className="mono small muted">{job.repo!.name} · {changes?.branch ?? job.repo!.branch} ← {job.repo!.base}</div>
                <h3>{job.prompt.split('\n')[0]}</h3>
              </div>
              <div className="code-head-actions">
                <button className="small-btn" onClick={load} disabled={Boolean(busy)}>Refresh</button>
                <button className="small-btn danger" disabled={Boolean(busy)} onClick={() => confirm(job.repo!.pushed ? 'Remove this job’s local branch and checkout? The pushed branch stays on the remote.' : 'Throw away this branch and all its changes?') && act('discard', () => api.post(`/api/missions/${job.id}/code/discard`))}>Discard</button>
              </div>
            </div>
            {working && <div className="hint">The agents are still working. The changes below update as they go.</div>}
            {error && <div className="error-box">{error}</div>}
            {note && <div className="ok-box">{note}</div>}

            <div className="code-body">
              <div className="code-files">
                <div className="section-title">{changes?.files.length ?? 0} files changed</div>
                {changes?.files.map((f) => (
                  <button key={f.path} className={`code-file ${file === f.path ? 'on' : ''} st-${f.status}`} onClick={() => { setFile(f.path); setEdit(null); }}>
                    <span className="cf-status" title={STATUS[f.status] ?? f.status}>{f.status}</span>
                    <span className="cf-path mono">{f.path}</span>
                    <span className="cf-num"><em className="add">+{f.additions}</em> <em className="del">−{f.deletions}</em></span>
                  </button>
                ))}
                {changes && !changes.files.length && <div className="muted small">No changes yet.</div>}
              </div>

              <div className="code-diff">
                {file && !edit && (
                  <>
                    <div className="diff-bar">
                      <span className="mono">{file}</span>
                      <div className="diff-actions">
                        <button className="small-btn" disabled={Boolean(busy) || Boolean(working)} onClick={async () => {
                          try {
                            const r = await api.get<{ content: string; exists: boolean }>(`/api/missions/${job.id}/code/file?path=${encodeURIComponent(file)}`);
                            setEdit({ path: file, content: r.content, original: r.content });
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}>Edit</button>
                        <button className="small-btn" disabled={Boolean(busy) || Boolean(working)} onClick={() => confirm(`Undo every change to ${file}?`) && act('revert', () => api.post(`/api/missions/${job.id}/code/revert`, { path: file }), `Reverted ${file}`)}>Revert file</button>
                      </div>
                    </div>
                    <pre className="diff">
                      {(perFile[file] ?? []).map((l, i) => (
                        <div key={i} className={l.startsWith('@@') ? 'dl hunk' : l.startsWith('+') ? 'dl add' : l.startsWith('-') ? 'dl del' : 'dl'}>{l || ' '}</div>
                      ))}
                    </pre>
                  </>
                )}
                {edit && (
                  <div className="code-edit">
                    <div className="diff-bar">
                      <span className="mono">Editing {edit.path}</span>
                      <div className="diff-actions">
                        <button className="small-btn" onClick={() => setEdit(null)}>Cancel</button>
                        <button className="primary small-btn" disabled={busy === 'save' || edit.content === edit.original} onClick={() => act('save', async () => { await api.post(`/api/missions/${job.id}/code/file`, { path: edit.path, content: edit.content }); setEdit(null); }, `Saved ${edit.path}`)}>Save</button>
                      </div>
                    </div>
                    <textarea className="code-editor mono" spellCheck={false} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
                  </div>
                )}
              </div>
            </div>

            <div className="code-ship">
              <div className="ship-step">
                <div className="ship-head">
                  <b>1 · Checks</b>
                  <span className="mono small muted">{repos.find((r) => r.id === job.repo!.repoId)?.checkCommand || 'no check command set'}</span>
                </div>
                <button className="small-btn" disabled={Boolean(busy) || Boolean(working) || changes?.check?.status === 'running'} onClick={() => act('checks', () => api.post(`/api/missions/${job.id}/code/checks`))}>
                  {changes?.check?.status === 'running' ? 'Running…' : 'Run checks'}
                </button>
                {changes?.check && (
                  <details open={changes.check.status !== 'passed'}>
                    <summary className={`check-${changes.check.status}`}>{changes.check.status === 'running' ? 'Running' : changes.check.status === 'passed' ? '✓ Passed' : `✗ Failed (exit ${changes.check.code})`} · {changes.check.command}</summary>
                    <pre className="check-out">{changes.check.output || '(no output yet)'}</pre>
                  </details>
                )}
              </div>
              <div className="ship-step">
                <div className="ship-head"><b>2 · Commit</b>{changes?.committed && <span className="small ok">Committed {changes.committed.sha}</span>}</div>
                <textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Commit message" />
                <button className="primary small-btn" disabled={Boolean(busy) || Boolean(working) || !message.trim() || !changes?.files.length} onClick={() => act('commit', () => api.post(`/api/missions/${job.id}/code/commit`, { message }), 'Committed on the job branch. Your main branch is unchanged.')}>
                  {busy === 'commit' ? 'Committing…' : 'Commit'}
                </button>
              </div>
              <div className="ship-step">
                <div className="ship-head"><b>3 · Push</b>{changes?.pushed && <span className="small ok">Pushed to {changes.pushed.remote}</span>}</div>
                <p className="small muted">Pushes the branch {changes?.branch} to {repos.find((r) => r.id === job.repo!.repoId)?.remote || 'the remote'}. It never pushes to {job.repo!.base} directly.</p>
                <button className="small-btn" disabled={Boolean(busy) || !changes?.committed || !repos.find((r) => r.id === job.repo!.repoId)?.remote} onClick={() => confirm(`Push ${changes?.branch}?`) && act('push', () => api.post(`/api/missions/${job.id}/code/push`), 'Pushed.')}>
                  {busy === 'push' ? 'Pushing…' : 'Push branch'}
                </button>
                {changes?.pushed?.compareUrl && <a className="link small" href={changes.pushed.compareUrl} target="_blank" rel="noreferrer">Open a pull request on GitHub ↗</a>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ProjectList({ repos }: { repos: Repo[] }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [cmd, setCmd] = useState('');
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/repos', { path });
      setPath('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="projects">
      <div className="section-title">Projects</div>
      {repos.map((r) => (
        <div key={r.id} className="project">
          <div className="pr-top"><b>⎇ {r.name}</b><span className="mono small muted">{r.baseBranch}</span></div>
          <span className="mono small muted pr-path" title={r.path}>{r.path}</span>
          {editing === r.id ? (
            <div className="pr-edit">
              <input className="mono" value={cmd} placeholder="npm test" onChange={(e) => setCmd(e.target.value)} />
              <button className="small-btn" onClick={async () => { await api.post(`/api/repos/${r.id}`, { checkCommand: cmd }); setEditing(null); }}>Save</button>
            </div>
          ) : (
            <div className="pr-row">
              <span className="small muted">Checks: <span className="mono">{r.checkCommand || 'none'}</span></span>
              <button className="link small" onClick={() => { setEditing(r.id); setCmd(r.checkCommand); }}>Change</button>
              <button className="link small danger" onClick={() => confirm(`Disconnect ${r.name}? Your files are not touched.`) && api.del(`/api/repos/${r.id}`)}>Remove</button>
            </div>
          )}
        </div>
      ))}
      <div className="pr-add">
        <input className="mono" value={path} placeholder="/Users/you/code/my-app" onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && path.trim() && add()} />
        <button className="small-btn" disabled={busy || !path.trim()} onClick={add}>Connect</button>
      </div>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
