import { useCallback, useEffect, useState } from 'react';
import { api, fmtBytes } from '../api';
import type { Agent, Conversation, DataCenterStats } from '../types';
import { prettyModel } from '../layout';
import { AskAgent } from './AskAgent';
import { ASK_SUGGESTIONS, fmtTime } from './AgentPanel';
import { Avatar } from './Character';

interface Props {
  dev: Agent;
  conversation: Conversation[];
  canAsk: boolean;
  onClose: () => void;
}

const folderLabel = (folder: string, prompt: string | null) => prompt ?? folder.replace(/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');

export function DataCenter({ dev, conversation, canAsk, onClose }: Props) {
  const [stats, setStats] = useState<DataCenterStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((fresh = false) => {
    api.get<DataCenterStats>(`/api/datacenter${fresh ? '?fresh=1' : ''}`).then(setStats, (e) => setError((e as Error).message));
  }, []);
  useEffect(() => {
    load(true);
    const t = setInterval(() => load(), 15000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (conversation[conversation.length - 1]?.status === 'done') load(true);
  }, [conversation, load]);

  const max = Math.max(1, ...(stats?.missions.map((m) => m.bytes) ?? [1]));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide dc" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Data Center</h2>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        {error && <div className="error-box">{error}</div>}
        <div className="dc-grid">
          <div className="dc-stats">
            <div className="kpi-cards">
              <div className="kpi-card"><b>{stats ? fmtBytes(stats.totalBytes) : '…'}</b><span>stored</span></div>
              <div className="kpi-card"><b>{stats?.totalFiles ?? '…'}</b><span>files</span></div>
              <div className="kpi-card"><b>{stats?.missionCount ?? '…'}</b><span>missions</span></div>
              <div className="kpi-card"><b>{stats?.claudeCalls.today ?? '…'}</b><span>calls today</span></div>
            </div>

            <div className="section-title">Storage by mission</div>
            <div className="dc-bars">
              {stats?.missions.slice(0, 10).map((m) => (
                <div key={m.folder} className="dc-bar" title={m.folder}>
                  <div className="dc-bar-label">
                    <span className="truncate">{folderLabel(m.folder, m.prompt)}</span>
                    <span className="muted small">{fmtBytes(m.bytes)} · {m.files} files</span>
                  </div>
                  <div className="dc-bar-track"><i style={{ width: `${Math.max(2, (m.bytes / max) * 100)}%` }} /></div>
                </div>
              ))}
              {stats && !stats.missions.length && <div className="empty">Nothing stored yet.</div>}
            </div>

            <div className="dc-cols">
              <div>
                <div className="section-title">Recent files</div>
                <ul className="file-mini">
                  {stats?.recentFiles.map((f) => (
                    <li key={f.path} title={f.path}><span className="truncate">{f.path.split('/').slice(-1)[0]}</span><span className="muted small">{fmtTime(f.modified)}</span></li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="section-title">Largest files</div>
                <ul className="file-mini">
                  {stats?.largestFiles.map((f) => (
                    <li key={f.path} title={f.path}><span className="truncate">{f.path.split('/').slice(-1)[0]}</span><span className="muted small">{fmtBytes(f.bytes)}</span></li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="section-title">Claude usage</div>
            <div className="dc-usage">
              <span>{stats?.claudeCalls.total ?? 0} calls total</span>
              <span>{stats?.tasks.done ?? 0} tasks done</span>
              <span>{stats?.tasks.failed ?? 0} failed</span>
              <span>{stats?.tasks.chats ?? 0} chats</span>
              {stats && stats.claudeCalls.simulated > 0 && <span className="muted">{stats.claudeCalls.simulated} simulated</span>}
            </div>
            <div className="model-list">
              {stats?.models.map((m) => <span key={m.model} className="tag">{prettyModel(m.model)} · {m.calls}</span>)}
            </div>
          </div>

          <div className="dc-ask">
            <div className="dc-ask-head">
              <Avatar look={dev.look} size={40} />
              <div>
                <b>Ask {dev.name}</b>
                <div className="muted small">{dev.role} · can look inside mission folders (read-only)</div>
              </div>
              <span className={`sdot ${dev.status}`} />
            </div>
            <AskAgent agent={dev} conversation={conversation} canAsk={canAsk} suggestions={ASK_SUGGESTIONS.dev} tall />
          </div>
        </div>
      </div>
    </div>
  );
}
