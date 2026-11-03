import { useMemo, useState } from 'react';
import { api } from '../api';
import type { Skill, SkillDetail, SkillsState } from '../types';
import { Markdown } from './AgentPanel';

const TEAMS: [string, string][] = [['research', 'Research'], ['design', 'Design'], ['execution', 'Build'], ['quality', 'Review'], ['docs', 'Writing'], ['assistant', 'Assistants']];

const kb = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** A small monogram that stays the same for a skill, so cards are easy to tell apart. */
function Mark({ name }: { name: string }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const letters = name.split(/[-\s]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return <span className="skill-mark" style={{ ['--h' as string]: hue }}>{letters}</span>;
}

/**
 * The skills library: expert know-how the agents load when a job calls for it. Same format as
 * Claude's skills, so the ones you installed for Claude import in one click.
 */
export function SkillsModal({ skills, canEdit, onClose }: { skills: SkillsState; canEdit: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<SkillDetail | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const notYet = skills.available.filter((a) => !a.imported);
  const changed = skills.available.filter((a) => a.changed);

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.skills.filter((s) => !q || `${s.name} ${s.description}`.toLowerCase().includes(q));
  }, [skills.skills, query]);

  const importAll = (ids?: string[]) => run('import', async () => {
    const r = await api.post<{ imported: string[]; skipped: string[] }>('/api/skills/import', { ids });
    setNote(`Imported ${r.imported.length} skill${r.imported.length === 1 ? '' : 's'}${r.skipped.length ? `. Skipped: ${r.skipped.join(', ')}` : ''}.`);
  });

  const toggleTeam = (s: Skill, team: string) => run(s.id, () => api.post(`/api/skills/${s.id}`, { teams: s.teams.includes(team) ? s.teams.filter((t) => t !== team) : [...s.teams, team] }));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide skills-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Skills</h2>
            <div className="muted small">Expert know-how your team loads when a job needs it. Maya picks the right skills for each squad; agents read them before they start.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        {error && <div className="error-box">{error}</div>}
        {note && <div className="skills-note">{note}</div>}

        {canEdit && (notYet.length > 0 || changed.length > 0) && (
          <div className="skills-import">
            <div>
              <b>{notYet.length ? `${notYet.length} skill${notYet.length === 1 ? '' : 's'} from Claude ready to import` : `${changed.length} skill${changed.length === 1 ? '' : 's'} changed in Claude`}</b>
              <span className="muted small">Found in {skills.claudeDir}. Imported copies live in Mirage Labs, so editing them in Claude later doesn’t change your office until you refresh.</span>
            </div>
            <button className="primary" disabled={busy !== null} onClick={() => importAll(notYet.length ? notYet.map((a) => a.id) : changed.map((a) => a.id))}>
              {busy === 'import' ? 'Importing…' : notYet.length ? `Import ${notYet.length === skills.available.length ? 'all' : notYet.length}` : 'Refresh them'}
            </button>
          </div>
        )}

        <div className="skills-bar">
          <label className="apps-search">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input type="search" placeholder={`Search ${skills.skills.length} skills`} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {canEdit && <button onClick={() => setCreating(true)}>+ Write a skill</button>}
        </div>

        {!skills.skills.length && (
          <div className="skills-empty">
            <b>No skills yet</b>
            <span className="muted small">Import the skills you installed for Claude, or write one: a name, when to use it, and the instructions the team should follow.</span>
          </div>
        )}

        <div className="skills-grid">
          {shown.map((s) => (
            <div key={s.id} className={`skill-card ${s.enabled ? '' : 'off'}`}>
              <div className="skill-top">
                <Mark name={s.name} />
                <div className="skill-name">
                  <b>{s.name}</b>
                  <span className="muted small">{s.source === 'claude' ? 'From Claude' : 'Yours'} · {kb(s.bytes)}{s.files > 1 ? ` · ${s.files} files` : ''}</span>
                </div>
                {canEdit && (
                  <label className="skill-switch" title={s.enabled ? 'On: the team can use it' : 'Off'}>
                    <input type="checkbox" checked={s.enabled} onChange={(e) => run(s.id, () => api.post(`/api/skills/${s.id}`, { enabled: e.target.checked }))} />
                    <span />
                  </label>
                )}
              </div>
              <p title={s.description}>{s.description}</p>
              <div className="skill-teams" aria-label="Teams that use it">
                {TEAMS.map(([id, label]) => (
                  <button key={id} className={`skill-team ${s.teams.includes(id) ? 'on' : ''}`} disabled={!canEdit} onClick={() => toggleTeam(s, id)}>{label}</button>
                ))}
              </div>
              <div className="skill-actions">
                <button className="small-btn" onClick={() => run(`view-${s.id}`, async () => setOpen(await api.get<SkillDetail>(`/api/skills/${s.id}`)))}>{busy === `view-${s.id}` ? 'Opening…' : 'Read it'}</button>
                {canEdit && s.source === 'claude' && skills.available.find((a) => a.id === s.id)?.changed && <button className="small-btn" onClick={() => importAll([s.id])}>Refresh</button>}
                {canEdit && <button className="small-btn danger push" onClick={() => run(s.id, () => api.del(`/api/skills/${s.id}`))}>Remove</button>}
              </div>
            </div>
          ))}
        </div>

        {open && (
          <div className="apps-sheet" onClick={() => setOpen(null)}>
            <div className="apps-sheet-card skill-reader" onClick={(e) => e.stopPropagation()}>
              <div className="skill-top">
                <Mark name={open.name} />
                <div className="skill-name"><b>{open.name}</b><span className="muted small">{open.fileList.length} file{open.fileList.length === 1 ? '' : 's'} · {kb(open.bytes)}</span></div>
                <button className="link" onClick={() => setOpen(null)}>Close ✕</button>
              </div>
              <div className="skill-doc"><Markdown>{open.text.replace(/^---[\s\S]*?---\s*/, '')}</Markdown></div>
              {open.fileList.length > 1 && (
                <details className="skill-files">
                  <summary>Files in this skill</summary>
                  <ul>{open.fileList.map((f) => <li key={f} className="mono small">{f}</li>)}</ul>
                </details>
              )}
            </div>
          </div>
        )}

        {creating && <CreateSkill onClose={() => setCreating(false)} onError={setError} />}
      </div>
    </div>
  );
}

