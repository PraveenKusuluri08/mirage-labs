import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, fmtBytes } from '../api';
import type { Device, FileAccess, RemoteState } from '../types';

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

function useCountdown(until?: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.round((until - now) / 1000)) : 0;
}

export function RemoteSettings({ remote, onError }: { remote: RemoteState; onError: (e: string | null) => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [shareName, setShareName] = useState('');
  const [sharePath, setSharePath] = useState('');
  const [shareMode, setShareMode] = useState<'read' | 'readwrite'>('read');
  const pairing = remote.pairing;
  const left = useCountdown(pairing?.expiresAt);

  useEffect(() => {
    if (!pairing?.url) return setQr(null);
    QRCode.toDataURL(pairing.url, { margin: 1, width: 220, color: { dark: '#0b1220', light: '#ffffff' } }).then(setQr, () => setQr(null));
  }, [pairing?.url]);

  const run = async (fn: () => Promise<unknown>) => {
    onError(null);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const setPerm = (d: Device, patch: Partial<Device['permissions']>) => run(() => api.post(`/api/devices/${d.id}`, patch));

  return (
    <section>
      <h3>Phone &amp; remote access</h3>
      <p className="hint">
        Open the office from your phone to send, approve and stop missions, ask agents and share files with this Mac. Off by default; when on, the
        server also listens on your network at port {remote.port}. Every phone has to be paired once with a code shown here.
      </p>
      <label className="check">
        <input type="checkbox" checked={remote.enabled} onChange={(e) => run(() => api.post('/api/remote', { enabled: e.target.checked }))} />
        <b>Allow paired devices on my network</b>
        {remote.enabled && <span className={`small ${remote.listening ? 'ok' : 'bad'}`}>{remote.listening ? '● listening' : remote.listenError ?? 'starting…'}</span>}
      </label>

      {remote.enabled && (
        <>
          <div className="addr-list">
            {remote.addresses?.length ? remote.addresses.map((a) => (
              <code key={a.address}>{a.url} <span className="muted">· {a.kind === 'tailscale' ? 'Tailscale (encrypted)' : `${a.iface} (Wi‑Fi/LAN, unencrypted)`}</span></code>
            )) : <span className="small muted">No network address found — is Wi‑Fi on?</span>}
          </div>

          <label className="check">
            <input type="checkbox" checked={remote.requireMacApproval} onChange={(e) => run(() => api.post('/api/remote', { requireMacApproval: e.target.checked }))} />
            Require approval on this Mac before running missions sent from a phone
          </label>

          <div className="pair-box">
            {pairing ? (
              <>
                {qr && <img src={qr} alt="Pairing QR code" width={160} height={160} />}
                <div className="pair-info">
                  <div className="muted small">Scan with the phone camera, or open the address and type the code</div>
                  <div className="pair-code">{pairing.code.slice(0, 3)} {pairing.code.slice(3)}</div>
                  {pairing.url && <code className="small">{pairing.url}</code>}
                  <div className="small muted">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} · single use{pairing.bad ? ` · ${pairing.bad} wrong tries` : ''}</div>
                  <div className="row">
                    <button onClick={() => run(() => api.post('/api/remote/pairing'))}>New code</button>
                    <button onClick={() => run(() => api.del('/api/remote/pairing'))}>Cancel</button>
                  </div>
                </div>
              </>
            ) : (
              <button className="primary" onClick={() => run(() => api.post('/api/remote/pairing'))}>Pair a device</button>
            )}
          </div>
        </>
      )}

      <div className="sub-title">Paired devices</div>
      {!remote.devices?.length && <div className="small muted">None yet.</div>}
      {remote.devices?.map((d) => (
        <div key={d.id} className="device">
          <div className="device-head">
            <b>{d.name}</b>
            <span className="small muted">last seen {ago(d.lastSeen)} · {d.lastIp?.replace('::ffff:', '')}</span>
            <button className="small-btn danger" onClick={() => confirm(`Revoke ${d.name}? It will have to pair again.`) && run(() => api.del(`/api/devices/${d.id}`))}>Revoke</button>
          </div>
          <div className="device-perms">
            <span className="tag">view</span>
            <label className="check"><input type="checkbox" checked={d.permissions.missions} onChange={(e) => setPerm(d, { missions: e.target.checked })} /> missions</label>
            <label className="check"><input type="checkbox" checked={d.permissions.ask} onChange={(e) => setPerm(d, { ask: e.target.checked })} /> ask agents</label>
            {remote.shares.map((s) => (
              <label key={s.id} className="check">
                {s.name}
                <select value={d.permissions.files[s.id] ?? 'none'} onChange={(e) => run(() => api.post(`/api/devices/${d.id}`, { files: { [s.id]: e.target.value as FileAccess } }))}>
                  <option value="none">no access</option>
                  <option value="read">read</option>
                  <option value="readwrite" disabled={s.mode !== 'readwrite'}>read &amp; write</option>
                </select>
              </label>
            ))}
          </div>
        </div>
      ))}

      <div className="sub-title">Shared folders</div>
      {remote.shares.map((s) => (
        <div key={s.id} className="share-row">
          <div className="share-info">
            <b>{s.name}</b>
            <code className="small">{s.path}</code>
          </div>
          <select value={s.mode} onChange={(e) => run(() => api.post(`/api/shares/${s.id}`, { mode: e.target.value }))}>
            <option value="read">read-only</option>
            <option value="readwrite">read &amp; write</option>
          </select>
          {!s.builtin && <button className="small-btn danger" onClick={() => run(() => api.del(`/api/shares/${s.id}`))}>Remove</button>}
        </div>
      ))}
      <div className="row">
        <input value={shareName} placeholder="Name" style={{ maxWidth: 150 }} onChange={(e) => setShareName(e.target.value)} />
        <input value={sharePath} placeholder="/Users/you/Documents/Project" onChange={(e) => setSharePath(e.target.value)} />
        <select value={shareMode} onChange={(e) => setShareMode(e.target.value as 'read' | 'readwrite')}>
          <option value="read">read-only</option>
          <option value="readwrite">read &amp; write</option>
        </select>
        <button disabled={!sharePath.trim()} onClick={() => run(async () => { await api.post('/api/shares', { name: shareName, path: sharePath.trim(), mode: shareMode }); setShareName(''); setSharePath(''); })}>Share</button>
      </div>
      <p className="hint">Your whole disk, home folder, <code>~/.ssh</code>, <code>~/Library/Keychains</code>, Claude credentials and the office's <code>data/</code> folder can never be shared.</p>

      {(remote.fileLog?.length ?? 0) > 0 && (
        <details className="sub">
          <summary>File activity</summary>
          <ul className="file-mini">
            {remote.fileLog!.slice(0, 20).map((e, i) => (
              <li key={i}><span className="truncate">{e.who} · {e.action} · {e.share}/{e.path}</span><span className="muted small">{e.size != null ? fmtBytes(e.size) + ' · ' : ''}{ago(e.t)}</span></li>
            ))}
          </ul>
        </details>
      )}

      <div className="callout">
        <b>Away from home?</b> Install <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> on this Mac and your phone, sign in to both,
        then open the Mac's Tailscale address (100.x.x.x, listed above once connected). Tailscale traffic is end-to-end encrypted. Plain Wi‑Fi/LAN HTTP is
        <b> not encrypted</b> — only use it on a network you trust. Don't forward this port on your router.
      </div>
    </section>
  );
}
