import { useState } from 'react';
import { createPortal } from 'react-dom';
import { filledCount } from '../briefParse';
import type { BriefContent, SiteBrief } from '../types';
import { BriefDetails, emptyContent, wantsFor } from './BriefDetails';

export const STYLES: { id: string; label: string; about: string; swatch: [string, string, string] }[] = [
  { id: 'bold-dark', label: 'Bold & dark', about: 'Dark, big type, strong accent', swatch: ['#0f1115', '#f4f4f5', '#ff5a36'] },
  { id: 'clean-light', label: 'Clean & light', about: 'White space, calm, trustworthy', swatch: ['#ffffff', '#1f2937', '#3b82f6'] },
  { id: 'warm-friendly', label: 'Warm & friendly', about: 'Soft colours, welcoming, human', swatch: ['#fbf1e4', '#4a2f1d', '#d9603b'] },
  { id: 'editorial', label: 'Editorial', about: 'Magazine type and grids', swatch: ['#f3efe8', '#111111', '#b3261e'] },
  { id: 'playful', label: 'Playful', about: 'Bright, fun shapes and motion', swatch: ['#fff4b8', '#2b1a6b', '#ff4fa3'] },
  { id: 'luxury', label: 'Luxury', about: 'Fine serif, slow, premium', swatch: ['#14110f', '#e9dcc3', '#b08d57'] },
];
const BUILDS = [['plain', 'Plain web page'], ['react', 'React'], ['vue', 'Vue'], ['angular', 'Angular']] as const;
const MORE_EXTRAS = ['Scroll animations', 'Contact form', 'Dark mode', 'Photo gallery', 'Pricing table', 'Map', 'Blog section'];

/**
 * "Here's what I understood": the short request turned into a brief, with everything tappable. Confirm to start
 * the build, or skip to build the words as typed.
 */
