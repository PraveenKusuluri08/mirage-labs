import { useEffect, useState } from 'react';
import { api } from '../api';

interface Session { role: 'mac' | 'device' | 'none'; name?: string; remoteEnabled?: boolean }

const guessName = () => {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Macintosh/.test(ua)) return 'Mac browser';
  return 'My device';
};

/** Shown to devices that are not paired yet. Exchanges the one-time code from the Mac for a device cookie. */
export function PairPage() {
  const params = new URLSearchParams(location.search);
  const [code, setCode] = useState(params.get('code')?.replace(/\D/g, '').slice(0, 6) ?? '');
  const [name, setName] = useState(guessName);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch('/api/session', { credentials: 'same-origin' }).then((r) => r.json()).then(setSession, () => setSession({ role: 'none' }));
  }, []);

  const pair = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/pair', { code, name });
      setDone(true);
      history.replaceState(null, '', '/pair');
      setTimeout(() => location.assign('/'), 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const paired = session && session.role !== 'none';

  return (
    <div className="pair-page">
      <div className="pair-card glass">
        <div className="pair-brand"><span className="logo-mark">◆</span> Mirage Labs</div>
        <h1>Connect this device</h1>
        {paired ? (
          <>
            <p className="muted">{session.role === 'mac' ? 'You are on the Mac itself — no pairing needed.' : `This device is already paired as “${session.name}”.`}</p>
            <a className="btn primary block" href="/">Open the office</a>
          </>
        ) : done ? (
          <p className="ok">Paired! Opening the office…</p>
        ) : (
          <>
            <p className="muted">
              On your Mac, open <b>Settings → Phone &amp; remote access</b> and tap <b>Pair a device</b>. Scan the QR code, or type the 6‑digit code here.
            </p>
            {session?.remoteEnabled === false && <div className="error-box">Remote access is turned off on the Mac.</div>}
            <label className="field">
              <span>Pairing code</span>
              <input
                className="code-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                placeholder="000000"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </label>
            <label className="field">
              <span>Name this device</span>
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </label>
            <button className="primary block" disabled={busy || code.length !== 6 || !name.trim()} onClick={pair}>
              {busy ? 'Pairing…' : 'Pair device'}
            </button>
            {error && <div className="error-box">{error}</div>}
            <p className="hint">
              Codes expire after 5 minutes and work once. The Mac owner decides what this device may do and can revoke it at any time.
              On plain home Wi‑Fi this connection is not encrypted; use Tailscale for access from elsewhere.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
