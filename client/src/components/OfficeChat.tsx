import { useEffect, useRef, useState } from 'react';
import type { Agent, Message, Mission, OfficeGate } from '../types';
import { api } from '../api';
import { Avatar } from './Character';

const ROOM = new Set(['chat', 'debate', 'proposal', 'hire', 'note', 'talk']);
const ROUNDS = [1, 2, 3, 4];

function ProposalCard({ msg, onError }: { msg: Message; onError: (s: string | null) => void }) {
  const [draft, setDraft] = useState(msg.proposalPrompt ?? '');
  const [busy, setBusy] = useState(false);
  const started = msg.proposalStatus === 'accepted';
  const save = async (start: boolean) => {
    setBusy(true);
    onError(null);
    try {
      await api.post(`/api/office/proposals/${msg.proposalId}/${start ? 'accept' : 'revise'}`, { prompt: draft });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="room-proposal">
      <div className="muted small">{started ? 'This is a real job now.' : 'Nothing starts until you say so.'}</div>
      <textarea value={draft} disabled={started || busy} onChange={(e) => setDraft(e.target.value)} rows={3} />
      {!started && (
        <div className="room-actions">
          <button className="small-btn" disabled={busy} onClick={() => save(false)}>Change</button>
          <button className="primary small-btn" disabled={busy} onClick={() => save(true)}>Start this work</button>
        </div>
      )}
    </div>
  );
}

export function OfficeChat({ messages, agents, missions, gates, talk, room, onClose }: {
  messages: Message[];
  agents: Agent[];
  missions: Mission[];
  gates: OfficeGate[];
  talk: { id: string; topic: string; people: string[]; rounds: number; status: string; turns: number } | null;
  room?: { running: boolean; today: number };
  onClose: () => void;
}) {
  const name = (id?: string | null) => (!id || id === 'ceo' ? 'You' : agents.find((a) => a.id === id)?.name ?? 'Someone');
  // The break room has its own section, so its lines never get mixed into work messages.
  const roomLines = messages.filter((m) => m.talkId === 'open').slice(-40);
  const roomTopic = roomLines.length ? roomLines[roomLines.length - 1].summary : '';
  const thread = messages.filter((m) => ROOM.has(m.kind) && m.talkId !== 'open' && !(m.kind === 'chat' && (m.to === 'ceo' || m.from === 'ceo'))).slice(-80);
  const pending = (gates ?? []).filter((g) => g.status === 'pending');
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const talking = [...messages].reverse().find((m) => (m.kind === 'debate' || m.kind === 'proposal' || m.kind === 'hire') && m.missionId && m.missionId !== 'room');
  const latest = missions.find((m) => m.id === talking?.missionId) ?? [...missions].reverse().find((m) => m.status !== 'cancelled');
  const [picked, setPicked] = useState<string[]>([]);
  const [topic, setTopic] = useState('');
  const [rounds, setRounds] = useState(2);
  const talking_now = talk?.status === 'running';
  const roomLive = room?.running === true;
  const [person, setPerson] = useState(agents.find((a) => a.id === 'priya')?.id ?? agents.find((a) => a.id !== 'samira')?.id ?? '');

  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, pending.length]);

  /** While the room is open, what you type goes to the room; during a structured talk, into that talk; otherwise a note to Maya. */
  const sendLine = (v: string) => {
    const path = talking_now ? '/api/office/talk/say' : roomLive ? '/api/office/room/say' : '/api/office/note';
    run(path, { text: v });
  };

  const run = async (path: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(path, body);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal office-chat" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Office chat</h2>
            <div className="muted small">They talk here. A debate is just talk. Trading and spending come later.</div>
          </div>
          <button className="link" onClick={onClose}>Close ✕</button>
        </div>

        {pending.map((g) => (
          <div className="approval-card" key={g.id}>
            <div>{g.sentence}</div>
            <div className="muted small">Nothing happens until you say yes.</div>
            <div className="room-actions">
              <button className="primary small-btn" disabled={busy} onClick={() => run(`/api/office/gates/${g.id}`, { action: 'accept' })}>Accept</button>
              <button className="small-btn" disabled={busy} onClick={() => run(`/api/office/gates/${g.id}`, { action: 'refuse' })}>Refuse</button>
            </div>
          </div>
        ))}

        {roomLines.length > 0 && (
          <section className="room-section">
            <div className="room-section-head">
              <b>Break room</b>
              {roomTopic && <span className="muted small">Latest: {roomTopic.length > 90 ? `${roomTopic.slice(0, 89)}…` : roomTopic}</span>}
            </div>
            <div className="room-lines">
              {roomLines.map((m) => {
                const speaker = agents.find((a) => a.id === m.from);
                return (
                  <div key={m.id} className={`rl ${m.from === 'ceo' ? 'me' : ''}`}>
                    {speaker ? <Avatar look={speaker.look} size={24} /> : <span className="rl-you">You</span>}
                    <div className="rl-body">
                      <div className="rl-who">
                        {m.from === 'ceo' ? 'You' : name(m.from)}
                        {m.replyTo && <em> ↪ to {name(m.replyTo)}</em>}
                      </div>
                      <div className="rl-text">{m.summary}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="office-thread" ref={box}>
          {thread.length === 0 && <div className="muted">Work messages show up here. The break room is above.</div>}
          {thread.map((m) => {
            const speaker = agents.find((a) => a.id === m.from);
            const isTalk = m.kind === 'talk';
            return (
              <div className={`room-line ${m.kind}`} key={m.id}>
                <div className="room-who">
                  {speaker && <Avatar look={speaker.look} size={28} />}
                  <span>{isTalk ? name(m.from) : m.replyTo ? `${name(m.from)}, answering ${name(m.replyTo)}` : `${name(m.from)} to ${name(m.to)}`}</span>
                </div>
                <div className="room-text">{m.summary}</div>
                {m.kind === 'proposal' && m.proposalId && <ProposalCard msg={m} onError={setErr} />}
              </div>
            );
          })}
        </div>

        {latest && (
          <div className="room-hire">
            <span className="muted small">Ask Maya to bring someone in</span>
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              {agents.filter((a) => a.id !== 'samira').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button className="small-btn" disabled={busy || !person} onClick={() => run('/api/office/hire', { missionId: latest.id, personId: person })}>Bring them in</button>
          </div>
        )}

        <div className={`room-bar ${roomLive ? 'live' : ''}`}>
          <div className="rb-text">
            <b>{roomLive ? 'Break room is open' : 'Break room is closed'}</b>
            <span>
              {roomLive
                ? 'They chat about whatever they like, and can talk to you. They can’t start work here. Anything real waits for your OK.'
                : 'Open it and they’ll chat freely on their own, about anything. It stays within a set hourly and daily limit.'}
            </span>
          </div>
          {roomLive && <span className="rb-count">{room?.today ?? 0} today</span>}
          <button className={roomLive ? 'small-btn' : 'primary small-btn'} disabled={busy} onClick={() => run('/api/office/room', { running: !roomLive })}>
            {roomLive ? 'Pause' : 'Open the room'}
          </button>
        </div>

        {talk && (
          <div className={`talk-bar ${talking_now ? 'live' : ''}`}>
            <div className="tb-text">
              <b>{talking_now ? 'Talk in progress' : 'Talk ended'}</b>
              <span>{talk.topic}</span>
            </div>
            <div className="tb-faces">
              {talk.people.map((id) => { const a = agents.find((x) => x.id === id); return a ? <span key={id} title={a.name}><Avatar look={a.look} size={22} /></span> : null; })}
            </div>
            {talking_now && <button className="small-btn danger" disabled={busy} onClick={() => run('/api/office/talk/stop', {})}>Stop</button>}
          </div>
        )}

        {!talking_now && (
          <div className="talk-start">
            <div className="talk-start-head">
              <b>Start a talk</b>
              <span className="muted small">Two or three people take turns, one short line each. They can see what you add. Nothing here starts real work.</span>
            </div>
            <div className="talk-people">
              {agents.filter((a) => a.id !== 'samira' && a.id !== 'ceo').map((a) => {
                const on = picked.includes(a.id);
                return (
                  <button key={a.id} type="button" className={`pick ${on ? 'on' : ''}`} disabled={!on && picked.length >= 3} onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])}>
                    <Avatar look={a.look} size={18} />{a.name}
                  </button>
                );
              })}
            </div>
            <div className="talk-start-row">
              <input value={topic} maxLength={300} placeholder="A topic, e.g. Is a simple agent better than a complex one?" onChange={(e) => setTopic(e.target.value)} />
              <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))} title="How many times around the group">
                {ROUNDS.map((r) => <option key={r} value={r}>{r} round{r > 1 ? 's' : ''}</option>)}
              </select>
              <button className="primary small-btn" disabled={busy || picked.length < 2 || !topic.trim()} onClick={() => { run('/api/office/talk', { people: picked, topic, rounds }).then(() => setTopic('')); }}>Start talk</button>
            </div>
          </div>
        )}

        {err && <div className="error-box">{err}</div>}
        <div className="room-compose">
          <input
            value={text}
            placeholder={roomLive && !talking_now ? 'Say something to the break room…' : talking_now ? 'Join the talk…' : 'Say something, or ask them to debate…'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { const v = text; setText(''); sendLine(v); } }}
          />
          <button className="small-btn" disabled={busy || !text.trim()} onClick={() => { const v = text; setText(''); sendLine(v); }}>{talking_now ? 'Join' : roomLive ? 'Say' : 'Send'}</button>
          <button className="primary small-btn" disabled={busy} onClick={() => { const topic = text; setText(''); run('/api/office/debate', { topic }); }}>Debate</button>
        </div>
      </div>
    </div>
  );
}
