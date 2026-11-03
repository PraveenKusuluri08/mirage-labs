import type { Agent, Mission, Team, TeamId } from '../types';
import { toolIcon } from '../layout';
import { Avatar } from './Character';
import { STATUS_LABEL } from './AgentPanel';
import { STATUS } from './MissionBoard';

interface Props {
  agents: Agent[];
  teams: Record<TeamId, Team>;
  activeMission: Mission | null;
  onSelect: (id: string) => void;
  onOpenMission: () => void;
  onOpen2D: () => void;
}

/** Lightweight live view of the office for phones, where the 2D/3D scenes are heavy. */
export function StatusList({ agents, teams, activeMission, onSelect, onOpenMission, onOpen2D }: Props) {
  const busy = agents.filter((a) => a.status !== 'idle');
  const idle = agents.filter((a) => a.status === 'idle');
  return (
    <div className="status-list">
      <button className="glass status-mission" onClick={onOpenMission}>
        <div className="section-title">Active mission</div>
        {activeMission ? (
          <>
            <span className={`status-pill ${activeMission.status}`}>{STATUS[activeMission.status]}</span>
            <div className="mission-prompt">{activeMission.prompt}</div>
          </>
        ) : (
          <div className="muted">Nothing running. Send Maya a mission from the Mission tab.</div>
        )}
      </button>

      <div className="section-title">{busy.length ? `Working now · ${busy.length}` : 'Everyone is free'}</div>
      {busy.map((a) => (
        <button key={a.id} className={`dir-row ${a.status}`} onClick={() => onSelect(a.id)}>
          <Avatar look={a.look} size={30} />
          <div className="dir-info">
            <div className="dir-name">{a.name} <span className="dir-role" style={{ color: teams[a.team].color }}>{teams[a.team].name}</span></div>
            <div className="dir-activity">{a.activityTool ? `${toolIcon(a.activityTool)} ` : ''}{a.activity || STATUS_LABEL[a.status]}</div>
          </div>
          <span className={`sdot ${a.status}`} />
        </button>
      ))}

      <div className="avatar-strip">
        {idle.map((a) => (
          <button key={a.id} className="avatar-btn" onClick={() => onSelect(a.id)} title={`${a.name} · ${a.role}`}>
            <Avatar look={a.look} size={34} />
            <span>{a.name}</span>
          </button>
        ))}
      </div>

      <button className="block" onClick={onOpen2D}>Open the 2D office</button>
    </div>
  );
}