function CreateSkill({ onClose, onError }: { onClose: () => void; onError: (m: string | null) => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [teams, setTeams] = useState<string[]>(['design', 'execution']);
  const [busy, setBusy] = useState(false);
  return (
    <div className="apps-sheet" onClick={onClose}>
      <form
        className="apps-sheet-card skill-form"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          onError(null);
          setBusy(true);
          try {
            await api.post('/api/skills', { name, description, instructions, teams });
            onClose();
          } catch (err) {
            onError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <b className="skill-form-title">Write a skill</b>
        <label><span>Name</span><input id="skill-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="brand-voice" /></label>
        <label><span>When should the team use it?</span><input id="skill-when" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Use when writing any post, caption or page copy for my brand" /></label>
        <label><span>Instructions</span><textarea id="skill-body" rows={9} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder={'Write like a friendly expert. Short sentences.\nNever use the words "revolutionary" or "game-changer".\nAlways end with one clear next step.'} /></label>
        <div className="skill-teams">
          {TEAMS.map(([id, label]) => <button type="button" key={id} className={`skill-team ${teams.includes(id) ? 'on' : ''}`} onClick={() => setTeams(teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id])}>{label}</button>)}
        </div>
        <div className="conn-form-actions">
          <button type="button" className="small-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary small" disabled={busy}>{busy ? 'Saving…' : 'Save skill'}</button>
        </div>
      </form>
    </div>
  );
}
