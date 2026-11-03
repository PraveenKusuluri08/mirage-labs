import type { Agent, Mission, ResultCard } from '../types';
import { Markdown } from './AgentPanel';
import { Avatar } from './Character';

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Older jobs and direct answers only have text. Pull the same pieces out of it so every job looks alike. */
export function cardFromText(text: string): ResultCard {
  const lines = text.split('\n');
  const section = (name: RegExp) => {
    const i = lines.findIndex((l) => name.test(l.trim()));
    if (i < 0) return '';
    const end = lines.findIndex((l, j) => j > i && /^(\*\*[^*]+\*\*:?|#{1,3} .+)$/.test(l.trim()));
    return lines.slice(i + 1, end === -1 ? undefined : end).join('\n').trim();
  };
  const answer = section(/^\*\*Answer\*\*|^#{1,3} Answer/i) || text;
  const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`#>]/g, '').trim();
  const first = answer.split('\n').map(plain).find((l) => l && !l.startsWith('-')) ?? plain(answer.split('\n')[0] ?? '');
  const headline = first.split(/(?<=[.!?])\s/)[0].slice(0, 200);
  const sources: ResultCard['sources'] = [];
  for (const [, title, url] of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    if (!sources.some((s) => s.url === url)) sources.push({ title, url, date: '' });
  }
  for (const [url] of text.matchAll(/(?<!\()https?:\/\/[^\s)>\]]+/g)) {
    if (!sources.some((s) => s.url === url)) sources.push({ title: host(url), url, date: '' });
  }
  const highlights = answer.split('\n')
    .filter((l) => /^\s*[-*•]\s+/.test(l))
    .slice(0, 6)
    .map((l) => {
      const raw = l.replace(/^\s*[-*•]\s+/, '');
      const bold = /^\*\*([^*]+?):?\*\*:?\s*(.*)$/.exec(raw);
      const title = plain(bold ? bold[1] : raw.split(/[:—–-]\s/)[0]).split(' ').slice(0, 6).join(' ');
      const detail = plain(bold ? bold[2] : raw).slice(0, 220);
      return { icon: '•', title: title === detail ? '' : title, detail, source: -1 };
    });
  const nextText = plain(section(/^\*\*What to do next\*\*/i));
  return {
    headline,
    verdict: 'ready',
    highlights,
    numbers: [],
    sources: sources.slice(0, 8),
    confidence: null,
    confidenceWhy: '',
    next: nextText && !/^Nothing else is needed/i.test(nextText) ? { label: 'Next', detail: nextText.slice(0, 200) } : null,
    people: [],
    answer,
  };
}

const CONF = { high: { bars: 3, word: 'Well backed' }, medium: { bars: 2, word: 'Mostly backed' }, low: { bars: 1, word: 'Not well backed' } } as const;

/** The answer at a glance: one line, the numbers, a few tiles, where it came from, and what to do next. */
export function ResultCardView({ mission, agents, onOpenBriefing, onOpenLine }: { mission: Mission; agents: Agent[]; onOpenBriefing: (m: Mission) => void; onOpenLine?: () => void }) {
  const card = mission.result ?? (mission.finalReport ? cardFromText(mission.finalReport) : null);
  if (!card) return null;
  const byName = (name: string) => agents.find((a) => a.name.toLowerCase() === name.toLowerCase());
  const conf = card.confidence ? CONF[card.confidence] : null;
  const shallow = mission.config?.preset === 'economy' && !mission.simulation && !mission.line;
  return (
    <div className={`rc rc-${card.verdict}`}>
      <div className="rc-headline">{card.headline}</div>

      {!!card.images?.length && (
        <div className="rc-images">
          {card.images.slice(0, 4).map((src) => <img key={src} src={src} alt="" loading="lazy" onClick={onOpenLine} />)}
          {card.images.length > 4 && <span className="rc-more-img">+{card.images.length - 4}</span>}
        </div>
      )}

      {card.numbers.length > 0 && (
        <div className="rc-numbers">
          {card.numbers.map((n, i) => (
            <div key={i} className="rc-num"><b>{n.value}</b><span>{n.label}</span></div>
          ))}
        </div>
      )}

      {card.highlights.length > 0 && (
        <div className="rc-tiles">
          {card.highlights.map((h, i) => {
            const src = h.source >= 0 ? card.sources[h.source] : null;
            return (
              <div key={i} className="rc-tile">
                <span className="rc-ic" aria-hidden="true">{h.icon}</span>
                <div className="rc-tw">
                  {h.title && <b>{h.title}</b>}
                  <span title={h.detail}>{h.detail}</span>
                </div>
                {src && <a className="rc-cite" href={src.url} target="_blank" rel="noreferrer noopener" title={src.title}>{h.source + 1}</a>}
              </div>
            );
          })}
        </div>
      )}

      {card.next && (
        <button className="rc-next" onClick={() => (mission.line && onOpenLine ? onOpenLine() : mission.finalReport ? onOpenBriefing(mission) : undefined)}>
          <span className="rc-next-ic" aria-hidden="true">→</span>
          <span className="rc-tw"><b>{card.next.label}</b><span>{card.next.detail}</span></span>
        </button>
      )}

      {(card.sources.length > 0 || conf) && (
        <div className="rc-trust">
          {conf && (
            <div className={`rc-conf ${card.confidence}`} title={card.confidenceWhy}>
              <span className="rc-bars">{[0, 1, 2].map((i) => <i key={i} className={i < conf.bars ? 'on' : ''} />)}</span>
              <span><b>{conf.word}</b>{card.confidenceWhy ? ` · ${card.confidenceWhy}` : ''}</span>
            </div>
          )}
          {card.sources.length > 0 && (
            <div className="rc-sources">
              {card.sources.map((s, i) => (
                <a key={s.url} className="rc-src" href={s.url} target="_blank" rel="noreferrer noopener" title={s.title}>
                  <span className="rc-src-n">{i + 1}</span>
                  <span className="rc-src-host">{host(s.url)}</span>
                  {s.date && <span className="rc-src-date">{s.date}</span>}
                </a>
              ))}
            </div>
          )}
          {!card.sources.length && !mission.line && <div className="rc-nosrc">No sources were given for this answer.</div>}
        </div>
      )}

      {card.people.length > 0 && (
        <div className="rc-people">
          <span className="rc-faces">
          {card.people.map((p, i) => {
            const a = byName(p.name);
            return (
              <span key={i} className="rc-person" title={`${p.name}: ${p.did}`}>
                {a ? <Avatar look={a.look} size={24} /> : <span className="rc-initial">{p.name[0]}</span>}
              </span>
            );
          })}
          </span>
          <span className="muted small">{card.people.length === 1 ? card.people[0].name : `${card.people.length} people`} worked on this</span>
        </div>
      )}

      {shallow && <div className="rc-tip">⚡ Made in Economy mode (fastest, lightest). For deeper research, switch to Balanced in ⚙ Settings.</div>}

      {card.answer && card.answer.trim() !== card.headline && (
        <details className="rc-more">
          <summary>Full answer</summary>
          <Markdown>{card.answer}</Markdown>
        </details>
      )}
    </div>
  );
}
