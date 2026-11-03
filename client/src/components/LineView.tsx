import { useMemo, useState } from 'react';
import { api } from '../api';
import type { Agent, DeployHost, ImagesState, LineStation, Mission, SocialNetwork } from '../types';
import { PostToInstagram } from './PostToInstagram';
import { PostPictures } from './PostPictures';
import { Avatar } from './Character';

/**
 * A job on a production line: the post moves along a conveyor from station to station,
 * and every station's work shows up as a card you can read, change or send back.
 */
interface Props {
  missions: Mission[];
  agents: Agent[];
  missionId: string | null;
  onPickMission: (id: string) => void;
  images?: ImagesState;
  instagram?: SocialNetwork;
  hosts?: DeployHost[];
}

const STATUS: Record<LineStation['status'], string> = { waiting: 'Waiting', working: 'Working', done: 'Done', rework: 'Sent back', failed: 'Stopped' };

export function LineView({ missions, agents, missionId, onPickMission, images, instagram, hosts = [] }: Props) {
  const lineJobs = useMemo(() => [...missions].filter((m) => m.line).reverse(), [missions]);
  const job = lineJobs.find((m) => m.id === missionId) ?? lineJobs[0] ?? null;
  const [error, setError] = useState<string | null>(null);
  const byId = (id: string) => agents.find((a) => a.id === id);

  if (!job?.line) {
    return (
      <div className="line-view">
        <div className="line-empty">
          <span className="le-icon">📸</span>
          <h2>Your content production line</h2>
          <p className="muted">Ask for an Instagram post, or press the 📸 Instagram post button above the message bar. You will watch it move from brief to research, hook, caption, visual and review, and get a post that is ready to use.</p>
        </div>
      </div>
    );
  }

  const line = job.line;
  const running = !['done', 'failed', 'cancelled'].includes(job.status);
  const doneCount = line.stations.filter((s) => s.status === 'done').length;
  const current = line.stations.find((s) => s.status === 'working' || s.status === 'rework');

  const send = async (path: string, body: unknown) => {
    setError(null);
    try {
      await api.post(path, body);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="line-view">
      <div className="line-top">
        <div className="line-title">
          <span className="lt-kicker">{line.name} line{lineJobs.length > 1 ? ` · ${lineJobs.length} jobs` : ''}</span>
          <h2>{job.prompt.split('\n')[0]}</h2>
          <span className={`lt-status ${job.status}`}>
            {job.status === 'done' ? 'Ready to post' : job.status === 'failed' ? `Stopped: ${job.error ?? ''}` : current ? `${current.label} · ${byId(current.agent)?.name ?? ''} is on it` : 'Starting…'}
          </span>
        </div>
        {lineJobs.length > 1 && (
          <select value={job.id} onChange={(e) => onPickMission(e.target.value)} className="line-pick">
            {lineJobs.map((m) => <option key={m.id} value={m.id}>{m.prompt.slice(0, 60)}</option>)}
          </select>
        )}
      </div>

      {/* the conveyor */}
      <div className={`belt ${running ? 'moving' : ''}`}>
        <div className="belt-track" />
        <div className="belt-stations">
          {line.stations.map((s, i) => {
            const a = byId(s.agent);
            return (
              <div key={s.id} className={`station-pod ${s.status}`}>
                <div className="sp-num">{i + 1}</div>
                <div className="sp-avatar">{a && <Avatar look={a.look} size={40} />}</div>
                <b>{s.label}</b>
                <span className="sp-who">{a?.name}</span>
                <span className={`sp-status ${s.status}`}>{s.status === 'working' ? (a?.activity || 'Working…') : STATUS[s.status]}</span>
                {s.status === 'done' && <span className="sp-box" title="Finished work on the belt">📦</span>}
              </div>
            );
          })}
          <div className={`station-pod final ${job.status === 'done' ? 'done' : ''}`}>
            <div className="sp-num">✓</div>
            <b>Ready</b>
            <span className="sp-who">{doneCount}/{line.stations.length} stations</span>
          </div>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}

      <div className="line-body">
        <div className="line-cards">
          {line.stations.map((s) => (
            <StationCard key={s.id} st={s} agent={byId(s.agent)} locked={running} onSave={(output) => send(`/api/missions/${job.id}/line/${s.id}`, { output })} onRedo={(note) => send(`/api/missions/${job.id}/line/${s.id}/redo`, { note })} />
          ))}
        </div>
        <ReadyPanel job={job} images={images} instagram={instagram} hosts={hosts} />
      </div>
    </div>
  );
}

