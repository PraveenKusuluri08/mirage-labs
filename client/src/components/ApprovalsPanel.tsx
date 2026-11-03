import { api } from '../api';
import type { AssistantAction, AssistantState } from '../types';

interface Props {
  assistant: AssistantState;
  isMac: boolean;
  onClose: () => void;
}

function dollars(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '';
  return `$${n.toFixed(2)}`;
}

export function ApprovalsPanel({ assistant, isMac, onClose }: Props) {
  const pending = assistant.pending ?? [];

  const act = async (id: string, action: 'approve' | 'decline') => {
    await api.post(`/api/assistant/actions/${id}`, { action });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Needs your OK</h2>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>
        <p className="hint">Mail is not sent and carts are not paid until you approve. Shopping shows the total first.</p>
        {!pending.length && <p className="muted">Nothing waiting.</p>}
        {pending.map((a) => (
          <ActionCard key={a.id} action={a} isMac={isMac} onAct={act} />
        ))}
        <p className="small muted">Today: {dollars(assistant.spentTodayUsd)} spent · {dollars(assistant.remainingUsd)} left of a {dollars(assistant.spendingCapUsd)} cap.</p>
      </div>
    </div>
  );
}

function ActionCard({ action, isMac, onAct }: { action: AssistantAction; isMac: boolean; onAct: (id: string, action: 'approve' | 'decline') => Promise<void> }) {
  const money = action.kind === 'purchase';
  const app = action.kind === 'connector_action';
  return (
    <div className={`approval-card ${money ? 'money' : ''}`}>
      <div className="approval-kicker">{money ? '🛒 Checkout' : app ? '🔌 Connected app wants to make a change' : '✉️ Send email'}</div>
      <b>{action.title}</b>
      {app ? (
        <>
          <p className="small muted">Nothing happens until you approve. Check exactly what it will send:</p>
          <pre className="approval-body">{JSON.stringify(action.details ?? {}, null, 2)}</pre>
        </>
      ) : money ? (
        <>
          <p>{action.items}</p>
          <p className="approval-total">{dollars(action.amountUsd)} <span className="muted">at {action.merchant}</span></p>
        </>
      ) : (
        <>
          <p className="small muted">To {action.to}</p>
          <p><b>{action.subject}</b></p>
          <pre className="approval-body">{action.body}</pre>
        </>
      )}
      {isMac ? (
        <div className="row">
          <button className="danger" onClick={() => onAct(action.id, 'decline')}>Decline</button>
          <button className="primary" onClick={() => onAct(action.id, 'approve')}>{money ? 'Approve this amount' : app ? 'Approve this change' : 'Approve send'}</button>
        </div>
      ) : (
        <p className="hint">Approve this on the Mac — phones cannot send mail or spend money.</p>
      )}
    </div>
  );
}
