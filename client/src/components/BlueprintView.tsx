import { useState } from 'react';
import type { Blueprint, BlueprintNode, BlueprintSection } from '../types';

const KIND_COLOR: Record<string, string> = {
  ui: '#38bdf8', api: '#a78bfa', agent: '#f59e0b', service: '#fb923c', model: '#f472b6', tool: '#34d399', data: '#60a5fa', external: '#a8a29e',
};

export function BlueprintView({ bp, compact }: { bp: Blueprint; compact?: boolean }) {
  const [page, setPage] = useState(0);
  const palette = bp.style?.palette?.length ? bp.style.palette : ['#0f172a', '#f59e0b', '#f8fafc'];
  const current = bp.pages[Math.min(page, bp.pages.length - 1)];

  return (
    <div className={`blueprint ${compact ? 'compact' : ''}`}>
      {!compact && (
        <div className="bp-head">
          <div className="bp-title">{bp.title}</div>
          <span className="chip">{bp.kind.replace('_', ' ')}</span>
          <span className="muted small">v{bp.version}</span>
        </div>
      )}
      <p className="bp-summary">{bp.summary}</p>

      {bp.pages.length > 0 && current && (
        <div className="bp-block">
          {!compact && <div className="section-title">Screens</div>}
          <div className="bp-tabs">
            {bp.pages.map((p, i) => (
              <button key={p.path + i} className={i === page ? 'on' : ''} onClick={() => setPage(i)}>{p.name}</button>
            ))}
          </div>
          <Wireframe sections={current.sections} path={current.path} palette={palette} compact={compact} />
          {!compact && <div className="muted small">{current.purpose}</div>}
        </div>
      )}

      {bp.architecture.length > 0 && (
        <div className="bp-block">
          {!compact && <div className="section-title">Architecture</div>}
          <ArchitectureDiagram nodes={bp.architecture} compact={compact} />
        </div>
      )}

      {!compact && (
        <>
          {bp.style && (
            <div className="bp-block">
              <div className="section-title">Style</div>
              <div className="bp-style">
                {palette.map((c) => <span key={c} className="swatch" style={{ background: c }} title={c} />)}
                <span className="small">{bp.style.fonts}</span>
                <span className="small muted">{bp.style.mood}</span>
              </div>
            </div>
          )}
          {bp.techStack?.length ? (
            <div className="bp-block">
              <div className="section-title">Tech stack</div>
              <div className="chips">{bp.techStack.map((t) => <span key={t} className="chip tech">{t}</span>)}</div>
            </div>
          ) : null}
          {bp.buildSteps?.length ? (
            <div className="bp-block">
              <div className="section-title">Build plan</div>
              <ol className="bp-steps">{bp.buildSteps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            </div>
          ) : null}
          {bp.openQuestions?.length ? (
            <div className="bp-block">
              <div className="section-title">Open questions</div>
              <ul className="bp-steps">{bp.openQuestions.map((q, i) => <li key={i}>{q}</li>)}</ul>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function Wireframe({ sections, path, palette, compact }: { sections: BlueprintSection[]; path: string; palette: string[]; compact?: boolean }) {
  const [dark, accent, light] = [palette[0], palette[1] ?? palette[0], palette[2] ?? '#f8fafc'];
  return (
    <div className="wf" style={{ ['--wf-dark' as string]: dark, ['--wf-accent' as string]: accent, ['--wf-light' as string]: light }}>
      <div className="wf-chrome"><i /><i /><i /><span>{path || '/'}</span></div>
      <div className={`wf-page ${compact ? 'small' : ''}`}>
        {sections.map((s, i) => <WireSection key={i} s={s} showLabel={!compact} />)}
      </div>
    </div>
  );
}

function Bars({ n, w = '70%' }: { n: number; w?: string }) {
  return <>{Array.from({ length: n }, (_, i) => <div key={i} className="wf-bar" style={{ width: i === n - 1 ? '45%' : w }} />)}</>;
}

function WireSection({ s, showLabel }: { s: BlueprintSection; showLabel: boolean }) {
  let body: JSX.Element;
  switch (s.layout) {
    case 'nav':
      body = <div className="wf-nav"><div className="wf-logo" /><div className="wf-links"><i /><i /><i /></div><div className="wf-btn sm" /></div>;
      break;
    case 'hero':
      body = (
        <div className="wf-hero">
          <div className="wf-hero-text"><div className="wf-title" /><Bars n={2} /><div className="wf-btn" /></div>
          <div className="wf-img" />
        </div>
      );
      break;
    case 'features':
    case 'cards':
    case 'pricing':
    case 'testimonials':
      body = (
        <div className="wf-cards">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`wf-card ${s.layout === 'pricing' && i === 1 ? 'hl' : ''}`}>
              {s.layout === 'testimonials' ? <div className="wf-avatar" /> : <div className={s.layout === 'cards' ? 'wf-img sm' : 'wf-icon'} />}
              <Bars n={2} w="80%" />
              {s.layout === 'pricing' && <div className="wf-btn sm" />}
            </div>
          ))}
        </div>
      );
      break;
    case 'grid':
      body = <div className="wf-grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="wf-img sm" />)}</div>;
      break;
    case 'list':
    case 'table':
      body = <div className="wf-list">{[0, 1, 2, 3].map((i) => <div key={i} className="wf-row"><i /><div className="wf-bar" /><div className="wf-bar short" /></div>)}</div>;
      break;
    case 'media':
      body = <div className="wf-img wide" />;
      break;
    case 'form':
      body = <div className="wf-form"><div className="wf-input" /><div className="wf-input" /><div className="wf-input tall" /><div className="wf-btn" /></div>;
      break;
    case 'cta':
      body = <div className="wf-cta"><div className="wf-title" /><div className="wf-btn light" /></div>;
      break;
    case 'chat':
      body = (
        <div className="wf-chat">
          <div className="wf-msg left" /><div className="wf-msg right" /><div className="wf-msg left short" />
        </div>
      );
      break;
    case 'dashboard':
      body = (
        <div className="wf-dash">
          <div className="wf-side" />
          <div className="wf-dash-main"><div className="wf-cards">{[0, 1, 2].map((i) => <div key={i} className="wf-card stat" />)}</div><div className="wf-chart" /></div>
        </div>
      );
      break;
    case 'footer':
      body = <div className="wf-footer"><Bars n={3} w="30%" /></div>;
      break;
    default:
      body = <div className="wf-text"><Bars n={3} /></div>;
  }
  return (
    <div className={`wf-section ${s.layout}`} title={`${s.name}: ${s.content}`}>
      {body}
      {showLabel && <div className="wf-label"><b>{s.name}</b> · {s.content}</div>}
    </div>
  );
}

const TIER: Record<string, number> = { ui: 0, api: 1, service: 1, agent: 2, model: 3, tool: 3, data: 4, external: 4 };

/** Layered top-to-bottom diagram so it stays readable in narrow panels. */
function ArchitectureDiagram({ nodes, compact }: { nodes: BlueprintNode[]; compact?: boolean }) {
  const tiers = [...new Set(nodes.map((n) => TIER[n.kind] ?? 5))].sort((a, b) => a - b);
  const colW = 150;
  const rowH = 74;
  const nodeW = 132;
  const nodeH = 46;
  const maxCols = Math.max(1, ...tiers.map((t) => nodes.filter((n) => (TIER[n.kind] ?? 5) === t).length));
  const W = maxCols * colW + 10;
  const pos: Record<string, { x: number; y: number }> = {};
  tiers.forEach((tier, ri) => {
    const row = nodes.filter((n) => (TIER[n.kind] ?? 5) === tier);
    const offset = (W - row.length * colW) / 2;
    row.forEach((n, ci) => (pos[n.id] = { x: offset + ci * colW + 9, y: 10 + ri * rowH }));
  });
  const H = tiers.length * rowH;

  return (
    <svg className="arch" viewBox={`0 0 ${W} ${H}`} style={{ maxHeight: compact ? 300 : 520 }}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10z" fill="#a8a29e" />
        </marker>
      </defs>
      {nodes.flatMap((n) =>
        (n.connectsTo ?? []).filter((t) => pos[t] && pos[n.id]).map((t) => {
          const a = pos[n.id];
          const b = pos[t];
          const down = b.y > a.y;
          const sameRow = b.y === a.y;
          const x1 = a.x + nodeW / 2 + (sameRow ? (b.x > a.x ? nodeW / 2 : -nodeW / 2) : 0);
          const y1 = sameRow ? a.y + nodeH / 2 : down ? a.y + nodeH : a.y;
          const x2 = b.x + nodeW / 2 + (sameRow ? (b.x > a.x ? -nodeW / 2 : nodeW / 2) : 0);
          const y2 = sameRow ? b.y + nodeH / 2 : down ? b.y : b.y + nodeH;
          const my = (y1 + y2) / 2;
          return (
            <path key={`${n.id}-${t}`} d={sameRow ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`}
              stroke="#a8a29e" strokeWidth={1.4} fill="none" markerEnd="url(#arrow)" />
          );
        }),
      )}
      {nodes.map((n) => {
        const p = pos[n.id];
        if (!p) return null;
        return (
          <g key={n.id} transform={`translate(${p.x},${p.y})`}>
            <title>{n.description}</title>
            <rect width={nodeW} height={nodeH} rx={9} fill="#1c1410" stroke={KIND_COLOR[n.kind] ?? '#a8a29e'} strokeWidth={1.6} />
            <text x={10} y={18} className="arch-kind" fill={KIND_COLOR[n.kind] ?? '#a8a29e'}>{n.kind.toUpperCase()}</text>
            <text x={10} y={35} className="arch-name">{n.name.length > 18 ? `${n.name.slice(0, 17)}…` : n.name}</text>
          </g>
        );
      })}
    </svg>
  );
}
