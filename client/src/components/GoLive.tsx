import { useState } from 'react';
import { api } from '../api';
import type { DeployHost, Mission } from '../types';
import { AppLogo } from './AppLogo';
import { ConnectToken } from './ConnectToken';

const hostOf = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

function ago(t: number) {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

/**
 * The go-live card under a finished website or app: pick Vercel or Netlify, connect once, deploy,
 * and get the link. Saving the code to GitHub sits underneath. Nothing goes public until you click.
 */
export function GoLive({ mission, hosts, isMac }: { mission: Mission; hosts: DeployHost[]; isMac: boolean }) {
  const d = mission.deploy;
  const [connecting, setConnecting] = useState<DeployHost | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  if (!d?.project.kind) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const github = hosts.find((h) => h.id === 'github');
  const live = (Object.entries(d.sites) as [string, NonNullable<(typeof d.sites)['vercel']>][]).sort((a, b) => b[1].at - a[1].at);
  const working = Boolean(d.busy) || busy;
  const ready = Boolean(d.phone);
  const fails = d.report?.summary.fail ?? 0;
  const [firstLine, ...moreLines] = (d.error ?? '').split('\n');

  if (!d.project.ok) {
    return (
      <div className="golive off">
        <div className="gl-head">
          <span className="gl-icon">🚀</span>
          <div className="gl-words"><b>Not ready to go online yet</b><span>{d.project.reason}</span></div>
        </div>
      </div>
    );
  }

  return (
    <div className={`golive ${live.length ? 'is-live' : ''}`}>
      <div className="gl-head">
        <span className="gl-icon">{live.length ? '🌍' : '🚀'}</span>
        <div className="gl-words">
          <b>{live.length ? 'Your site is online' : 'Put it online?'}</b>
          <span>
            {d.project.label}
            {d.project.kind === 'app' ? ', built here first' : ''}. {live.length ? 'Deploy again after changes to update the same link.' : 'Pick where it lives. Nothing goes public until you click.'}
          </span>
        </div>
      </div>

      {live.map(([id, s]) => (
        <div key={id} className="gl-live">
          <AppLogo id={id} size={22} />
          <a href={s.url} target="_blank" rel="noreferrer" className="gl-link">{hostOf(s.url)}</a>
          <span className="muted small">{ago(s.at)}</span>
          <button className="small-btn push" onClick={() => navigator.clipboard?.writeText(s.url).then(() => { setCopied(id); setTimeout(() => setCopied(null), 1500); })}>{copied === id ? 'Copied' : 'Copy link'}</button>
          <a className="small-btn primary" href={s.url} target="_blank" rel="noreferrer">Open</a>
        </div>
      ))}

      {d.busy && (
        <div className="gl-busy" role="status">
          <span className="gl-spin" aria-hidden="true" />
          <span><b>{d.busy.what}</b> · {d.busy.step}…</span>
        </div>
      )}
      {(error || d.error) && (
        <div className="error-box gl-error">
          {error ?? firstLine}
          {!error && moreLines.length > 0 && (
            <details><summary>What went wrong</summary><pre>{moreLines.join('\n')}</pre></details>
          )}
        </div>
      )}

      {isMac && <PreLaunch mission={mission} working={working} act={act} />}

      <div className="gl-hosts">
        {hosts.filter((h) => h.kind === 'host').map((h) => {
          const site = d.sites[h.id as 'vercel' | 'netlify'];
          return (
            <div key={h.id} className={`gl-host ${site ? 'on' : ''}`}>
              <AppLogo id={h.id} size={34} />
              <div className="gl-host-words">
                <b>{h.name}</b>
                <span>{h.connected ? `Connected as ${h.account}` : `Free · yoursite.${h.domain}`}</span>
              </div>
              {isMac && (h.connected
                ? (
                  <button
                    className="primary small-btn"
                    disabled={working || !ready}
                    title={ready ? undefined : 'Test it and try it on a real phone first'}
                    onClick={() => {
                      if (fails && !window.confirm(`${fails} check${fails === 1 ? '' : 's'} failed. Put it online anyway?`)) return;
                      act(() => api.post(`/api/missions/${mission.id}/deploy`, { host: h.id, force: fails > 0 }));
                    }}
                  >
                    {!ready ? 'Test first' : fails ? 'Deploy anyway' : site ? 'Update' : 'Deploy'}
                  </button>
                )
                : <button className="small-btn" disabled={working} onClick={() => { setConnecting(h); }}>Connect</button>)}
            </div>
          );
        })}
      </div>

      {isMac && (
        <label className="gl-confirm gl-replay">
          <input type="checkbox" checked={mission.shareReplay !== false} disabled={working} onChange={(e) => act(() => api.post(`/api/missions/${mission.id}/replay-share`, { on: e.target.checked }))} />
          <span>Add the Office Replay and a small “Built by AI agents · watch how” badge to the site</span>
        </label>
      )}

      {github && (
        <div className="gl-code">
          <AppLogo id="github" size={28} />
          <div className="gl-host-words">
            <b>{d.code ? 'Code saved on GitHub' : 'Save the code to GitHub'}</b>
            {d.code
              ? <span><a href={d.code.url} target="_blank" rel="noreferrer">{d.code.repo}</a> · private · {ago(d.code.at)}</span>
              : <span>A private repo you own, so you or a developer can keep working on it.</span>}
          </div>
          {isMac && (github.connected
            ? <button className="small-btn" disabled={working} onClick={() => act(() => api.post(`/api/missions/${mission.id}/save-code`, {}))}>{d.code ? 'Commit changes' : 'Save'}</button>
            : <button className="small-btn" disabled={working} onClick={() => { setConnecting(github); }}>Connect</button>)}
        </div>
      )}

      {connecting && (
        <ConnectToken
          id={connecting.id}
          name={connecting.name}
          endpoint={`/api/deploy/hosts/${connecting.id}`}
          steps={[<><a href={connecting.tokenUrl} target="_blank" rel="noreferrer">Open {connecting.name} ↗</a> and sign in.</>, connecting.help]}
          onClose={() => setConnecting(null)}
        />
      )}
    </div>
  );
}

const ICON = { pass: '✓', warn: '!', fail: '✕' } as const;
const seconds = (ms?: number | null) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)}s`);

/**
 * Before it goes live: automatic checks for the dull things agents skip (forms, slow connections, links, tap
 * sizes), then a real phone. Deploy stays locked until both have happened for this version of the site.
 */
function PreLaunch({ mission, working, act }: { mission: Mission; working: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const d = mission.deploy!;
  const r = d.report;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const minutesLeft = d.preview ? Math.max(0, Math.round((d.preview.expiresAt - Date.now()) / 60000)) : 0;
  const shown = r ? (open ? r.checks : r.checks.filter((c) => c.status !== 'pass')) : [];
  return (
    <div className={`gl-test ${d.phone ? 'done' : ''}`}>
      <div className="gl-test-head">
        <b>Before it goes live</b>
        <span className="muted small">{d.phone ? 'Tested and tried on a phone' : 'Two things an AI reviewer can’t do for you'}</span>
        <button className="small-btn push" disabled={working} onClick={() => act(() => api.post(`/api/missions/${mission.id}/test-site`, {}))}>{r ? 'Test again' : 'Test the site'}</button>
      </div>
      {!r && !d.busy && <p className="gl-test-note">Checks the forms, how it loads on a slow connection, links, pictures and tap sizes in a real Chrome, looks for secret keys and plain-http links in the files, then gives you a link for your phone.</p>}

      {r && (
        <>
          <div className="gl-test-sum">
            <span className="ok">{r.summary.pass} passed</span>
            {r.summary.warn > 0 && <span className="warn">{r.summary.warn} to look at</span>}
            {r.summary.fail > 0 && <span className="bad">{r.summary.fail} failed</span>}
            <span className="muted">Slow connection: {seconds(r.metrics.slowLoadMs)}{r.metrics.bytes ? ` · ${r.metrics.bytes >= 1048576 ? `${(r.metrics.bytes / 1048576).toFixed(1)} MB` : `${Math.round(r.metrics.bytes / 1024)} KB`}` : ''}</span>
          </div>
          <ul className="gl-checks">
            {shown.map((c) => (
              <li key={c.id} className={c.status}><i aria-hidden="true">{ICON[c.status]}</i><span><b>{c.title}</b>{c.detail}</span></li>
            ))}
          </ul>
          <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Show only problems' : `Show all ${r.checks.length} checks`}</button>
        </>
      )}

      {r && d.preview && (
        <div className="gl-phone">
          {d.preview.qr && <img src={d.preview.qr} alt="QR code that opens the site on your phone" width={132} height={132} />}
          <div className="gl-phone-words">
            <b>Now open it on your phone</b>
            {d.preview.url ? (
              <>
                <span className="muted small">Scan the code, on the same wifi as this Mac. Or type <button className="link" onClick={() => navigator.clipboard?.writeText(d.preview!.url!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? 'copied' : d.preview.url}</button>. Link closes in {minutesLeft} min.</span>
                <ul className="gl-todo">
                  <li>Tap every button and menu</li>
                  <li>Fill in the form with the phone keyboard</li>
                  <li>Scroll to the very bottom</li>
                  <li>Switch off wifi once and reload, to feel a slow connection</li>
                </ul>
              </>
            ) : <span className="muted small">This Mac isn’t on a wifi network the phone can reach. Connect to wifi and test again.</span>}
            <label className="gl-confirm">
              <input type="checkbox" checked={Boolean(d.phone)} disabled={working || !d.preview.url} onChange={(e) => act(() => api.post(`/api/missions/${mission.id}/phone-checked`, { checked: e.target.checked }))} />
              <span>I tried it on a real phone and it works</span>
            </label>
          </div>
        </div>
      )}
      {r && !d.preview && <span className="muted small">The phone preview closed. Test again to get a new link.</span>}
    </div>
  );
}
