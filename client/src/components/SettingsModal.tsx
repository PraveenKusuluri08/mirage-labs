import { useState } from 'react';
import { api } from '../api';
import type { Account, AssistantState, HarnessState, ModelOption, ModelTest, Preset, RemoteState, Settings, Team, TeamId } from '../types';
import { EngineSettings } from './EngineSettings';
import { prettyModel } from '../layout';
import { ModelSelect } from './ModelSelect';
import { RemoteSettings } from './RemoteSettings';

export type SettingsTab = 'models' | 'engine' | 'accounts' | 'office' | 'assistant' | 'remote';

interface Props {
  settings: Settings;
  accounts: Account[];
  presets: Record<string, Preset>;
  modelOptions: ModelOption[];
  modelTests: Record<string, ModelTest>;
  teams: Record<TeamId, Team>;
  workspaceDir: string;
  remote: RemoteState;
  assistant: AssistantState;
  harness?: HarnessState;
  initialTab?: SettingsTab;
  onClose: () => void;
}

const WORK_TEAMS: TeamId[] = ['research', 'design', 'execution', 'quality', 'docs', 'assistant'];
const TABS: [SettingsTab, string][] = [['models', 'Cost & models'], ['engine', 'Engine'], ['accounts', 'Accounts'], ['office', 'Office'], ['assistant', 'Personal assistant'], ['remote', 'Phone & remote access']];

