import { useState } from 'react';
import { api } from '../api';
import type { Agent, Connector, Look, Mission, ModelOption, Playbook, PlaybookSquad, StudioState, Team, TeamId } from '../types';
import { Avatar } from './Character';
import { ModelSelect } from './ModelSelect';
import { EditionCards } from './EditionPicker';

type Tab = 'edition' | 'about' | 'playbooks' | 'agents' | 'teams';
const WORK_TEAMS: TeamId[] = ['research', 'design', 'execution', 'quality', 'docs', 'assistant'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HAIR: Look['hairStyle'][] = ['short', 'long', 'bun', 'curly', 'afro', 'ponytail', 'spiky', 'hijab'];
const ACCESSORIES = ['', 'glasses', 'blazer', 'headphones', 'beard', 'cap'];
const SKINS = ['#f5d0b0', '#e8b98a', '#e0ac69', '#c68642', '#a16e4b', '#8d5524', '#5c3a21'];

interface Props {
  studio: StudioState;
  agents: Agent[];
  teams: Record<TeamId, Team>;
  connectors: Connector[];
  modelOptions: ModelOption[];
  customModels: string[];
  onClose: () => void;
  onRan: (m: Mission) => void;
}

/** One place to make the office yours: who you are, your playbooks, your people and your teams. */
export function StudioModal(props: Props) {
  const { studio, onClose } = props;
  const [tab, setTab] = useState<Tab>(() => (studio.aboutMe ? 'playbooks' : 'about'));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide studio" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Studio</h2>
            <div className="muted small">Shape the office around your work. Everything here is saved on this Mac.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        <div className="seg studio-tabs">
          {([['edition', 'Edition'], ['about', 'About me'], ['playbooks', 'Playbooks'], ['agents', 'People'], ['teams', 'Teams']] as [Tab, string][]).map(([id, label]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {tab === 'edition' && (
          <div className="studio-pane">
            <p className="muted">What the office is for. It decides which teams Maya can use, which playbooks are suggested and which apps are recommended. Your people, playbooks and history stay as they are.</p>
            <EditionCards editions={studio.editions} current={studio.edition} />
          </div>
        )}
        {tab === 'about' && <AboutTab studio={studio} onNext={() => setTab('playbooks')} />}
        {tab === 'playbooks' && <PlaybooksTab {...props} />}
        {tab === 'agents' && <AgentsTab {...props} />}
        {tab === 'teams' && <TeamsTab teams={props.teams} />}
      </div>
    </div>
  );
}

function useCall() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async <T,>(fn: () => Promise<T>) => {
    setError(null);
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, call };
}

/* ------------------------------------------------------------ About me */

function AboutTab({ studio, onNext }: { studio: StudioState; onNext: () => void }) {
  const [text, setText] = useState(studio.aboutMe);
  const [saved, setSaved] = useState(false);
  const { error, busy, call } = useCall();
  return (
    <div className="studio-pane">
      <p className="muted">Tell the team who you are once. Every job and every answer uses it — your field, your goals, your voice, what to avoid.</p>
      <textarea
        className="about-box"
        rows={9}
        value={text}
        onChange={(e) => { setText(e.target.value); setSaved(false); }}
        placeholder={'e.g. I\'m an AI engineer in Dallas looking for ML/LLM roles (remote or Texas).\nI post on LinkedIn about AI agents and building products — practical, a little witty, no hype, no emojis.\nI\'m building a SaaS for small clinics on the side. My resume is in Google Drive under /Career.'}
      />
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => call(async () => { await api.post('/api/studio/about', { text }); setSaved(true); })}>Save</button>
        {saved && <span className="ok small">Saved — the team will use this from the next job.</span>}
        <button className="link" onClick={onNext}>Next: playbooks →</button>
      </div>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

/* ------------------------------------------------------------ Playbooks */

function PlaybooksTab({ studio, agents, teams, connectors, onRan }: Props) {
  const [editing, setEditing] = useState<Playbook | 'new' | null>(null);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const { error, busy, call } = useCall();
  const added = new Set(studio.playbooks.map((p) => p.name));
  if (editing) {
    return <PlaybookEditor playbook={editing === 'new' ? null : editing} agents={agents} teams={teams} connectors={connectors} onDone={() => setEditing(null)} />;
  }
  return (
    <div className="studio-pane">
      <p className="muted">A playbook is a saved way of working: which squads run, who is in them, what each does, and which apps they use. It skips the planning step, so it is faster and cheaper — and it can run on a schedule.</p>
      <div className="pb-list">
        {studio.playbooks.map((pb) => (
          <div key={pb.id} className="pb-card">
            <div className="pb-top">
              <span className="pb-icon">{pb.icon}</span>
              <div className="pb-name"><b>{pb.name}</b><span className="muted small">{pb.squads.map((s) => s.squad).join(' → ')}</span></div>
              {pb.schedule.enabled && <span className="tag info">⏰ {pb.schedule.days.map((d) => DAYS[d]).join(' ')} {pb.schedule.time}</span>}
            </div>
            {pb.description && <p className="muted small">{pb.description}</p>}
            <div className="pb-run">
              <input value={extra[pb.id] ?? ''} placeholder={`Add details for this run (optional) — "${pb.prompt}"`} onChange={(e) => setExtra({ ...extra, [pb.id]: e.target.value })} />
              <button className="primary small" disabled={busy} onClick={() => call(async () => { const m = await api.post<Mission>(`/api/studio/playbooks/${pb.id}/run`, { extra: extra[pb.id] ?? '' }); onRan(m); })}>Run now</button>
              <button className="small-btn" onClick={() => setEditing(pb)}>Edit</button>
              <button className="small-btn danger" onClick={() => confirm(`Delete "${pb.name}"?`) && call(() => api.del(`/api/studio/playbooks/${pb.id}`))}>Delete</button>
            </div>
          </div>
        ))}
        {!studio.playbooks.length && <div className="muted small">No playbooks yet. Start from one below or build your own.</div>}
      </div>
      <h3 className="conn-h">Start from a template</h3>
      <div className="conn-grid">
        {studio.templates.map((t) => (
          <div key={t.key} className="conn-card">
            <div className="conn-card-top"><span className="conn-ic plain">{t.icon}</span><b>{t.name}</b></div>
            <p className="muted small">{t.description}</p>
            <button className="primary small" disabled={busy || added.has(t.name)} onClick={() => call(() => api.post('/api/studio/playbooks', { template: t.key }))}>{added.has(t.name) ? 'Added' : 'Add'}</button>
          </div>
        ))}
        <div className="conn-card">
          <div className="conn-card-top"><span className="conn-ic plain">✨</span><b>Your own</b></div>
          <p className="muted small">Any workflow you repeat: weekly report, client follow-ups, study plan, product research…</p>
          <button className="small" onClick={() => setEditing('new')}>Build a playbook</button>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

function PlaybookEditor({ playbook, agents, teams, connectors, onDone }: { playbook: Playbook | null; agents: Agent[]; teams: Record<TeamId, Team>; connectors: Connector[]; onDone: () => void }) {
  const [pb, setPb] = useState<Omit<Playbook, 'id' | 'lastRunDate' | 'lastMissionId'> & { id?: string }>(() => playbook ?? {
    name: '', icon: '⚡', description: '', prompt: '', projectType: 'other',
    squads: [{ squad: 'Researchers', team: 'research', members: ['lena'], connectors: [], dependsOn: [], instructions: '' }],
    schedule: { enabled: false, time: '09:00', days: [1, 2, 3, 4, 5] },
  });
  const { error, busy, call } = useCall();
  const staff = agents.filter((a) => WORK_TEAMS.includes(a.team));
  const setSquad = (i: number, patch: Partial<PlaybookSquad>) => setPb({ ...pb, squads: pb.squads.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <div className="studio-pane pb-editor">
      <button className="link" onClick={onDone}>← Playbooks</button>
      <div className="grid2">
        <label>Name<input value={pb.name} onChange={(e) => setPb({ ...pb, name: e.target.value })} placeholder="Daily LinkedIn post" /></label>
        <label>Icon<input value={pb.icon} maxLength={4} onChange={(e) => setPb({ ...pb, icon: e.target.value })} /></label>
      </div>
      <label>What it does (shown on the button)<input value={pb.description} onChange={(e) => setPb({ ...pb, description: e.target.value })} /></label>
      <label>The request it sends<textarea rows={2} value={pb.prompt} onChange={(e) => setPb({ ...pb, prompt: e.target.value })} placeholder="Write today's LinkedIn post for me." /></label>
      <label>Kind of result
        <select value={pb.projectType} onChange={(e) => setPb({ ...pb, projectType: e.target.value })}>
          <option value="other">Anything</option>
          <option value="document">A document or post</option>
          <option value="research">Research</option>
          <option value="app">An app (blueprint first)</option>
          <option value="website">A website (blueprint first)</option>
          <option value="ai_agent">An AI agent (blueprint first)</option>
        </select>
      </label>

      <h3 className="conn-h">Squads, in order</h3>
      {pb.squads.map((s, i) => (
        <div key={i} className="squad-edit" style={{ borderLeftColor: teams[s.team]?.color }}>
          <div className="grid2">
            <label>Squad name<input value={s.squad} onChange={(e) => setSquad(i, { squad: e.target.value })} /></label>
            <label>Uses the tools of
              <select value={s.team} onChange={(e) => setSquad(i, { team: e.target.value as TeamId })}>
                {WORK_TEAMS.map((t) => <option key={t} value={t}>{teams[t]?.name ?? t}</option>)}
              </select>
            </label>
          </div>
          <div className="pick-row"><span className="muted small">People</span>
            {staff.map((a) => (
              <button key={a.id} type="button" className={`pick ${s.members.includes(a.id) ? 'on' : ''}`} onClick={() => setSquad(i, { members: toggle(s.members, a.id).slice(0, 3) })} title={a.role}>
                <Avatar look={a.look} size={18} />{a.name}
              </button>
            ))}
          </div>
          {connectors.length > 0 && (
            <div className="pick-row"><span className="muted small">Apps</span>
              {connectors.map((c) => (
                <button key={c.id} type="button" className={`pick ${s.connectors.includes(c.id) ? 'on' : ''}`} onClick={() => setSquad(i, { connectors: toggle(s.connectors, c.id) })}>{c.icon} {c.name}</button>
              ))}
            </div>
          )}
          {i > 0 && (
            <div className="pick-row"><span className="muted small">Waits for</span>
              {pb.squads.slice(0, i).map((p, k) => (
                <button key={k} type="button" className={`pick ${s.dependsOn.includes(k) ? 'on' : ''}`} onClick={() => setSquad(i, { dependsOn: toggle(s.dependsOn, k) })}>{p.squad || `Squad ${k + 1}`}</button>
              ))}
            </div>
          )}
          <label>What they do<textarea rows={3} value={s.instructions} onChange={(e) => setSquad(i, { instructions: e.target.value })} placeholder="Be specific: what to find or make, the format, and where to save it." /></label>
          {pb.squads.length > 1 && <button className="link small danger" onClick={() => setPb({ ...pb, squads: pb.squads.filter((_, k) => k !== i).map((x) => ({ ...x, dependsOn: x.dependsOn.filter((d) => d !== i).map((d) => (d > i ? d - 1 : d)) })) })}>Remove squad</button>}
        </div>
      ))}
      {pb.squads.length < 6 && (
        <button className="small" onClick={() => setPb({ ...pb, squads: [...pb.squads, { squad: '', team: 'docs', members: [], connectors: [], dependsOn: [pb.squads.length - 1], instructions: '' }] })}>＋ Add squad</button>
      )}

      <h3 className="conn-h">Schedule</h3>
      <div className="pick-row">
        <label className="conn-toggle"><input type="checkbox" checked={pb.schedule.enabled} onChange={(e) => setPb({ ...pb, schedule: { ...pb.schedule, enabled: e.target.checked } })} /> Run automatically</label>
        <input type="time" value={pb.schedule.time} onChange={(e) => setPb({ ...pb, schedule: { ...pb.schedule, time: e.target.value } })} />
        {DAYS.map((d, k) => (
          <button key={d} type="button" className={`pick day ${pb.schedule.days.includes(k) ? 'on' : ''}`} onClick={() => setPb({ ...pb, schedule: { ...pb.schedule, days: toggle(pb.schedule.days, k).sort() } })}>{d}</button>
        ))}
      </div>
      <div className="muted small">Scheduled runs start while this Mac and the office are running. Results land in History like any job.</div>

      <div className="row">
        <button className="primary" disabled={busy} onClick={() => call(async () => { await api.post('/api/studio/playbooks', pb); onDone(); })}>Save playbook</button>
        <button className="small-btn" onClick={onDone}>Cancel</button>
      </div>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

/* ------------------------------------------------------------ People */

function AgentsTab({ agents, teams, connectors, modelOptions, customModels, studio }: Props) {
  const staff = agents.filter((a) => a.id !== 'samira');
  const [sel, setSel] = useState<string | 'hire'>(staff[0]?.id ?? 'hire');
  const agent = agents.find((a) => a.id === sel);
  const byTeam = Object.values(teams).map((t) => ({ team: t, people: staff.filter((a) => a.team === t.id) })).filter((g) => g.people.length);
  return (
    <div className="studio-pane people">
      <div className="people-list">
        <button className={`pick hire ${sel === 'hire' ? 'on' : ''}`} onClick={() => setSel('hire')}>＋ Hire someone</button>
        {byTeam.map(({ team, people }) => (
          <div key={team.id}>
            <div className="section-title" style={{ color: team.color }}>{team.name}</div>
            {people.map((a) => (
              <button key={a.id} className={`person ${sel === a.id ? 'on' : ''}`} onClick={() => setSel(a.id)}>
                <Avatar look={a.look} size={26} />
                <span><b>{a.name}</b><small>{a.role}</small></span>
                {(studio.edited.includes(a.id) || a.hired) && <em>{a.hired ? 'hired' : 'edited'}</em>}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="people-edit">
        {sel === 'hire' ? <HireForm teams={teams} onHired={(id) => setSel(id)} /> : agent ? (
          <AgentEditor key={agent.id} agent={agent} connectors={connectors} modelOptions={modelOptions} customModels={customModels} isLead={teams[agent.team]?.lead === agent.id} />
        ) : null}
      </div>
    </div>
  );
}

function AgentEditor({ agent, connectors, modelOptions, customModels, isLead }: { agent: Agent; connectors: Connector[]; modelOptions: ModelOption[]; customModels: string[]; isLead: boolean }) {
  const [f, setF] = useState({
    name: agent.name, role: agent.role, bio: agent.bio, instructions: agent.instructions ?? '', preferredModel: agent.preferredModel ?? '',
    connectors: agent.connectors ?? [], look: agent.look,
  });
  const [saved, setSaved] = useState(false);
  const { error, busy, call } = useCall();
  const set = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setSaved(false); };
  const look = (patch: Partial<Look>) => set({ look: { ...f.look, ...patch } });
  return (
    <div className="agent-edit">
      <div className="agent-head">
        <Avatar look={f.look} size={64} />
        <div className="grid2 grow">
          <label>Name<input value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
          <label>Role<input value={f.role} onChange={(e) => set({ role: e.target.value })} /></label>
        </div>
      </div>
      <label>What they do<textarea rows={2} value={f.bio} onChange={(e) => set({ bio: e.target.value })} /></label>
      <label>Standing instructions (they always follow these)
        <textarea rows={4} value={f.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder={'e.g. Always cite sources with links. Prefer roles posted in the last 7 days. Write in US English.'} />
      </label>
      <div className="grid2">
        <label>Preferred model
          <ModelSelect value={f.preferredModel} onChange={(v) => set({ preferredModel: v })} options={modelOptions} custom={customModels} autoLabel="Team default" />
        </label>
        <label>Look
          <div className="look-row">
            <input type="color" value={f.look.shirt} title="Shirt" onChange={(e) => look({ shirt: e.target.value })} />
            <input type="color" value={f.look.hair} title="Hair" onChange={(e) => look({ hair: e.target.value })} />
            <select value={f.look.hairStyle} onChange={(e) => look({ hairStyle: e.target.value as Look['hairStyle'] })}>{HAIR.map((h) => <option key={h}>{h}</option>)}</select>
            <select value={f.look.accessory ?? ''} onChange={(e) => look({ accessory: (e.target.value || undefined) as Look['accessory'] })}>{ACCESSORIES.map((a) => <option key={a} value={a}>{a || 'no accessory'}</option>)}</select>
          </div>
          <div className="look-row">{SKINS.map((s) => <button key={s} type="button" className={`swatch ${f.look.skin === s ? 'on' : ''}`} style={{ background: s }} onClick={() => look({ skin: s })} />)}</div>
        </label>
      </div>
      {connectors.length > 0 && (
        <div className="pick-row"><span className="muted small">Always has these apps</span>
          {connectors.map((c) => (
            <button key={c.id} type="button" className={`pick ${f.connectors.includes(c.id) ? 'on' : ''}`} onClick={() => set({ connectors: f.connectors.includes(c.id) ? f.connectors.filter((x) => x !== c.id) : [...f.connectors, c.id] })}>{c.icon} {c.name}</button>
          ))}
        </div>
      )}
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => call(async () => { await api.post(`/api/studio/agents/${agent.id}`, f); setSaved(true); })}>Save</button>
        {!agent.hired && <button className="small-btn" disabled={busy} onClick={() => call(() => api.post(`/api/studio/agents/${agent.id}/reset`))}>Reset to original</button>}
        {agent.hired && <button className="small-btn danger" disabled={busy} onClick={() => confirm(`Remove ${agent.name}?`) && call(() => api.del(`/api/studio/agents/${agent.id}`))}>Remove</button>}
        {saved && <span className="ok small">Saved</span>}
        {isLead && <span className="muted small">Team lead</span>}
      </div>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

function HireForm({ teams, onHired }: { teams: Record<TeamId, Team>; onHired: (id: string) => void }) {
  const [f, setF] = useState({ team: 'research' as TeamId, name: '', role: '', bio: '', instructions: '' });
  const { error, busy, call } = useCall();
  return (
    <div className="agent-edit">
      <h3>Hire someone</h3>
      <p className="muted small">They join a team, use that team's tools, sit in its room, and Maya can staff them on any job.</p>
      <div className="grid2">
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Jordan" /></label>
        <label>Role<input value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} placeholder="Job Hunter" /></label>
      </div>
      <label>Team
        <select value={f.team} onChange={(e) => setF({ ...f, team: e.target.value as TeamId })}>
          {WORK_TEAMS.map((t) => <option key={t} value={t}>{teams[t]?.name ?? t}</option>)}
        </select>
      </label>
      <label>What they do<textarea rows={2} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} placeholder="Finds fresh roles that match my profile and tracks applications." /></label>
      <label>Standing instructions<textarea rows={3} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></label>
      <button className="primary" disabled={busy || !f.name.trim()} onClick={() => call(async () => { const r = await api.post<{ id: string }>('/api/studio/agents', f); onHired(r.id); })}>Hire</button>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}

/* ------------------------------------------------------------ Teams */

function TeamsTab({ teams }: { teams: Record<TeamId, Team> }) {
  return (
    <div className="studio-pane">
      <p className="muted">Rename teams to fit your world and tell Maya what each is for. A team keeps its tools (research searches the web, execution writes code, docs writes documents…).</p>
      <div className="team-list">
        {WORK_TEAMS.map((id) => teams[id] && <TeamRow key={id} team={teams[id]} />)}
      </div>
    </div>
  );
}

function TeamRow({ team }: { team: Team }) {
  const [f, setF] = useState({ name: team.name, color: team.color, about: team.about ?? '' });
  const [saved, setSaved] = useState(false);
  const { error, busy, call } = useCall();
  return (
    <div className="team-row" style={{ borderLeftColor: f.color }}>
      <input type="color" value={f.color} onChange={(e) => { setF({ ...f, color: e.target.value }); setSaved(false); }} />
      <input className="team-name" value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setSaved(false); }} />
      <input className="grow" value={f.about} placeholder="What this team is for in your world, e.g. 'job hunting and company research'" onChange={(e) => { setF({ ...f, about: e.target.value }); setSaved(false); }} />
      <button className="small-btn" disabled={busy} onClick={() => call(async () => { await api.post(`/api/studio/teams/${team.id}`, f); setSaved(true); })}>{saved ? 'Saved' : 'Save'}</button>
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
