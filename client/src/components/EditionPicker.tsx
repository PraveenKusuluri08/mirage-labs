import { useState } from 'react';
import { api } from '../api';
import type { EditionInfo } from '../types';

const DETAIL: Record<string, string[]> = {
  marketing: ['Daily LinkedIn and Instagram playbooks', 'Brand kit and references from Drive', 'Posts wait for your approval'],
  assistant: ['Web research and Googling', 'Email and shopping, always with your OK', 'Job search and everyday web tasks'],
  developer: ['Plan, write and review code', 'Run tests and checks', 'You see every change before it is committed'],
  everything: ['All teams and playbooks', 'Mix any kind of work', 'Same approvals and limits'],
};

/** Cards to choose what the office is for. Used on first run and in the Studio. */
export function EditionCards({ editions, current, onPicked }: { editions: EditionInfo[]; current: string | null; onPicked?: (id: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api.post('/api/studio/edition', { edition: id });
      onPicked?.(id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const order = ['marketing', 'assistant', 'developer', 'everything'];
  return (
    <>
      <div className="edition-grid">
        {[...editions].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((e) => (
          <button key={e.id} className={`edition-card ${current === e.id ? 'on' : ''}`} disabled={Boolean(busy)} onClick={() => pick(e.id)}>
            <span className="ed-icon">{e.icon}</span>
            <b>{e.label}</b>
            <span className="ed-about">{e.about}</span>
            <ul>{(DETAIL[e.id] ?? []).map((d) => <li key={d}>{d}</li>)}</ul>
            <span className="ed-pick">{current === e.id ? 'Current' : busy === e.id ? 'Switching…' : 'Choose'}</span>
          </button>
        ))}
      </div>
      {error && <div className="error-box">{error}</div>}
    </>
  );
}

/** First run: the office asks what it is for before anything else. */
export function EditionPicker({ editions }: { editions: EditionInfo[] }) {
  return (
    <div className="modal-backdrop">
      <div className="modal wide edition-modal">
        <div className="modal-head">
          <div>
            <h2>What will you use the office for?</h2>
            <div className="muted small">This picks the teams, playbooks and apps that fit. You can switch any time in the Studio.</div>
          </div>
        </div>
        <EditionCards editions={editions} current={null} />
      </div>
    </div>
  );
}