export function SettingsModal({ settings, accounts, presets, modelOptions, modelTests, teams, workspaceDir, remote, assistant, harness, initialTab = 'models', onClose }: Props) {
  const [label, setLabel] = useState('');
  const [addProvider, setAddProvider] = useState<'claude' | 'chatgpt'>(settings.provider === 'chatgpt' ? 'chatgpt' : 'claude');
  const [customModel, setCustomModel] = useState('');
  const [gmail, setGmail] = useState(assistant.gmailAddress);
  const [appPassword, setAppPassword] = useState('');
  const [cap, setCap] = useState(String(assistant.spendingCapUsd));
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const preset = presets[settings.preset];

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const save = (patch: Partial<Settings>) => run(() => api.post('/api/settings', patch));
  const allModels = [...modelOptions.map((m) => m.id), ...settings.customModels];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Company settings</h2>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        <div className="tabs">
          {TABS.map(([id, name]) => <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{name}</button>)}
        </div>
        {error && <div className="error-box">{error}</div>}

        {tab === 'remote' && <RemoteSettings remote={remote} onError={setError} />}
        {tab === 'engine' && <EngineSettings settings={settings} harness={harness} onError={setError} />}

        {tab === 'models' && <section>
          <h3>Cost mode</h3>
          <div className="preset-cards">
            {Object.entries(presets).map(([id, p]) => (
              <button key={id} className={`preset-card ${settings.preset === id ? 'on' : ''}`} onClick={() => save({ preset: id })}>
                <b>{p.label}</b>
                <span className="small muted">{p.description}</span>
                <span className="small">plan: {p.planningModel} · work: {p.workerModel} · effort: {p.effort}</span>
              </button>
            ))}
          </div>
          <p className="hint">Leave a model on "Preset" to follow the cost mode, or pick one to override it. Every mission keeps the models it started with.</p>
          <div className="grid2">
            <label>Planning & manager model
              <ModelSelect value={settings.planningModel} onChange={(v) => save({ planningModel: v })} options={modelOptions} custom={settings.customModels} autoLabel={`Preset (${preset?.planningModel})`} />
            </label>
            <label>Worker model
              <ModelSelect value={settings.workerModel} onChange={(v) => save({ workerModel: v })} options={modelOptions} custom={settings.customModels} autoLabel={`Preset (${preset?.workerModel})`} />
            </label>
            <label>Effort
              <select value={settings.effort} onChange={(e) => save({ effort: e.target.value })}>
                <option value="">Preset ({preset?.effort})</option>
                <option value="low">Low — fastest</option>
                <option value="medium">Medium</option>
                <option value="high">High — most thorough</option>
              </select>
            </label>
          </div>
          <details className="sub">
            <summary>Per-team models</summary>
            <div className="grid2">
              {WORK_TEAMS.map((t) => (
                <label key={t} style={{ color: teams[t].color }}>{teams[t].name}
                  <ModelSelect value={settings.teamModels[t] ?? ''} onChange={(v) => save({ teamModels: { ...settings.teamModels, [t]: v } })} options={modelOptions} custom={settings.customModels} autoLabel="Same as worker" />
                </label>
              ))}
            </div>
          </details>
          <details className="sub">
            <summary>Custom models & model tests</summary>
            <p className="hint">{settings.provider === 'chatgpt' ? 'Add any model name the Codex CLI accepts. "Test" makes one tiny call to check your ChatGPT plan can use it.' : 'Add any model name the Claude Code CLI accepts (e.g. a full id like claude-sonnet-5-5). "Test" makes one tiny call to check your plan can use it.'}</p>
            <div className="row">
              <input value={customModel} placeholder="Custom model name" onChange={(e) => setCustomModel(e.target.value)} />
              <button disabled={!customModel.trim()} onClick={() => { save({ customModels: [...settings.customModels, customModel.trim()] }); setCustomModel(''); }}>Add</button>
            </div>
            <div className="model-tests">
              {allModels.map((m) => {
                const t = modelTests[m];
                const custom = settings.customModels.includes(m);
                return (
                  <div key={m} className="model-test">
                    <code>{m}</code>
                    <span className={`small ${t?.status === 'ok' ? 'ok' : t?.status === 'error' ? 'bad' : 'muted'}`}>
                      {!t ? 'not tested' : t.status === 'running' ? 'testing…' : t.status === 'ok' ? `✓ works → ${prettyModel(t.resolved)} (${((t.durationMs ?? 0) / 1000).toFixed(1)}s)` : `✗ ${t.error?.slice(0, 120)}`}
                    </span>
                    <button className="small-btn" disabled={settings.simulation || t?.status === 'running'} title={settings.simulation ? 'Turn off simulation to test' : 'One tiny call'} onClick={() => run(() => api.post('/api/models/test', { model: m }))}>Test</button>
                    {custom && <button className="small-btn danger" onClick={() => save({ customModels: settings.customModels.filter((x) => x !== m) })}>✕</button>}
                  </div>
                );
              })}
            </div>
          </details>
        </section>}

        {tab === 'accounts' && <section>
          <h3>Who runs the office</h3>
          <div className="seg">
            <button className={settings.provider !== 'chatgpt' ? 'on' : ''} onClick={() => save({ provider: 'claude' })}>Claude subscription</button>
            <button className={settings.provider === 'chatgpt' ? 'on' : ''} onClick={() => save({ provider: 'chatgpt' })}>ChatGPT subscription</button>
          </div>
          <p className="hint">
            {settings.provider === 'chatgpt'
              ? 'Agents run through the Codex CLI on this Mac, signed in with ChatGPT (Plus, Pro, Business, or Enterprise). API keys are ignored. Install Codex with npm i -g @openai/codex, then sign in on the ChatGPT account below. Browser checkout still needs the Claude engine.'
              : 'Agents run through the Claude Code CLI on this Mac, so they use your Claude subscription. Add more accounts to sign in other subscriptions, then either pick one or rotate. When an account hits its usage limit, rotation moves on to the next one automatically.'}
          </p>
          {accounts.map((a) => (
            <div key={a.id} className={`account ${settings.accountId === a.id ? 'on' : ''}`}>
              <div className="account-row">
                <input type="radio" checked={settings.accountId === a.id} onChange={() => save({ accountId: a.id, provider: a.provider === 'chatgpt' ? 'chatgpt' : 'claude' })} />
                <div className="account-info">
                  <b>{a.label}</b> <span className="tag">{a.provider === 'chatgpt' ? 'ChatGPT' : 'Claude'}</span>
                  <div className="small muted">
                    {a.status == null ? 'Checking…' : a.status.loggedIn ? `✅ Signed in${a.status.email ? ` as ${a.status.email}` : ''}${a.status.subscription ? ` · ${a.status.subscription}` : ''}` : `⚠️ Not signed in${a.status.error ? ` — ${a.status.error}` : ''}`}
                  </div>
                  {a.limit && <div className="small bad">⏳ {a.limit}</div>}
                </div>
                <button onClick={() => run(() => api.post(`/api/accounts/${a.id}/refresh`))}>Refresh</button>
                <button className="primary" onClick={() => run(() => api.post(`/api/accounts/${a.id}/login`))}>Sign in</button>
                {a.id !== 'default' && a.id !== 'chatgpt' && <button className="danger" onClick={() => run(() => api.del(`/api/accounts/${a.id}`))}>Remove</button>}
              </div>
              {a.login && <LoginConsole account={a} onError={setError} />}
              <div className="small muted">Or from a terminal: <code>{a.loginCommand}</code></div>
            </div>
          ))}
          <div className="row">
            <input value={label} placeholder="Name for another account" onChange={(e) => setLabel(e.target.value)} />
            <select value={addProvider} onChange={(e) => setAddProvider(e.target.value as 'claude' | 'chatgpt')}>
              <option value="claude">Claude</option>
              <option value="chatgpt">ChatGPT</option>
            </select>
            <button disabled={!label.trim()} onClick={() => run(async () => { await api.post('/api/accounts', { label, provider: addProvider }); setLabel(''); })}>Add account</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={settings.accountMode === 'rotate'} onChange={(e) => save({ accountMode: e.target.checked ? 'rotate' : 'single' })} />
            Rotate tasks across signed-in accounts for the selected engine (and skip accounts that hit their limit)
          </label>
        </section>}

        {tab === 'office' && <section>
          <h3>How the office works</h3>
          <label className="check">
            <input type="checkbox" checked={settings.simulation} onChange={(e) => save({ simulation: e.target.checked })} />
            Simulation mode — agents act out the work without calling Claude (free)
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.approveBlueprints} onChange={(e) => save({ approveBlueprints: e.target.checked })} />
            Show me the design blueprint (screens / architecture) and wait for my approval before building
          </label>
          <label className="check inline">
            Agents working at once
            <input type="number" min={1} max={10} value={settings.maxConcurrent} onChange={(e) => save({ maxConcurrent: Number(e.target.value) })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.allowBash} onChange={(e) => save({ allowBash: e.target.checked })} />
            Let Execution and QA run shell commands (Bash) in the mission workspace
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.restrictFiles} onChange={(e) => save({ restrictFiles: e.target.checked })} />
            Confine file tools to the mission workspace
          </label>
          <h3>What the team may do without asking</h3>
          <p className="hint">Sending email, posting, buying and pushing code always ask you first, whatever you choose here.</p>
          {([['web', 'Search the web and read web pages'], ['files', 'Read and write files in the job’s own folder'], ['browser', 'Use the Chrome browser (shopping, signed-in sites)']] as const).map(([k, label]) => (
            <label key={k} className="check inline trust-row">
              {label}
              <select value={settings.trust?.[k] ?? (k === 'browser' ? 'ask' : 'always')} onChange={(e) => save({ trust: { ...(settings.trust ?? { web: 'always', files: 'always', browser: 'ask' }), [k]: e.target.value } as Settings['trust'] })}>
                <option value="always">Always allow</option>
                <option value="ask">Ask me each job</option>
              </select>
            </label>
          ))}
          <label className="check">
            <input type="checkbox" checked={settings.notify !== false} onChange={(e) => save({ notify: e.target.checked })} />
            Mac notifications when something needs me or a job finishes
          </label>
          <h3>Spending limits</h3>
          <p className="hint">Estimated model cost, from what each call reports. Work stops with a clear message when a limit is reached. 0 means no limit.</p>
          <label className="check inline">
            Per day, $
            <input type="number" min={0} step={1} defaultValue={settings.dailyBudgetUsd ?? 0} onBlur={(e) => save({ dailyBudgetUsd: Number(e.target.value) })} />
          </label>
          <label className="check inline">
            Per job, $
            <input type="number" min={0} step={0.5} defaultValue={settings.jobBudgetUsd ?? 0} onBlur={(e) => save({ jobBudgetUsd: Number(e.target.value) })} />
          </label>
          <h3>Price before work</h3>
          <p className="hint">Once Maya has a plan, every job gets a price and a cap it can’t pass without asking you. Above this amount, the job also waits for your OK before anyone starts. 0 means never wait.</p>
          <label className="check inline">
            Ask me first when a job is quoted over $
            <input type="number" min={0} step={0.5} defaultValue={settings.quoteAskAboveUsd ?? 1} onBlur={(e) => save({ quoteAskAboveUsd: Number(e.target.value) })} />
          </label>
          <p className="hint mono">Workspace: {workspaceDir}</p>
        </section>}

        {tab === 'assistant' && <section>
          <h3>Personal assistant</h3>
          <p className="hint">Nora, Leo and Ava handle your life admin. They can read Gmail and fill shopping carts, but <b>every send and every checkout waits for you</b>. Passwords stay in the Mac Keychain; they are never written to disk or shown to agents.</p>
          <h3>Gmail</h3>
          <p className="hint">Use a Google <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">app password</a> (2-step verification must be on). Full Google account passwords are not accepted.</p>
          <div className="row">
            <input value={gmail} placeholder="you@gmail.com" autoComplete="username" onChange={(e) => setGmail(e.target.value)} />
          </div>
          <div className="row">
            <input type="password" value={appPassword} placeholder="16-character app password" autoComplete="new-password" onChange={(e) => setAppPassword(e.target.value)} />
            <button className="primary" disabled={!gmail.trim() || !appPassword.trim()} onClick={() => run(async () => {
              await api.post('/api/assistant/gmail', { email: gmail, appPassword });
              setAppPassword('');
            })}>Save to Keychain</button>
          </div>
          <p className="small">{assistant.gmailAddress ? (assistant.gmailConnected ? `Connected as ${assistant.gmailAddress}` : `Listed as ${assistant.gmailAddress} — reconnect if Keychain was reset`) : 'Not connected'}</p>
          {assistant.gmailAddress && <button className="danger" onClick={() => run(() => api.del('/api/assistant/gmail'))}>Disconnect Gmail</button>}
          <h3>Daily spending cap</h3>
          <p className="hint">Ava will refuse checkout if the cart is over what is left today. Default $100. Nothing is paid until you approve the amount.</p>
          <label className="check inline">
            Cap (USD / day)
            <input type="number" min={0} max={5000} step={1} value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
          <button onClick={() => run(() => api.post('/api/assistant/spend', { spendingCapUsd: Number(cap) }))}>Save cap</button>
          <p className="small muted">Spent today: ${assistant.spentTodayUsd.toFixed(2)} · remaining ${assistant.remainingUsd.toFixed(2)}</p>
        </section>}
      </div>
    </div>
  );
}

function LoginConsole({ account, onError }: { account: Account; onError: (e: string) => void }) {
  const [code, setCode] = useState('');
  const output = account.login?.output ?? '';
  const urls = output.match(/https?:\/\/\S+/g) ?? [];
  return (
    <div className="login-console">
      {urls.length > 0 && (
        <a className="primary-link" href={urls[urls.length - 1]} target="_blank" rel="noreferrer">Open the Claude sign-in page ↗</a>
      )}
      <pre>{output || 'Starting login…'}</pre>
      {account.login?.running && (
        <div className="row">
          <input value={code} placeholder="Paste the code from the browser here if asked" onChange={(e) => setCode(e.target.value)} />
          <button onClick={() => api.post(`/api/accounts/${account.id}/login-input`, { text: code }).then(() => setCode(''), (e) => onError((e as Error).message))}>
            Submit code
          </button>
        </div>
      )}
    </div>
  );
}
