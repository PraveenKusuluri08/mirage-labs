import { useState } from 'react';
import type { ActivityItem, Agent } from '../types';

const KIND: Record<string, { icon: string; label: string }> = {
  job: { icon: '▶', label: 'Jobs' },
  approval: { icon: '✋', label: 'Approvals' },
  connector: { icon: '🔌', label: 'Connected apps' },
  settings: { icon: '⚙', label: 'Settings' },
  studio: { icon: '✦', label: 'Studio' },
  room: { icon: '💬', label: 'Break room' },
  security: { icon: '🛡', label: 'Security' },
  code: { icon: '⎇', label: 'Code' },
};

/** Everything that reached outside the office or changed how it behaves, newest first. */
export function ActivityLog({ items, agents, spentToday, onClose }: { items: ActivityItem[]; agents: Agent[]; spentToday: number; onClose: () => void }) {
  const [kind, setKind] = useState<string>('all');
  const who = (id?: string) => (!id || id === 'you' ? 'You' : agents.find((a) => a.id === id)?.name ?? id);
  const shown = [...items].reverse().filter((i) => kind === 'all' || i.kind === kind);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide activity-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Activity</h2>
            <div className="muted small">Every job, approval, connected-app change and settings change. Saved on this Mac in data/activity.jsonl. About ${spentToday.toFixed(2)} of model use today.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        <div className="pick-row">
          <button className={`pick ${kind === 'all' ? 'on' : ''}`} onClick={() => setKind('all')}>All</button>
          {Object.entries(KIND).map(([k, v]) => (
            <button key={k} className={`pick ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{v.icon} {v.label}</button>
          ))}
        </div>
        <div className="activity-list">
          {!shown.length && <div className="muted small">Nothing here yet.</div>}
          {shown.map((i, n) => (
            <div key={`${i.t}-${n}`} className={`activity-row ${i.kind}`}>
              <span className="ac-icon">{KIND[i.kind]?.icon ?? '·'}</span>
              <div className="ac-main">
                <div className="ac-text">{i.text}</div>
                <div className="ac-meta">{new Date(i.t).toLocaleString()}{i.who ? ` · ${who(i.who)}` : ''}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