function StationCard({ st, agent, locked, onSave, onRedo }: { st: LineStation; agent?: Agent; locked: boolean; onSave: (o: any) => void; onRedo: (note: string) => void }) {
  const [redo, setRedo] = useState(false);
  const [note, setNote] = useState('');
  const o = st.output;
  return (
    <section className={`st-card ${st.status}`}>
      <header className="st-head">
        {agent && <Avatar look={agent.look} size={24} />}
        <b>{st.label}</b>
        <span className="muted small">{agent?.name}{st.edited ? ' · edited by you' : ''}{st.attempts > 1 ? ` · take ${st.attempts}` : ''}</span>
        <span className={`sp-status ${st.status}`}>{STATUS[st.status]}</span>
      </header>
      {st.note && st.status !== 'done' && <div className="st-note">↺ {st.note}</div>}
      {st.error && <div className="error-box">{st.error}</div>}
      {!o ? (
        <div className="st-wait">{st.status === 'working' ? <span className="typing"><i /><i /><i /></span> : 'Not started yet.'}</div>
      ) : st.id === 'brief' ? (
        <dl className="st-brief">
          {[['Topic', o.topic], ['Audience', o.audience], ['Goal', o.goal], ['Angle', o.angle], ['Tone', o.tone], ['Format', o.format], ['Call to action', o.cta]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          {o.avoid?.length > 0 && <div><dt>Avoid</dt><dd>{o.avoid.join(', ')}</dd></div>}
        </dl>
      ) : st.id === 'research' ? (
        <div className="st-research">
          {(o.findings ?? []).map((f: any, i: number) => (
            <div key={i} className="finding">
              <b>{f.point}</b>
              <span className="muted small">{f.why}</span>
              <a href={f.url} target="_blank" rel="noreferrer" className="small">{f.source} · {f.date} ↗</a>
            </div>
          ))}
          {o.trend && <p className="small"><b>Trend:</b> {o.trend}</p>}
          {o.gaps && <p className="small muted"><b>Not confirmed:</b> {o.gaps}</p>}
        </div>
      ) : st.id === 'hook' ? (
        <div className="st-hooks">
          {(o.options ?? []).map((h: any, i: number) => (
            <button key={i} className={`hook ${o.pick === i ? 'on' : ''}`} disabled={locked} onClick={() => onSave({ pick: i })} title="Use this hook">
              <span className="hook-text">{h.text}</span>
              <span className="hook-meta"><em>{h.style}</em><span className="score"><i style={{ width: `${Math.max(0, Math.min(10, h.score)) * 10}%` }} /></span>{h.score}/10</span>
            </button>
          ))}
        </div>
      ) : st.id === 'caption' ? (
        <CaptionEditor o={o} locked={locked} onSave={onSave} />
      ) : st.id === 'visual' ? (
        <div className="st-visual">
          <div className="vis-swatches">{(o.palette ?? []).map((c: string) => <span key={c} style={{ background: c }} title={c} />)}</div>
          <dl className="st-brief">
            {[['Size', o.size], ['Concept', o.concept], ['Layout', o.layout], ['Text on image', o.textOnImage], ['Style', o.style], ['Alt text', o.altText]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <div className="vis-prompt">
            <span className="muted small">Image generator prompt</span>
            <p>{o.imagePrompt}</p>
            <button className="small-btn" onClick={() => navigator.clipboard?.writeText(o.imagePrompt ?? '')}>Copy prompt</button>
          </div>
        </div>
      ) : st.id === 'review' ? (
        <div className="st-review">
          {(o.checks ?? []).map((c: any, i: number) => (
            <div key={i} className={`check ${c.pass ? 'pass' : 'fail'}`}><span>{c.pass ? '✓' : '✗'}</span><div><b>{c.check}</b>{c.note && <span className="muted small"> · {c.note}</span>}</div></div>
          ))}
          <p className={`verdict ${o.verdict}`}>{o.verdict === 'ready' ? 'Approved for posting' : `Sent back to ${o.reworkStation}: ${o.notes}`}</p>
        </div>
      ) : (
        <pre className="small">{JSON.stringify(o, null, 2)}</pre>
      )}
      {o && !locked && st.id !== 'review' && (
        redo ? (
          <div className="st-redo">
            <input value={note} autoFocus placeholder={`What should ${agent?.name ?? 'they'} change?`} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && note.trim() && (onRedo(note), setRedo(false))} />
            <button className="primary small-btn" disabled={!note.trim()} onClick={() => { onRedo(note); setRedo(false); }}>Send back</button>
            <button className="small-btn" onClick={() => setRedo(false)}>Cancel</button>
          </div>
        ) : (
          <button className="link small st-redo-btn" onClick={() => setRedo(true)}>↺ Send back with a note</button>
        )
      )}
    </section>
  );
}

function CaptionEditor({ o, locked, onSave }: { o: any; locked: boolean; onSave: (o: any) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(o.caption ?? '');
  const [tags, setTags] = useState((o.hashtags ?? []).join(' '));
  if (editing) {
    return (
      <div className="st-caption">
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#hashtags separated by spaces" />
        <div className="row">
          <span className={`muted small ${text.length > 2200 ? 'bad' : ''}`}>{text.length} / 2,200 characters</span>
          <button className="small-btn" onClick={() => setEditing(false)}>Cancel</button>
          <button className="primary small-btn" onClick={() => { onSave({ caption: text, hashtags: tags.split(/\s+/).filter(Boolean) }); setEditing(false); }}>Save</button>
        </div>
      </div>
    );
  }
  return (
    <div className="st-caption">
      <p className="cap-text">{o.caption}</p>
      <div className="cap-tags">{(o.hashtags ?? []).map((t: string) => <span key={t}>{t.startsWith('#') ? t : `#${t}`}</span>)}</div>
      <div className="row">
        <span className="muted small">{(o.caption ?? '').length} characters · {(o.hashtags ?? []).length} hashtags</span>
        {!locked && <button className="small-btn" onClick={() => { setText(o.caption ?? ''); setTags((o.hashtags ?? []).join(' ')); setEditing(true); }}>Edit</button>}
      </div>
    </div>
  );
}

function ReadyPanel({ job, images, instagram, hosts }: { job: Mission; images?: ImagesState; instagram?: SocialNetwork; hosts: DeployHost[] }) {
  const r = job.line?.ready;
  const [copied, setCopied] = useState(false);
  const media = job.line?.media ?? [];
  const [shown, setShown] = useState(0);
  const pic = media[Math.min(shown, media.length - 1)];
  const v = r?.visual ?? job.line?.stations.find((s) => s.id === 'visual')?.output ?? null;
  const cap = r?.caption ?? job.line?.stations.find((s) => s.id === 'caption')?.output?.caption ?? '';
  const tags: string[] = r?.hashtags ?? job.line?.stations.find((s) => s.id === 'caption')?.output?.hashtags ?? [];
  const palette: string[] = v?.palette?.length ? v.palette : ['#e2e8f0', '#cbd5e1', '#f8fafc'];
  const ratio = v?.size?.startsWith('1080x1920') ? '9 / 16' : v?.size?.startsWith('1080x1080') ? '1 / 1' : '4 / 5';
  const download = () => {
    const md = `# ${job.prompt}\n\n## Caption\n\n${r?.full ?? cap}\n\n## Image\n\n${v ? Object.entries(v).map(([k, val]) => `- ${k}: ${Array.isArray(val) ? val.join(', ') : val}`).join('\n') : ''}\n\n## Sources\n\n${(r?.sources ?? []).map((s) => `- ${s.source} (${s.date}): ${s.url}`).join('\n')}\n`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = 'instagram-post.md';
    a.click();
  };
  return (
    <aside className="ready">
      <div className="ready-head"><b>{r ? 'Ready to post' : 'Post preview'}</b>{!r && <span className="muted small">fills in as the line works</span>}</div>
      <div className="phone">
        <div className="ph-top"><span className="ph-av" /> <b>you</b></div>
        {pic ? (
          <div className="ph-img photo" style={{ aspectRatio: ratio }}>
            <img src={`/api/media/${pic.file}`} alt={v?.altText ?? ''} />
            {media.length > 1 && (
              <>
                <button className="ph-nav prev" disabled={shown === 0} onClick={() => setShown(Math.max(0, shown - 1))} aria-label="Previous picture">‹</button>
                <button className="ph-nav next" disabled={shown >= media.length - 1} onClick={() => setShown(Math.min(media.length - 1, shown + 1))} aria-label="Next picture">›</button>
                <div className="ph-dots">{media.map((m, i) => <i key={m.file} className={i === Math.min(shown, media.length - 1) ? 'on' : ''} />)}</div>
              </>
            )}
          </div>
        ) : (
          <div className="ph-img" style={{ aspectRatio: ratio, background: `linear-gradient(145deg, ${palette[0]}, ${palette[1] ?? palette[0]})` }}>
            {v?.textOnImage ? <span style={{ color: palette[2] ?? '#fff' }}>{v.textOnImage}</span> : <span className="ph-ghost">Image</span>}
            {r && <span className="ph-missing">No picture yet</span>}
          </div>
        )}
        <div className="ph-actions">♡ 💬 ↗</div>
        <div className="ph-cap"><b>you</b> {cap || <span className="muted">Caption on its way…</span>}</div>
        {tags.length > 0 && <div className="ph-tags">{tags.map((t) => (t.startsWith('#') ? t : `#${t}`)).join(' ')}</div>}
      </div>
      {(r || job.line?.stations.find((s) => s.id === 'visual')?.status === 'done') && <PostPictures job={job} images={images} />}
      {r && (
        <>
          <div className="ready-metrics">
            <span className={r.metrics.hookChars > 125 ? 'bad' : ''}>Hook {r.metrics.hookChars} chars</span>
            <span className={r.metrics.captionChars > 2200 ? 'bad' : ''}>{r.metrics.captionChars} chars</span>
            <span className={r.metrics.hashtags < 5 || r.metrics.hashtags > 15 ? 'bad' : ''}>{r.metrics.hashtags} hashtags</span>
            <span className={r.metrics.imageWords > 8 ? 'bad' : ''}>{r.metrics.imageWords} words on image</span>
          </div>
          <div className="ready-actions">
            <button className="primary" onClick={() => { navigator.clipboard?.writeText(r.full); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy caption'}</button>
            <button onClick={download}>Download post</button>
          </div>
          {job.line?.id === 'instagram_post' && <PostToInstagram job={job} network={instagram} hosts={hosts} />}
        </>
      )}
    </aside>
  );
}