export function BriefSheet({ original, brief, source, busy, onConfirm, onSkip, onCancel }: {
  original: string;
  brief: SiteBrief;
  source: 'ai' | 'quick';
  busy: boolean;
  onConfirm: (b: SiteBrief) => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const [b, setB] = useState<SiteBrief>({ ...brief, content: brief.content ?? emptyContent() });
  const [step, setStep] = useState<'plan' | 'details'>('plan');
  const [detailError, setDetailError] = useState<string | null>(null);
  const w = wantsFor(b.kind);
  const needsDetails = ['online store', 'business site', 'portfolio', 'event page'].includes(b.kind);
  const content = b.content ?? emptyContent();
  const setContent = (fn: (c: BriefContent) => BriefContent) => setB((x) => ({ ...x, content: fn(x.content ?? emptyContent()) }));
  const filled = filledCount(content, b.sections, { place: w.place, hours: w.hours, items: w.items, order: w.order });
  const [newSection, setNewSection] = useState('');
  // Updates read the latest brief, so two quick taps never overwrite each other.
  const set = <K extends keyof SiteBrief>(k: K, v: SiteBrief[K] | ((prev: SiteBrief[K]) => SiteBrief[K])) =>
    setB((x) => ({ ...x, [k]: typeof v === 'function' ? (v as (prev: SiteBrief[K]) => SiteBrief[K])(x[k]) : v }));
  const toggle = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const extras = [...new Set([...b.extras, ...MORE_EXTRAS])];
  const addSection = () => {
    const v = newSection.trim();
    if (v) set('sections', (xs) => (xs.includes(v) || xs.length >= 8 ? xs : [...xs, v]));
    setNewSection('');
  };

  // The prompt bar has a glass effect that would trap a fixed overlay inside it, so the sheet lives on the page itself.
  return createPortal(
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal brief-sheet" role="dialog" aria-label="What I understood" onClick={(e) => e.stopPropagation()}>
        <div className="brief-head">
          <span className="brief-kicker">Before we build</span>
          <h2>Here’s what I understood</h2>
          <p className="brief-orig">You said: “{original.length > 140 ? `${original.slice(0, 140)}…` : original}”</p>
          <p className="brief-understood">{b.understood}</p>
          {source === 'quick' && <p className="muted small">I couldn’t reach the AI for a smarter guess, so these are sensible defaults. Change anything.</p>}
        </div>

        <div className="brief-steps" role="tablist" aria-label="Steps">
          <button type="button" role="tab" aria-selected={step === 'plan'} className={step === 'plan' ? 'on' : ''} onClick={() => setStep('plan')}><i>1</i> What I understood</button>
          <button type="button" role="tab" aria-selected={step === 'details'} className={step === 'details' ? 'on' : ''} onClick={() => setStep('details')}><i>2</i> Your details{filled.done > 0 && <em>{filled.done}/{filled.total}</em>}</button>
        </div>

        {step === 'details' ? (
          <>
            <BriefDetails brief={b} content={content} setContent={setContent} onError={setDetailError} />
            {detailError && <div className="error-box">{detailError}</div>}
          </>
        ) : (
        <>
        <div className="brief-row">
          <label><span>Who visits</span><input value={b.audience} onChange={(e) => set('audience', e.target.value)} /></label>
          <label><span>What they should do</span><input value={b.goal} onChange={(e) => set('goal', e.target.value)} /></label>
        </div>

        {b.questions.length > 0 && (
          <div className="brief-block">
            <span className="brief-label">Two quick questions</span>
            {b.questions.map((q) => (
              <div key={q.id} className="brief-q">
                <b>{q.question}</b>
                <div className="brief-chips">
                  {q.options.map((o) => (
                    <button key={o} type="button" className={`brief-chip ${q.answer === o ? 'on' : ''}`} aria-pressed={q.answer === o} onClick={() => set('questions', (qs) => qs.map((x) => (x.id === q.id ? { ...x, answer: x.answer === o ? undefined : o } : x)))}>
                      {o}{o === q.recommended && q.answer !== o ? ' ★' : ''}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <span className="muted small">★ is what I’d pick. Skip any you don’t care about.</span>
          </div>
        )}

        <div className="brief-block">
          <span className="brief-label">How it should feel</span>
          <div className="brief-styles">
            {STYLES.map((s) => (
              <button key={s.id} type="button" className={`brief-style ${b.style === s.id ? 'on' : ''}`} aria-pressed={b.style === s.id} onClick={() => set('style', s.id)}>
                <span className="brief-swatch" aria-hidden="true" style={{ background: s.swatch[0] }}>
                  <i style={{ background: s.swatch[1] }} /><i style={{ background: s.swatch[2] }} />
                </span>
                <b>{s.label}</b>
                <span>{s.about}</span>
              </button>
            ))}
          </div>
          {b.palette && <span className="muted small">Colours: {b.palette}</span>}
        </div>

        <div className="brief-block">
          <span className="brief-label">What’s on the page, top to bottom</span>
          <div className="brief-chips">
            {b.sections.map((s, i) => (
              <span key={s} className="brief-chip fixed"><em>{i + 1}</em>{s}<button type="button" aria-label={`Remove ${s}`} onClick={() => set('sections', (xs) => xs.filter((x) => x !== s))}>✕</button></span>
            ))}
            {b.sections.length < 8 && (
              <form className="brief-add" onSubmit={(e) => { e.preventDefault(); addSection(); }}>
                <input value={newSection} onChange={(e) => setNewSection(e.target.value)} placeholder="+ Add a section" aria-label="Add a section" maxLength={40} />
              </form>
            )}
          </div>
        </div>

        <div className="brief-block">
          <span className="brief-label">Nice extras</span>
          <div className="brief-chips">
            {extras.map((x) => <button key={x} type="button" className={`brief-chip ${b.extras.includes(x) ? 'on' : ''}`} aria-pressed={b.extras.includes(x)} onClick={() => set('extras', (xs) => toggle(xs, x))}>{x}</button>)}
          </div>
        </div>

        <div className="brief-block">
          <span className="brief-label">Built as</span>
          <div className="seg" role="radiogroup" aria-label="How to build it">
            {BUILDS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={b.build === id} className={b.build === id ? 'on' : ''} onClick={() => set('build', id)}>{label}</button>)}
          </div>
        </div>

        <label className="brief-notes">
          <span className="brief-label">Anything else on your mind?</span>
          <textarea rows={2} value={b.notes} onChange={(e) => set('notes', e.target.value)} placeholder="A business name, a colour you love, a site you like, words to use…" maxLength={600} />
        </label>

        </>
        )}

        {step === 'plan' && b.assumptions.length > 0 && (
          <details className="brief-assume">
            <summary>What I’ll make up as placeholders ({b.assumptions.length})</summary>
            <ul>{b.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </details>
        )}

        <div className="brief-actions">
          {step === 'details'
            ? <button type="button" className="link" onClick={() => setStep('plan')} disabled={busy}>← Back</button>
            : <button type="button" className="link" onClick={onCancel} disabled={busy}>Change my request</button>}
          {step === 'plan' && <button type="button" className="small-btn" onClick={onSkip} disabled={busy} title="Build from exactly what you typed">Skip, just build it</button>}
          {step === 'plan' && needsDetails ? (
            <>
              <button type="button" className="small-btn" onClick={() => onConfirm(b)} disabled={busy || !b.sections.length} title="Placeholders for the real details">Build with placeholders</button>
              <button type="button" className="primary" onClick={() => setStep('details')} disabled={busy}>Next: your details →</button>
            </>
          ) : (
            <button type="button" className="primary" onClick={() => onConfirm(b)} disabled={busy || !b.sections.length}>
              {busy ? 'Starting…' : step === 'details' ? (filled.done ? `Build it · ${filled.done} of ${filled.total} details given` : 'Build it with placeholders') : 'Looks right, build it'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
