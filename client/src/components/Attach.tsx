import { useRef, useState } from 'react';
import { api } from '../api';

export interface Attached { id: string; name: string }

const ACCEPT = '.pdf,.txt,.md,.doc,.docx,.rtf,.csv,.json,application/pdf,text/plain';

/** Picks up to 3 documents and uploads them before the message is sent. */
export function useAttachments() {
  const [items, setItems] = useState<Attached[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    setBusy(true);
    try {
      const next = [...items];
      for (const file of Array.from(list)) {
        if (next.length >= 3) {
          setError('You can attach up to 3 documents.');
          break;
        }
        const saved = await api.upload<Attached>('/api/uploads', file);
        next.push({ id: saved.id, name: saved.name });
      }
      setItems(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return {
    items,
    busy,
    error,
    input,
    ids: items.map((f) => f.id),
    add,
    remove: (id: string) => setItems((list) => list.filter((f) => f.id !== id)),
    clear: () => setItems([]),
    setError,
  };
}

export function AttachButton({ input, busy, count, onPick }: { input: { current: HTMLInputElement | null }; busy: boolean; count: number; onPick: (list: FileList | null) => void }) {
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => onPick(e.target.files)} />
      <button type="button" className="small-btn attach-btn" disabled={busy || count >= 3} title="Attach a PDF, Word, or text file" onClick={() => input.current?.click()}>
        {busy ? '…' : 'Attach'}
      </button>
    </>
  );
}

export function AttachChips({ items, onRemove }: { items: Attached[]; onRemove: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="attach-list">
      {items.map((f) => (
        <span key={f.id} className="attach-chip">
          {f.name}
          <button type="button" onClick={() => onRemove(f.id)} title="Remove">✕</button>
        </span>
      ))}
    </div>
  );
}
