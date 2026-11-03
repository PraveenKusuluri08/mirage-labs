import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { IntakeResult, LineInfo, Mission, ModelOption, Playbook, Preset, Repo, Settings, SiteBrief } from '../types';
import { BriefSheet } from './BriefSheet';
import { ModelSelect } from './ModelSelect';
import { AttachButton, AttachChips, useAttachments } from './Attach';

const EDITION_EXAMPLES: Record<string, string[]> = {
  marketing: ['Write 3 LinkedIn post ideas about AI agents for this week', 'Plan a launch campaign for my new product', 'Research what competitors posted on Instagram this month'],
  assistant: ['What is my most recent email about?', 'Find the best-rated standing desk under $300', 'Research flights to Austin next Friday'],
  developer: ['Review the code in my project and list the riskiest parts', 'Add tests for the login flow', 'Plan a small CLI that renames photos by date'],
};
const EDITION_PLACEHOLDER: Record<string, string> = {
  marketing: 'Tell Maya what to create — a post, a campaign, content research…',
  assistant: 'Tell Maya what you need — research, email, ordering, a web task…',
  developer: 'Tell Maya what to build, fix or review in your code…',
};

const EXAMPLES = [
  'Build a landing page website for a desert coffee shop',
  'Plan and build a simple AI agent that summarizes my RSS feeds',
  'Do deep research on the best open-source vector databases in 2026',
  'What is the difference between TCP and UDP?',
];

const load = (k: string) => localStorage.getItem(`office.${k}`) ?? '';

interface Props {
  settings: Settings;
  presets: Record<string, Preset>;
  modelOptions: ModelOption[];
  canSubmit: boolean;
  /** Missions from this device wait for approval on the Mac. */
  heldForMac?: boolean;
  onSubmitted: (m: Mission) => void;
  playbooks?: Playbook[];
  onOpenStudio?: () => void;
  edition?: string | null;
  repos?: Repo[];
  lines?: LineInfo[];
}

