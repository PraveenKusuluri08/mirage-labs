import { useState, type ReactNode } from 'react';
import { api } from '../api';
import { AppLogo } from './AppLogo';

/**
 * Connecting an account with a token you paste: numbered steps that say where to get it, the
 * field, and a note on where it's kept. The server checks the token with the service before saving.
 */
export function ConnectToken({ id, name, steps, endpoint, onClose }: { id: string; name: string; steps: ReactNode[]; endpoint: string; onClose: () => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="gl-connect"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          await api.post(endpoint, { token });
          onClose();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="gl-connect-head">
        <AppLogo id={id} size={26} />
        <b>Connect {name}</b>
        <button type="button" className="link push" onClick={onClose}>Cancel</button>
      </div>
      <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <div className="gl-connect-row">
        <input type="password" autoComplete="off" spellCheck={false} placeholder="Paste the token" value={token} onChange={(e) => setToken(e.target.value)} autoFocus />
        <button type="submit" className="primary small-btn" disabled={busy || !token.trim()}>{busy ? 'Checking…' : 'Connect'}</button>
      </div>
      {error && <div className="error-box gl-error">{error}</div>}
      <span className="muted small">Kept in your Mac’s Keychain. Only used when you click to publish.</span>
    </form>
  );
}
