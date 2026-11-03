import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { CatalogConnector, Connector, ConnectorsState } from '../types';
import { AppLogo } from './AppLogo';

interface Props {
  connectors: ConnectorsState;
  canEdit: boolean;
  edition?: string | null;
  onClose: () => void;
}

const CATEGORY_ORDER = ['Popular', 'Marketing & content', 'Work & projects', 'Developer', 'More'];

function stateOf(c: Connector): { word: string; tone: string } {
  switch (c.status.state) {
    case 'ok': return { word: c.enabled ? 'Connected' : 'Paused', tone: c.enabled ? 'ok' : 'off' };
    case 'testing': return { word: 'Checking…', tone: 'wait' };
    case 'signin': return { word: 'Sign in needed', tone: 'warn' };
    case 'error': return { word: 'Not working', tone: 'bad' };
    default: return { word: 'Checking…', tone: 'wait' };
  }
}

/**
 * Connect apps the way Claude does: pick an app, click Connect, sign in to it in a new window.
 * Apps that don't offer sign-in yet ask for one key, with a link to where to find it.
 */
export function ConnectorsModal({ connectors, canEdit, edition, onClose }: Props) {
  const { catalog, connected } = connectors;
  const [query, setQuery] = useState('');
  const [tokenFor, setTokenFor] = useState<CatalogConnector | null>(null);
  const [manage, setManage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ name: string; url: string } | null>(null);

  // The older way of adding the same app (Zapier by URL, Notion by secret) still counts as having it.
  const SAME: Record<string, string> = { 'zapier-oauth': 'zapier', notion: 'notion-token' };
  const mine = (catId: string) => connected.find((c) => c.catalogId === catId || c.catalogId === SAME[catId]);
  const connectWord = (cat: CatalogConnector) => (cat.auth === 'oauth' ? 'Connect'
    : cat.fields.every((f) => f.kind === 'path' && f.default) ? 'Connect'
      : cat.fields.some((f) => f.kind === 'path') ? 'Choose a folder' : 'Connect with a key');

  const call = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** Opens the window first, inside the click, so the browser doesn't block it; then points it at the app's sign-in page. */
  const signIn = async (name: string, start: () => Promise<{ url?: string }>) => {
    setError(null);
    setBlocked(null);
    const win = window.open('', 'office-signin', 'width=520,height=720');
    win?.document.write('<p style="font:15px system-ui;padding:24px">Opening the sign-in page…</p>');
    setBusy(name);
    try {
      const res = await start();
      if (!res.url) {
        win?.close();
        return;
      }
      if (win && !win.closed) win.location.href = res.url;
      else setBlocked({ name, url: res.url });
    } catch (e) {
      win?.close();
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'office-connected') setBlocked(null);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const connect = (cat: CatalogConnector) => {
    if (cat.auth === 'oauth') return signIn(cat.name, () => api.post<{ url?: string }>('/api/connectors', { catalogId: cat.id }));
    setTokenFor(cat);
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((c) => !c.advanced && (!q || `${c.name} ${c.description}`.toLowerCase().includes(q)));
  }, [catalog, query]);
  const groups = CATEGORY_ORDER.map((cat) => ({
    name: cat,
    apps: shown
      .filter((c) => (CATEGORY_ORDER.includes(c.category) ? c.category : 'More') === cat)
      .sort((a, b) => Number(Boolean(edition && b.for?.includes(edition))) - Number(Boolean(edition && a.for?.includes(edition)))),
  })).filter((g) => g.apps.length);
  const advanced = catalog.filter((c) => c.advanced);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide conn-modal apps" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Connect your apps</h2>
            <div className="muted small">Sign in once and your team can use the app. Anything that would change something waits for your OK.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        {error && <div className="error-box">{error}</div>}
        {blocked && (
          <div className="apps-blocked">
            Your browser blocked the sign-in window. <a href={blocked.url} target="_blank" rel="noreferrer noopener">Sign in to {blocked.name} →</a>
          </div>
        )}

        {connected.length > 0 && (
          <section className="apps-mine">
            <h3 className="conn-h">Your apps <span className="conn-count">{connected.length}</span></h3>
            <div className="apps-mine-list">
              {connected.map((c) => {
                const st = stateOf(c);
                const tools = c.status.tools ?? [];
                return (
                  <div key={c.id} className={`app-mine ${st.tone}`}>
                    <div className="app-mine-top">
                      <AppLogo id={c.catalogId} size={38} fallback={c} />
                      <div className="app-mine-words">
                        <b>{c.name}</b>
                        <span className={`app-state ${st.tone}`}>
                          <i />{st.word}{c.status.state === 'ok' && tools.length ? ` · ${tools.length} actions` : ''}{c.readOnly && c.status.state === 'ok' ? ' · look only' : ''}
                        </span>
                      </div>
                      {canEdit && c.status.state === 'signin' && (
                        <button className="primary small-btn" disabled={busy === c.name} onClick={() => signIn(c.name, () => api.post(`/api/connectors/${c.id}/signin`))}>{c.signedIn ? 'Reconnect' : 'Sign in'}</button>
                      )}
                      {canEdit && <button className="small-btn ghost" onClick={() => setManage(manage === c.id ? null : c.id)}>{manage === c.id ? 'Done' : 'Manage'}</button>}
                    </div>
                    {c.status.state === 'error' && c.status.error && <div className="app-err">{c.status.error}</div>}
                    {c.status.state === 'signin' && c.status.error && <div className="app-err warn">{c.status.error}</div>}
                    {manage === c.id && canEdit && (
                      <div className="app-manage">
                        <label className="app-switch">
                          <input type="checkbox" checked={c.enabled} onChange={(e) => call(() => api.post(`/api/connectors/${c.id}`, { enabled: e.target.checked }))} />
                          <span><b>Team can use it</b><small>Turn off to pause it without disconnecting.</small></span>
                        </label>
                        <label className="app-switch">
                          <input type="checkbox" checked={c.readOnly} onChange={(e) => call(() => api.post(`/api/connectors/${c.id}`, { readOnly: e.target.checked }))} />
                          <span><b>Look only</b><small>The team can read and search, but never change anything.</small></span>
                        </label>
                        {tools.length > 0 && (
                          <details className="app-tools">
                            <summary>What it can do ({tools.length})</summary>
                            <ul>{tools.map((t) => <li key={t.name} title={t.description}>{t.name.replace(/[_-]+/g, ' ')}</li>)}</ul>
                          </details>
                        )}
                        <div className="app-manage-row">
                          <button className="small-btn" disabled={c.status.state === 'testing'} onClick={() => call(() => api.post(`/api/connectors/${c.id}/test`))}>Check it again</button>
                          {c.auth === 'oauth' && <button className="small-btn" onClick={() => signIn(c.name, () => api.post(`/api/connectors/${c.id}/signin`))}>Sign in again</button>}
                          <button className="small-btn danger" onClick={() => confirm(`Disconnect ${c.name}? The team will no longer be able to use it.`) && call(() => api.del(`/api/connectors/${c.id}`))}>Disconnect</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {canEdit && (
          <>
            <label className="apps-search">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input type="search" placeholder={`Search ${catalog.filter((c) => !c.advanced).length} apps`} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            {groups.map((g) => (
              <section key={g.name}>
                <h3 className="conn-h">{g.name} <span className="conn-count">{g.apps.length}</span></h3>
                <div className="apps-grid">
                  {g.apps.map((cat) => {
                    const have = mine(cat.id);
                    return (
                      <div key={cat.id} className={`app-tile ${have ? 'have' : ''}`}>
                        <div className="app-tile-top">
                          <AppLogo id={cat.id} size={42} fallback={cat} />
                          <div className="app-tile-name">
                            <b>{cat.name}</b>
                            <span className="app-kind">
                              {cat.auth === 'oauth' ? 'Sign in' : cat.fields.some((f) => f.kind === 'path') ? 'Folder on this Mac' : 'API key'}
                              {!have && edition && cat.for?.includes(edition) && <span className="app-rec">For you</span>}
                            </span>
                          </div>
                        </div>
                        <p title={cat.description}>{cat.description}</p>
                        {have && <span className={`app-badge ${stateOf(have).tone}`}>{stateOf(have).tone === 'ok' ? '✓ ' : ''}{stateOf(have).word}</span>}
                        {!have && (
                          <button className="app-connect" disabled={busy === cat.name} onClick={() => connect(cat)}>
                            {busy === cat.name ? 'Opening…' : connectWord(cat)}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
            {!groups.length && <div className="muted small">No app matches “{query}”. Try the advanced options below to add any app by its link.</div>}

            <details className="apps-advanced">
              <summary>Advanced: add an app by link or command</summary>
              <div className="apps-grid">
                {advanced.map((cat) => (
                  <div key={cat.id} className="app-tile">
                    <div className="app-tile-top">
                      <AppLogo id={cat.id} size={42} fallback={cat} />
                      <div className="app-tile-name"><b>{cat.name}</b></div>
                    </div>
                    <p>{cat.description}</p>
                    <button className="app-connect" onClick={() => setTokenFor(cat)}>Set up</button>
                  </div>
                ))}
              </div>
            </details>
          </>
        )}

        {tokenFor && (
          <div className="apps-sheet" onClick={() => setTokenFor(null)}>
            <div className="apps-sheet-card" onClick={(e) => e.stopPropagation()}>
              <div className="app-tile-top">
                <AppLogo id={tokenFor.id} size={42} fallback={tokenFor} />
                <div className="app-tile-name"><b>Connect {tokenFor.name}</b></div>
              </div>
              <p className="muted small">{tokenFor.description}</p>
              {tokenFor.tokenHelp && <a className="app-help" href={tokenFor.tokenHelp} target="_blank" rel="noreferrer noopener">Where do I get this? ↗</a>}
              <KeyForm
                cat={tokenFor}
                onCancel={() => setTokenFor(null)}
                onSubmit={(values) => call(async () => {
                  const res = await api.post<{ id: string }>('/api/connectors', { catalogId: tokenFor.id, values });
                  setTokenFor(null);
                  // A link with no key: try signing in to it.
                  if (tokenFor.id === 'custom-remote' && !values.headers?.trim()) {
                    setTimeout(() => signIn(values.name || 'the app', () => api.post(`/api/connectors/${res.id}/signin`)), 0);
                  }
                })}
              />
              <div className="muted small">Saved in this Mac’s Keychain. Never shared with anyone.</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function KeyForm({ cat, onSubmit, onCancel }: { cat: CatalogConnector; onSubmit: (values: Record<string, string>) => Promise<void> | void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(cat.fields.map((f) => [f.key, f.default ?? ''])));
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="conn-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSubmit(values);
        } finally {
          setBusy(false);
        }
      }}
    >
      {cat.fields.map((f) => (
        <label key={f.key}>
          <span>{f.label}</span>
          {f.kind === 'secretLines' ? (
            <textarea rows={3} value={values[f.key]} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          ) : (
            <input type={f.kind === 'secret' ? 'password' : 'text'} value={values[f.key]} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
          )}
        </label>
      ))}
      <div className="conn-form-actions">
        <button type="button" className="small-btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary small" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
    </form>
  );
}