export function CommandBar({ settings, presets, modelOptions, canSubmit, heldForMac, onSubmitted, playbooks = [], onOpenStudio, edition, repos = [], lines = [] }: Props) {
  const [repoId, setRepoId] = useState(() => load('repo'));
  useEffect(() => localStorage.setItem('office.repo', repoId), [repoId]);
  const repo = repos.find((r) => r.id === repoId) ?? null;
  const examples = (edition && EDITION_EXAMPLES[edition]) || EXAMPLES;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [intake, setIntake] = useState<{ original: string; brief: SiteBrief; source: 'ai' | 'quick' } | null>(null);
  const docs = useAttachments();
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState(() => load('preset') || settings.preset);
  const [model, setModel] = useState(() => load('model'));
  const pop = useRef<HTMLDivElement>(null);

  useEffect(() => localStorage.setItem('office.preset', preset), [preset]);
  useEffect(() => localStorage.setItem('office.model', model), [model]);
  // A new default in Settings wins over the pick remembered here, so changing it there takes effect.
  useEffect(() => {
    if (load('presetDefault') === settings.preset) return;
    localStorage.setItem('office.presetDefault', settings.preset);
    setPreset(settings.preset);
    setModel('');
  }, [settings.preset]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => pop.current && !pop.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const p = presets[preset] ?? presets[settings.preset];
  const planning = settings.planningModel || p?.planningModel;
  const worker = model || settings.workerModel || p?.workerModel;
  const labelOf = (id: string | undefined) => modelOptions.find((o) => o.id === id)?.label || id || 'default';

  const send = async (brief?: SiteBrief) => {
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<Mission>('/api/missions', { prompt: text.trim(), preset, model: model || undefined, attachments: docs.ids, repoId: repo?.id, brief });
      setText('');
      docs.clear();
      setIntake(null);
      onSubmitted(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** A short website request first becomes "here's what I understood"; anything else goes straight through. */
  const submit = async () => {
    if ((!text.trim() && !docs.ids.length) || busy || thinking || docs.busy) return;
    if (text.trim() && !repo) {
      setThinking(true);
      setError(null);
      try {
        const r = await api.post<IntakeResult>('/api/intake', { prompt: text.trim() });
        if (r.needed) {
          setIntake({ original: text.trim(), brief: r.brief, source: r.source });
          return;
        }
      } catch {
        // Understanding is a nicety: if it fails, send the request as typed.
      } finally {
        setThinking(false);
      }
    }
    await send();
  };

  const showLines = !edition || edition === 'marketing' || edition === 'everything';
  const runLine = async (line: LineInfo) => {
    if (!text.trim()) {
      setText(`${line.name} about `);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<Mission>('/api/missions', { prompt: text.trim(), preset, model: model || undefined, attachments: docs.ids, lineId: line.id });
      setText('');
      docs.clear();
      onSubmitted(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runPlaybook = async (pb: Playbook) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<Mission>(`/api/studio/playbooks/${pb.id}/run`, { extra: text.trim() });
      setText('');
      onSubmitted(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!canSubmit) return <div className="command"><div className="hint">This device can watch the office but not send missions.</div></div>;

  return (
    <div className="command">
      {(playbooks.length > 0 || onOpenStudio || (showLines && lines.length > 0)) && (
        <div className="playbook-chips">
          {showLines && lines.map((l) => (
            <button key={l.id} className="pb-chip line" disabled={busy} onClick={() => runLine(l)} title={`Runs the ${l.name} line: ${l.stations.map((s) => s.label).join(' → ')}`}>
              <span>{l.icon}</span>{l.name}
            </button>
          ))}
          {playbooks.map((pb) => (
            <button key={pb.id} className="pb-chip" disabled={busy} onClick={() => runPlaybook(pb)} title={`${pb.description || pb.prompt}${text.trim() ? `\nAdds: ${text.trim()}` : ''}`}>
              <span>{pb.icon}</span>{pb.name}{pb.schedule.enabled && <em title="Runs on a schedule">⏰</em>}
            </button>
          ))}
          {onOpenStudio && <button className="pb-chip add" onClick={onOpenStudio}>{playbooks.length ? '＋' : '＋ Set up playbooks'}</button>}
        </div>
      )}
      <div className="command-row">
        <div className="opts-wrap" ref={pop}>
          <button className={`opts-btn ${open ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} title="Cost mode, model and examples">
            {p?.label ?? 'Mode'} · {settings.simulation ? 'sim' : settings.provider === 'chatgpt' ? (worker || 'ChatGPT') : (worker || 'default')} ▾
          </button>
          {open && (
            <div className="popover glass">
              <div className="section-title">Cost mode</div>
              <div className="seg" role="radiogroup" aria-label="Cost mode">
                {Object.entries(presets).map(([id, pr]) => (
                  <button key={id} className={preset === id ? 'on' : ''} onClick={() => setPreset(id)} title={pr.description}>{pr.label}</button>
                ))}
              </div>
              <div className="section-title">Model</div>
              <ModelSelect
                value={model}
                onChange={setModel}
                options={modelOptions}
                custom={settings.customModels}
                autoLabel={`Auto (${labelOf(settings.workerModel || p?.workerModel)})`}
                title="Model the team works with on this mission"
              />
              <div className="muted small">
                {settings.simulation ? 'Simulation — no model usage' : `Plans with ${labelOf(planning)} · works with ${labelOf(worker)}`}
              </div>
              <div className="section-title">Try</div>
              <div className="examples">
                {examples.map((ex) => (
                  <button key={ex} className="ghost-chip" onClick={() => { setText(ex); setOpen(false); }}>{ex}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        {repos.length > 0 && (edition === 'developer' || edition === 'everything' || !edition) && (
          <select className="repo-pick" value={repo?.id ?? ''} onChange={(e) => setRepoId(e.target.value)} title="Work on one of your projects, on its own branch">
            <option value="">No project</option>
            {repos.map((r) => <option key={r.id} value={r.id}>⎇ {r.name}</option>)}
          </select>
        )}
        <textarea
          value={text}
          placeholder={heldForMac ? 'Tell Maya what to do — runs after you approve it on the Mac' : (edition && EDITION_PLACEHOLDER[edition]) || 'Tell Maya what to do — email, DoorDash, Amazon, or a company mission…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
        />
        <AttachButton input={docs.input} busy={docs.busy} count={docs.items.length} onPick={docs.add} />
        <button className="primary send" disabled={(!text.trim() && !docs.ids.length) || busy || thinking || docs.busy} onClick={submit} title="Enter to send · Shift+Enter for a new line">
          {busy ? '…' : thinking ? 'Reading…' : 'Send'}
        </button>
      </div>
      {thinking && <div className="cmd-thinking" role="status"><span className="gl-spin" aria-hidden="true" /> Working out what you have in mind…</div>}
      {!text.trim() && !busy && !docs.ids.length && !repo && (
        <div className="cmd-examples" aria-label="Ideas to try">
          {['A website for my bakery', 'A portfolio for a photographer', 'A landing page for my app', 'A page to sell my online course'].map((ex) => (
            <button key={ex} type="button" className="ghost-chip" onClick={() => setText(ex)}>{ex}</button>
          ))}
        </div>
      )}
      {intake && <BriefSheet original={intake.original} brief={intake.brief} source={intake.source} busy={busy} onConfirm={(b) => send(b)} onSkip={() => send()} onCancel={() => setIntake(null)} />}
      <AttachChips items={docs.items} onRemove={docs.remove} />
      {docs.error && <div className="error-box">{docs.error}</div>}
      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
