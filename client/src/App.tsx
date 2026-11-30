import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api, fmtBytes, useIsPhone, useOffice } from './api';
import type { Mission, OfficeState } from './types';
import { Office } from './components/Office';
import { AgentPanel, Markdown } from './components/AgentPanel';
import { MissionBoard, STATUS } from './components/MissionBoard';
import { CommandBar } from './components/CommandBar';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { BlueprintView } from './components/BlueprintView';
import { DataCenter } from './components/DataCenter';
import { FilesView } from './components/FilesView';
import { StatusList } from './components/StatusList';
import { ApprovalsPanel } from './components/ApprovalsPanel';
import { OfficeChat } from './components/OfficeChat';
import { Base } from './components/Base';
import { ConnectorsModal } from './components/ConnectorsModal';
import { SkillsModal } from './components/SkillsModal';
import { StudioModal } from './components/StudioModal';
import { EditionPicker } from './components/EditionPicker';
import { ActivityLog } from './components/ActivityLog';
import { CodeView } from './components/CodeView';
import { CareersView } from './components/CareersView';
import { SessionsView } from './components/SessionsView';
import { UsageModal, money } from './components/UsageModal';
import { LineView } from './components/LineView';

const Tower3D = lazy(() => import('./tower/Tower3D'));

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.2 7.2 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.48-.42h-3.84a.5.5 0 0 0-.48.42l-.36 2.54c-.59.22-1.14.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.64.22l2.39-.96c.49.4 1.04.72 1.63.94l.36 2.54c.06.24.27.42.48.42h3.84c.24 0 .44-.17.48-.42l.36-2.54c.59-.22 1.14-.54 1.63-.94l2.39.96c.23.09.51 0 .64-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z" />
    </svg>
  );
}

const webglAvailable = (() => {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
})();

type View = 'base' | '3d' | '2d' | 'files' | 'code' | 'line' | 'careers' | 'sessions';
type PhoneTab = 'office' | 'mission' | 'team' | 'files' | 'chat';

const stored = <T extends string>(key: string, allowed: T[], fallback: T): T => {
  const v = localStorage.getItem(key) as T | null;
  return v && allowed.includes(v) ? v : fallback;
};

