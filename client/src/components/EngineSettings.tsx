import { useState } from 'react';
import { api } from '../api';
import type { HarnessState, Settings } from '../types';

/** Who runs the Claude agents: Claude Code with your subscription, or the Mirage harness with an API key. */
export function EngineSettings({ settings, harness, onError }: { settings: Settings; harness?: HarnessState; onError: (msg: string | null) => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  const engine = settings.engine ?? 'cli';
  const hasKey = Boolean(harness?.hasKey);

  const run = async (what: string, fn: () => Promise<unknown>) => {
    onError(null);
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="engine">
      <h3>Who runs the agents</h3>
      <div className="engine-cards">
        <button className={`engine-card ${engine === 'cli' ? 'on' : ''}`} onClick={() => run('cli', () => api.post('/api/settings', { engine: 'cli' }))}>
          <b>Claude Code</b>
          <span>Each agent runs as a Claude Code session on this Mac, using the Claude subscription you signed in with under Accounts.</span>
          <small>No extra cost on top of your subscription · subscription usage limits apply · needed for the browser (Ava)</small>
        </button>
        <button className={`engine-card ${engine === 'harness' ? 'on' : ''}`} disabled={!hasKey} onClick={() => run('harness', () => api.post('/api/settings', { engine: 'harness' }))}>
          <b>Mirage harness</b>
          <span>Mirage Labs runs each agent itself on the Claude API: its own loop, tools, web search and your connected apps. Starts faster and runs anywhere, including a server.</span>
          <small>{hasKey ? 'Pay per use with your Claude API key · spending limits in Office still apply' : 'Add a Claude API key below to switch'}</small>
        </button>
      </div>

      <h3>Claude API key</h3>
      {hasKey ? (
        <div className="engine-key">
          <span className="engine-ok">✓ A key is saved{harness?.fromEnv ? ' (from ANTHROPIC_API_KEY)' : ' in this Mac’s Keychain'}</span>
          <button className="small-btn" disabled={busy !== null} onClick={() => run('test', async () => {
            const r = await api.post<{ ok: boolean; model: string; durationMs: number }>('/api/harness/test');
            setTested(r.ok ? `Works: ${r.model} answered in ${(r.durationMs / 1000).toFixed(1)}s` : 'The key worked, but the reply was unexpected');
          })}>{busy === 'test' ? 'Checking…' : 'Check it'}</button>
          {!harness?.fromEnv && <button className="small-btn danger" disabled={busy !== null} onClick={() => run('remove', () => api.post('/api/harness/key', { key: '' }))}>Remove</button>}
        </div>
      ) : (
        <div className="engine-key">
          <input type="password" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="primary small-btn" disabled={!key.trim() || busy !== null} onClick={() => run('save', async () => { await api.post('/api/harness/key', { key }); setKey(''); })}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      )}
      {tested && <div className="hint">{tested}</div>}
      <p className="hint">Get a key at <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer noopener">platform.claude.com → API keys</a>. It is stored in the Keychain and never shown again or sent to the app. The same models apply: Haiku, Sonnet and Opus follow your cost mode.</p>
    </section>
  );
}