export default function App() {
  const { state, logs, connected } = useOffice();
  const phone = useIsPhone();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [missionId, setMissionId] = useState<string | null>(null);
  // When a new job starts (from here, a playbook, a schedule or a phone), show it.
  const newestId = state?.missions[state.missions.length - 1]?.id ?? null;
  const seenNewest = useRef<string | null>(null);
  useEffect(() => {
    if (!newestId) return;
    if (seenNewest.current && seenNewest.current !== newestId) {
      setMissionId(newestId);
      // A job on a production line opens on its conveyor, so you can watch it move.
      if (state?.missions[state.missions.length - 1]?.line) setView('line');
    }
    seenNewest.current = newestId;
  }, [newestId]);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [showDataCenter, setShowDataCenter] = useState(false);
  const [blueprintFor, setBlueprintFor] = useState<string | null>(null);
  const [briefingFor, setBriefingFor] = useState<string | null>(null);
  const [night, setNight] = useState(() => localStorage.getItem('office.night') === '1');
  const [view, setView] = useState<View>(() => stored('office.view.v3', ['base', '3d', '2d', 'files', 'code', 'line', 'careers', 'sessions'], 'base'));
  const [leftOpen, setLeftOpen] = useState(() => localStorage.getItem('office.left') !== '0');
  const [rightOpen, setRightOpen] = useState(() => localStorage.getItem('office.right') !== '0');
  const [phoneTab, setPhoneTab] = useState<PhoneTab>('office');
  const [phoneOffice2D, setPhoneOffice2D] = useState(false);
  const [showApprovals, setShowApprovals] = useState(false);
  const [showOfficeChat, setShowOfficeChat] = useState(false);
  const [showConnectors, setShowConnectors] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [showStudio, setShowStudio] = useState(false);
  const [showActivity, setShowActivity] = useState(false);

  useEffect(() => localStorage.setItem('office.night', night ? '1' : '0'), [night]);
  useEffect(() => localStorage.setItem('office.view.v3', view), [view]);
  useEffect(() => localStorage.setItem('office.left', leftOpen ? '1' : '0'), [leftOpen]);
  useEffect(() => localStorage.setItem('office.right', rightOpen ? '1' : '0'), [rightOpen]);

  if (!state) {
    return <div className="loading">Connecting to the office… {connected ? '' : '(is the server running? `npm run dev`)'}</div>;
  }

  const { settings, accounts, viewer } = state;
  const edition = state.studio?.editions.find((e) => e.id === state.studio?.edition) ?? null;
  const assistant = state.assistant ?? { gmailAddress: '', gmailConnected: false, spendingCapUsd: 100, spentTodayUsd: 0, remainingUsd: 100, pending: [] };
  const pending = assistant.pending ?? [];
  const isMac = viewer.role === 'mac';
  const newestFirst = [...state.missions].reverse();
  const active = newestFirst.find((m) => !['done', 'failed', 'cancelled'].includes(m.status)) ?? null;
  const onTheBoard = active ?? newestFirst[0] ?? null;
  const held = isMac ? state.missions.filter((m) => m.status === 'awaiting_mac_approval') : [];
  const provider = settings.provider === 'chatgpt' ? 'chatgpt' : 'claude';
  const account = accounts.find((a) => a.id === settings.accountId && (a.provider ?? 'claude') === provider)
    ?? accounts.find((a) => (a.provider ?? 'claude') === provider);
  const signedIn = accounts.filter((a) => (a.provider ?? 'claude') === provider && a.status?.loggedIn);
  const limited = accounts.find((a) => a.limit && (settings.accountMode === 'rotate' || a.id === settings.accountId));
  const working = state.agents.filter((a) => a.status === 'working' || a.status === 'thinking').length;
  const bpMission: Mission | undefined = state.missions.find((m) => m.id === blueprintFor);
  const briefMission: Mission | undefined = state.missions.find((m) => m.id === briefingFor);
  const dev = state.agents.find((a) => a.id === 'dev');
  const openSettings = (tab: SettingsTab = 'models') => isMac && setSettingsTab(tab);
  const reviewHeld = (m: Mission) => {
    setMissionId(m.id);
    setRightOpen(true);
    setPhoneTab('mission');
  };

  const office2D = (
    <Office
      agents={state.agents}
      teams={state.teams}
      messages={state.messages}
      activeMission={onTheBoard}
      selectedId={selectedId}
      night={night}
      onToggleNight={() => setNight((n) => !n)}
      onSelect={(id) => { setSelectedId(id); if (id) setLeftOpen(true); }}
    />
  );

  const banners = (
    <>
      {held.map((m) => (
        <div key={m.id} className="banner info">
          📱 <b>{m.source}</b> sent a mission: “{m.prompt.slice(0, 80)}”
          <button className="small-btn" onClick={() => reviewHeld(m)}>Review</button>
        </div>
      ))}
      {pending.length > 0 && (
        <div className="banner info">
          {pending[0].kind === 'purchase' ? '🛒' : '✉️'} <b>{pending.length === 1 ? pending[0].title : `${pending.length} actions need your OK`}</b>
          {pending.length === 1 && pending[0].kind === 'purchase' && pending[0].amountUsd != null ? ` · $${pending[0].amountUsd.toFixed(2)}` : ''}
          <button className="small-btn" onClick={() => setShowApprovals(true)}>{isMac ? 'Review' : 'View'}</button>
        </div>
      )}
      {!settings.simulation && limited && (
        <div className="banner">{limited.label}: {limited.limit}. Add another account and turn on Rotate in Settings, or use Simulation until it resets.</div>
      )}
      {!settings.simulation && !limited && !account?.status?.loggedIn && settings.accountMode === 'single' && (
        <div className="banner">
          Your Claude account isn't signed in, so agents can't work yet.{' '}
          {isMac && <><button className="link" onClick={() => openSettings('accounts')}>Sign in</button> or turn on simulation mode.</>}
        </div>
      )}
    </>
  );

  const commandBar = (
    <CommandBar
      settings={settings}
      presets={state.presets}
      modelOptions={state.modelOptions}
      canSubmit={viewer.permissions.missions}
      heldForMac={!isMac && state.remote.requireMacApproval}
      onSubmitted={(m) => setMissionId(m.id)}
      playbooks={state.studio?.playbooks ?? []}
      edition={state.studio?.edition ?? null}
      repos={isMac ? state.repos ?? [] : []}
      lines={state.lines ?? []}
      onOpenStudio={isMac ? () => setShowStudio(true) : undefined}
    />
  );

  const board = (fixedTab?: 'mission' | 'chat') => (
    <MissionBoard
      missions={state.missions}
      tasks={state.tasks}
      messages={state.messages}
      agents={state.agents}
      teams={state.teams}
      missionId={missionId}
      canControl={viewer.permissions.missions}
      isMac={isMac}
      fixedTab={fixedTab}
      onPickMission={setMissionId}
      onSelectAgent={(id) => {
        setSelectedId(id);
        setLeftOpen(true);
        setPhoneTab('team');
      }}
      onOpenBlueprint={(m) => setBlueprintFor(m.id)}
      onOpenBriefing={(m) => setBriefingFor(m.id)}
      onCollapse={phone ? undefined : () => setRightOpen(false)}
      onOpenLine={() => setView('line')}
      deployHosts={state.deploy?.hosts ?? []}
    />
  );

  const agentPanel = (
    <AgentPanel
      agents={state.agents}
      teams={state.teams}
      tasks={state.tasks}
      messages={state.messages}
      logs={logs}
      conversations={state.conversations}
      canAsk={viewer.permissions.ask}
      selectedId={selectedId}
      onSelect={(id) => { setSelectedId(id); if (id) setLeftOpen(true); }}
      onCollapse={phone ? undefined : () => setLeftOpen(false)}
    />
  );

  const modals = (
    <>
      {settingsTab && isMac && (
        <SettingsModal
          settings={settings}
          accounts={accounts}
          presets={state.presets}
          modelOptions={state.modelOptions}
          modelTests={state.modelTests}
          teams={state.teams}
          workspaceDir={state.workspaceDir}
          remote={state.remote}
          assistant={assistant}
          harness={state.harness}
          initialTab={settingsTab}
          onClose={() => setSettingsTab(null)}
        />
      )}
      {showDataCenter && dev && (
        <DataCenter dev={dev} conversation={state.conversations.dev ?? []} canAsk={viewer.permissions.ask} onClose={() => setShowDataCenter(false)} />
      )}
      {briefMission?.finalReport && (
        <div className="modal-backdrop" onClick={() => setBriefingFor(null)}>
          <div className="modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Result</h2>
              <button className="link" onClick={() => setBriefingFor(null)}>Close ✕</button>
            </div>
            <div className="muted small">{briefMission.prompt}</div>
            <Markdown>{briefMission.finalReport}</Markdown>
          </div>
        </div>
      )}
      {showApprovals && (
        <ApprovalsPanel assistant={assistant} isMac={isMac} onClose={() => setShowApprovals(false)} />
      )}
      {isMac && state.studio && !state.studio.edition && <EditionPicker editions={state.studio.editions} />}
      {showActivity && isMac && (
        <ActivityLog items={state.activity ?? []} agents={state.agents} spentToday={state.spentTodayUsd ?? 0} onClose={() => setShowActivity(false)} />
      )}
      {showStudio && state.studio && isMac && (
        <StudioModal
          studio={state.studio}
          agents={state.agents}
          teams={state.teams}
          connectors={(state.connectors?.connected ?? []).filter((c) => c.enabled)}
          modelOptions={state.modelOptions}
          customModels={settings.customModels}
          onClose={() => setShowStudio(false)}
          onRan={(m) => { setMissionId(m.id); setShowStudio(false); setRightOpen(true); }}
        />
      )}
      {showUsage && isMac && <UsageModal agents={state.agents} limits={state.limits} onClose={() => setShowUsage(false)} />}
      {showSkills && state.skills && <SkillsModal skills={state.skills} canEdit={isMac} onClose={() => setShowSkills(false)} />}
      {showConnectors && state.connectors && (
        <ConnectorsModal connectors={state.connectors} canEdit={isMac} edition={state.studio?.edition ?? null} onClose={() => setShowConnectors(false)} />
      )}
      {showOfficeChat && (
        <OfficeChat
          messages={state.messages}
          agents={state.agents}
          missions={state.missions}
          gates={state.gates ?? []}
          talk={state.talk ?? null}
          room={state.room}
          onClose={() => setShowOfficeChat(false)}
        />
      )}
      {bpMission?.blueprint && (
        <div className="modal-backdrop" onClick={() => setBlueprintFor(null)}>
          <div className="modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Blueprint</h2>
              <button className="link" onClick={() => setBlueprintFor(null)}>Close ✕</button>
            </div>
            <BlueprintView bp={bpMission.blueprint} />
          </div>
        </div>
      )}
    </>
  );

  if (phone) {
    const tabs: [PhoneTab, string, string][] = [['office', '◉', 'Office'], ['mission', '◆', 'Mission'], ['team', '◎', 'Team'], ['files', '▤', 'Files'], ['chat', '✉', 'Chat']];
    return (
      <div className={`phone-app ${night ? 'is-night' : ''}`}>
        <header className="phone-top">
          <div className="brand"><span className="logo-mark">◆</span><span className="brand-name">{state.company.name}</span></div>
          <span className={`conn-dot ${connected ? 'ok' : 'bad'}`} title={connected ? 'Live' : 'Reconnecting'} />
          <button className="kpi-pill" onClick={() => setShowDataCenter(true)} title="Data Center">{fmtBytes(state.storage?.totalBytes ?? 0)}</button>
          <span className="kpi-pill">{working} busy</span>
          <button className="kpi-pill" onClick={() => setShowOfficeChat(true)} title="Office chat">Room</button>
          {pending.length > 0 && <button className="kpi-pill" onClick={() => setShowApprovals(true)}>{pending.length} OK?</button>}
          {isMac && <button className="icon-btn settings-btn" onClick={() => openSettings()} title="Settings" aria-label="Settings"><GearIcon /></button>}
        </header>
        <div className="phone-body">
          {banners}
          {phoneTab === 'office' && (phoneOffice2D ? (
            <div className="phone-office">
              <button className="link back" onClick={() => setPhoneOffice2D(false)}>← Live status</button>
              <div className="phone-office-stage">{office2D}</div>
            </div>
          ) : (
            <StatusList
              agents={state.agents}
              teams={state.teams}
              activeMission={active}
              onSelect={(id) => { setSelectedId(id); setPhoneTab('team'); }}
              onOpenMission={() => setPhoneTab('mission')}
              onOpen2D={() => setPhoneOffice2D(true)}
            />
          ))}
          {phoneTab === 'mission' && <div className="phone-mission">{commandBar}{board('mission')}</div>}
          {phoneTab === 'team' && (
            <div className="phone-team">
              {!selectedId && dev && <button className="dc-link glass" onClick={() => setShowDataCenter(true)}>🗄 Data Center · {fmtBytes(state.storage?.totalBytes ?? 0)} — ask {dev.name}</button>}
              {agentPanel}
            </div>
          )}
          {phoneTab === 'files' && <FilesView shares={state.remote.shares} viewer={viewer} activeMission={active} />}
          {phoneTab === 'chat' && board('chat')}
        </div>
        <nav className="phone-tabs">
          {tabs.map(([id, icon, label]) => (
            <button key={id} className={phoneTab === id ? 'on' : ''} onClick={() => setPhoneTab(id)}>
              <span className="tab-icon">{icon}</span>
              <span>{label}</span>
              {id === 'mission' && (held.length > 0 || ['awaiting_approval', 'awaiting_quote', 'over_cap', 'awaiting_loop_check'].includes(active?.status ?? '')) && <i className="badge" />}
            </button>
          ))}
        </nav>
        {modals}
      </div>
    );
  }

  return (
    <div className={`app ${night ? 'is-night' : ''} ${leftOpen ? '' : 'no-left'} ${rightOpen ? '' : 'no-right'}`}>
      <header>
        <div className="brand">
          <span className="logo-mark">◆</span>
          <span className="brand-name">{state.company.name}</span>
          {isMac && state.studio?.edition ? (
            <select className="edition-switch" value={state.studio.edition} title="What the office is set up for" onChange={(e) => api.post('/api/studio/edition', { edition: e.target.value }).catch(() => {})}>
              {state.studio.editions.map((e) => <option key={e.id} value={e.id}>{e.icon} {e.label}</option>)}
            </select>
          ) : edition && edition.id !== 'everything' ? <span className="edition-chip">{edition.icon} {edition.label}</span> : null}
          <span className={`conn-dot ${connected ? 'ok' : 'bad'}`} title={connected ? 'Live' : 'Reconnecting…'} />
        </div>
        <Kpis state={state} working={working} active={active} onMission={() => setRightOpen(true)} onDataCenter={() => setShowDataCenter(true)} />
        <div className="header-actions">
          {settings.simulation ? (
            <button className="tag sim" onClick={() => openSettings('office')} disabled={!isMac}>Simulation</button>
          ) : (
            <button className={`tag ${signedIn.length ? 'ok' : 'bad'}`} onClick={() => openSettings('accounts')} disabled={!isMac}>
              {settings.accountMode === 'rotate' ? `${signedIn.length} accounts` : account?.status?.loggedIn ? `${provider === 'chatgpt' ? 'ChatGPT' : 'Claude'} ✓` : 'Not signed in'}
            </button>
          )}
          {pending.length > 0 && (
            <button className="tag warn" onClick={() => setShowApprovals(true)} title="Personal assistant needs your OK">
              {pending[0].kind === 'purchase' ? '🛒' : '✉️'} {pending.length}
            </button>
          )}
          {state.remote.enabled && isMac && <button className="tag info" onClick={() => openSettings('remote')} title="Remote access is on">📱 {state.remote.devices?.length ?? 0}</button>}
          {isMac && <button className="tag studio-tag" onClick={() => setShowStudio(true)} title="Make the office yours: about you, playbooks, people, teams" aria-label="Studio">✦<span className="tag-text"> Studio</span></button>}
          {isMac && <button className="tag" onClick={() => setShowActivity(true)} title="Everything the office did and every approval" aria-label="Activity">🛡<span className="tag-text"> Activity</span></button>}
          {isMac && (
            <button className={`tag usage-tag ${state.limits?.fiveHour?.used != null && state.limits.fiveHour.used >= 0.9 ? 'hot' : ''}`} onClick={() => setShowUsage(true)} title="Money spent, your Claude plan limits, tokens and context window">
              {money(state.spentTodayUsd ?? 0)}<span className="tag-text"> today</span>{state.limits?.fiveHour?.used != null ? ` · 5h ${Math.round(state.limits.fiveHour.used * 100)}%` : ''}
            </button>
          )}
          <button className="tag" onClick={() => setShowSkills(true)} title="Expert know-how your agents load when a job needs it">✦ {state.skills?.skills.filter((s) => s.enabled).length ?? 0}<span className="tag-text"> skills</span></button>
          <button className="tag" onClick={() => setShowConnectors(true)} title="Apps your agents can use">🔌 {state.connectors?.connected.filter((c) => c.enabled).length ?? 0}<span className="tag-text"> connectors</span></button>
          <button className="tag" onClick={() => setShowOfficeChat(true)} title="Office chat" aria-label="Office chat">💬<span className="tag-text"> Office chat</span></button>
          <div className="seg">
            <button className={view === 'base' ? 'on' : ''} onClick={() => setView('base')}>Base</button>
            <button className={view === '3d' ? 'on' : ''} onClick={() => setView('3d')}>3D</button>
            <button className={view === '2d' ? 'on' : ''} onClick={() => setView('2d')}>2D</button>
            {(state.studio?.edition === 'marketing' || state.studio?.edition === 'everything' || state.missions.some((m) => m.line)) && <button className={view === 'line' ? 'on' : ''} onClick={() => setView('line')}>Line</button>}
            <button className={view === 'files' ? 'on' : ''} onClick={() => setView('files')}>Files</button>
            {isMac && <button className={view === 'sessions' ? 'on' : ''} onClick={() => setView('sessions')} title="Your Claude Code sessions from terminals">Sessions</button>}
            {isMac && state.careers?.found && <button className={view === 'careers' ? 'on' : ''} onClick={() => setView('careers')}>Careers</button>}
            {isMac && (state.studio?.edition === 'developer' || state.studio?.edition === 'everything' || (state.repos?.length ?? 0) > 0) && <button className={view === 'code' ? 'on' : ''} onClick={() => setView('code')}>Code</button>}
          </div>
          <button className="icon-btn ghost" onClick={() => setNight((n) => !n)} title="Toggle night mode">{night ? '☾' : '☀'}</button>
          {isMac && <button className="icon-btn settings-btn" onClick={() => openSettings()} title="Settings" aria-label="Settings"><GearIcon /></button>}
        </div>
      </header>

      {leftOpen && <aside className="left">{agentPanel}</aside>}

      <main>
        <div className="stage">
          {!leftOpen && <button className="edge-toggle left" onClick={() => setLeftOpen(true)} title="Show team">⟩</button>}
          {!rightOpen && <button className="edge-toggle right" onClick={() => setRightOpen(true)} title="Show mission">⟨</button>}
          {view === 'line' ? (
            <LineView missions={state.missions} agents={state.agents} missionId={missionId} onPickMission={setMissionId} images={state.images} instagram={state.social?.networks.find((n) => n.id === 'instagram')} hosts={state.deploy?.hosts ?? []} />
          ) : view === 'careers' && isMac && state.careers ? (
            <div className="stage-pane"><CareersView careers={state.careers} missions={state.missions} agents={state.agents} onOpenJob={(id) => { setMissionId(id); setRightOpen(true); }} spentToday={state.spentTodayUsd ?? 0} /></div>
          ) : view === 'code' && isMac ? (
            <CodeView repos={state.repos ?? []} missions={state.missions} missionId={missionId} onPickMission={setMissionId} />
          ) : view === 'sessions' && isMac ? (
            <SessionsView />
          ) : view === 'files' ? (
            <div className="stage-pane"><FilesView shares={state.remote.shares} viewer={viewer} activeMission={active} /></div>
          ) : view === 'base' ? (
            <Base
              agents={state.agents}
              teams={state.teams}
              messages={state.messages}
              tasks={state.tasks}
              logs={logs}
              conversations={state.conversations}
              missions={state.missions}
              activeMission={onTheBoard}
              callsToday={state.storage?.callsToday ?? 0}
              selectedId={selectedId}
              night={night}
              canAsk={viewer.permissions.ask}
              connectors={state.connectors?.connected ?? []}
              gates={state.gates ?? []}
              canDecide={isMac}
              onToggleNight={() => setNight((n) => !n)}
              onSelect={(id) => { setSelectedId(id); if (id) setLeftOpen(true); }}
              onOpenMission={() => setRightOpen(true)}
              onOpenConnectors={() => setShowConnectors(true)}
            />
          ) : view === '3d' && !webglAvailable ? (
            <div className="no-webgl">
              <b>Your browser has 3D graphics turned off</b>
              <p>In Chrome open <code>chrome://settings/system</code>, turn on “Use graphics acceleration when available” and relaunch. Until then you can use the 2D office.</p>
              <button className="primary" onClick={() => setView('2d')}>Use the 2D office</button>
            </div>
          ) : view === '3d' ? (
            <Suspense fallback={<div className="loading">Building the tower…</div>}>
              <Tower3D
                agents={state.agents}
                teams={state.teams}
                messages={state.messages}
                activeMission={onTheBoard}
                selectedId={selectedId}
                night={night}
                onToggleNight={() => setNight((n) => !n)}
                onSelect={(id) => { setSelectedId(id); if (id) setLeftOpen(true); }}
              />
            </Suspense>
          ) : office2D}
        </div>
        {banners}
        {commandBar}
      </main>

      {rightOpen && <aside className="right">{board()}</aside>}
      {modals}
    </div>
  );
}

function Kpis({ state, working, active, onMission, onDataCenter }: { state: OfficeState; working: number; active: Mission | null; onMission: () => void; onDataCenter: () => void }) {
  return (
    <div className="kpis">
      <div className="kpi">
        <span className="kpi-label">Agents busy</span>
        <span className="kpi-value">{working}<small>/{state.agents.length}</small></span>
      </div>
      <button className="kpi" onClick={onMission} title={active?.prompt}>
        <span className="kpi-label">Mission</span>
        <span className={`kpi-value status-text ${active?.status ?? 'idle'}`}>{active ? STATUS[active.status] : 'Idle'}</span>
      </button>
      <div className="kpi">
        <span className="kpi-label">Claude calls today</span>
        <span className="kpi-value">{state.storage?.callsToday ?? 0}{state.settings.simulation && <small> sim</small>}</span>
      </div>
      <button className="kpi" onClick={onDataCenter} title="Open the Data Center">
        <span className="kpi-label">Data center</span>
        <span className="kpi-value">{fmtBytes(state.storage?.totalBytes ?? 0)}<small> · {state.storage?.totalFiles ?? 0} files</small></span>
      </button>
    </div>
  );
}
