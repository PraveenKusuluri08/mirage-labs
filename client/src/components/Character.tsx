import type { Look } from '../types';

export type Pose = 'seated' | 'walking' | 'standing';

interface Props {
  look: Look;
  pose: Pose;
  typing?: boolean;
  thinking?: boolean;
  carrying?: boolean;
}

function Hair({ look, layer }: { look: Look; layer: 'back' | 'front' }) {
  const c = look.hair;
  switch (look.hairStyle) {
    case 'long':
      return layer === 'back'
        ? <rect x={-12.5} y={-68} width={25} height={26} rx={10} fill={c} />
        : <path d="M-11.5,-58 Q-12,-71 0,-71 Q12,-71 11.5,-58 Q9,-64 3,-65 Q-6,-64 -11.5,-58Z" fill={c} />;
    case 'bun':
      return layer === 'back'
        ? <circle cx={0} cy={-71} r={5.5} fill={c} />
        : <path d="M-11.5,-58 Q-11.5,-70 0,-70 Q11.5,-70 11.5,-58 Q8,-64 0,-64 Q-8,-64 -11.5,-58Z" fill={c} />;
    case 'ponytail':
      return layer === 'back'
        ? <path d="M8,-64 Q20,-60 15,-44 Q12,-52 7,-56Z" fill={c} />
        : <path d="M-11.5,-58 Q-11.5,-70 0,-70 Q11.5,-70 11.5,-58 Q6,-65 -2,-64 Q-8,-63 -11.5,-58Z" fill={c} />;
    case 'curly':
      return layer === 'back' ? null : (
        <g fill={c}>
          {[-9, -4.5, 0, 4.5, 9].map((x, i) => <circle key={i} cx={x} cy={-66 - (i % 2) * 2} r={4.6} />)}
          <circle cx={-10.5} cy={-60} r={3.2} />
          <circle cx={10.5} cy={-60} r={3.2} />
        </g>
      );
    case 'afro':
      return layer === 'back' ? <circle cx={0} cy={-62} r={15.5} fill={c} /> : null;
    case 'spiky':
      return layer === 'back' ? null : (
        <path d="M-11.5,-58 L-12,-66 L-8,-64 L-6,-72 L-2,-66 L1,-74 L4,-66 L8,-71 L8.5,-64 L12,-65 L11.5,-58 Q6,-64 0,-64 Q-6,-64 -11.5,-58Z" fill={c} />
      );
    case 'hijab':
      return layer === 'back'
        ? <path d="M-14,-58 Q-14,-73 0,-73 Q14,-73 14,-58 L15,-44 Q0,-38 -15,-44Z" fill={look.hijab ?? '#9f1239'} />
        : null;
    case 'short':
    default:
      return layer === 'back' ? null : (
        <path d="M-11.5,-57 Q-12,-71 0,-71 Q12,-71 11.5,-57 Q10,-63 4,-64 Q-6,-65 -11.5,-57Z" fill={c} />
      );
  }
}

/** A small person drawn with its feet at (0, 0). Seated characters end at the desk-top line (y = 0). */
export function Character({ look, pose, typing, thinking, carrying }: Props) {
  const seated = pose === 'seated';
  const walking = pose === 'walking';
  const blazer = look.accessory === 'blazer';
  const faceR = look.hairStyle === 'hijab' ? 9 : 11;

  return (
    <g className={`char ${walking ? 'walking' : ''} ${typing ? 'typing' : ''} ${thinking ? 'thinking' : ''} ${seated ? 'seated' : ''}`}>
      {!seated && <ellipse cx={0} cy={1} rx={13} ry={3.5} fill="rgba(60,30,10,.25)" />}
      {!seated && (
        <g>
          <g className="leg leg-l">
            <rect x={-7} y={-22} width={6} height={21} rx={2.5} fill={look.pants} />
            <ellipse cx={-4.5} cy={-0.5} rx={4.5} ry={2.4} fill="#2a1d14" />
          </g>
          <g className="leg leg-r">
            <rect x={1} y={-22} width={6} height={21} rx={2.5} fill={look.pants} />
            <ellipse cx={4.5} cy={-0.5} rx={4.5} ry={2.4} fill="#2a1d14" />
          </g>
        </g>
      )}

      <g transform={seated ? 'translate(0,24)' : undefined}>
        <g className="body-bob">
          <Hair look={look} layer="back" />
          {/* torso */}
          <rect x={-11} y={-47} width={22} height={seated ? 22 : 27} rx={7} fill={look.shirt} />
          {blazer && <path d="M-4,-47 L0,-38 L4,-47Z" fill="#f8fafc" />}
          {/* arms */}
          {seated ? (
            <>
              <g className="hand hand-l">
                <path d="M-11,-43 Q-16,-30 -10,-24" stroke={look.shirt} strokeWidth={5.5} fill="none" strokeLinecap="round" />
                <circle cx={-9} cy={-22} r={3.2} fill={look.skin} />
              </g>
              <g className="hand hand-r">
                <path d="M11,-43 Q16,-30 10,-24" stroke={look.shirt} strokeWidth={5.5} fill="none" strokeLinecap="round" />
                <circle cx={9} cy={-22} r={3.2} fill={look.skin} />
              </g>
            </>
          ) : (
            <>
              <g className="arm arm-l">
                <rect x={-16} y={-45} width={5.5} height={20} rx={2.7} fill={look.shirt} />
                <circle cx={-13.3} cy={-24} r={3.1} fill={look.skin} />
              </g>
              <g className="arm arm-r">
                <rect x={10.5} y={-45} width={5.5} height={20} rx={2.7} fill={look.shirt} />
                <circle cx={13.3} cy={-24} r={3.1} fill={look.skin} />
              </g>
              {carrying && (
                <g className="paper">
                  <rect x={9} y={-34} width={12} height={15} rx={1.5} fill="#fff" stroke="#cbd5e1" />
                  <line x1={11.5} y1={-30} x2={18.5} y2={-30} stroke="#94a3b8" />
                  <line x1={11.5} y1={-27} x2={18.5} y2={-27} stroke="#94a3b8" />
                  <line x1={11.5} y1={-24} x2={16} y2={-24} stroke="#94a3b8" />
                </g>
              )}
            </>
          )}
          {/* head */}
          <rect x={-3} y={-50} width={6} height={4} fill={look.skin} />
          {look.hairStyle === 'hijab' && <circle cx={0} cy={-58} r={13} fill={look.hijab ?? '#9f1239'} />}
          <circle cx={0} cy={-58} r={faceR} fill={look.skin} />
          <g className="eyes">
            <circle cx={-4} cy={-58} r={1.5} fill="#1f160f" />
            <circle cx={4} cy={-58} r={1.5} fill="#1f160f" />
          </g>
          <path d={thinking ? 'M-2.5,-52.5 L2.5,-52.5' : 'M-3,-53 Q0,-50.5 3,-53'} stroke="#7c2d12" strokeWidth={1.3} fill="none" strokeLinecap="round" />
          <circle cx={-7} cy={-54.5} r={1.8} fill="rgba(244,114,182,.35)" />
          <circle cx={7} cy={-54.5} r={1.8} fill="rgba(244,114,182,.35)" />
          {look.accessory === 'beard' && <path d="M-9,-57 Q-9,-46 0,-46 Q9,-46 9,-57 Q6,-51 0,-51 Q-6,-51 -9,-57Z" fill={look.hair} />}
          <Hair look={look} layer="front" />
          {look.accessory === 'glasses' && (
            <g stroke="#111827" strokeWidth={1.1} fill="rgba(255,255,255,.25)">
              <circle cx={-4.2} cy={-58} r={3.2} />
              <circle cx={4.2} cy={-58} r={3.2} />
              <line x1={-1} y1={-58} x2={1} y2={-58} />
            </g>
          )}
          {look.accessory === 'headphones' && (
            <g>
              <path d="M-12,-58 Q-12,-73 0,-73 Q12,-73 12,-58" stroke="#111827" strokeWidth={2.4} fill="none" />
              <rect x={-14.5} y={-62} width={5} height={8} rx={2} fill="#ef4444" />
              <rect x={9.5} y={-62} width={5} height={8} rx={2} fill="#ef4444" />
            </g>
          )}
          {look.accessory === 'cap' && (
            <g fill="#15803d">
              <path d="M-11.5,-61 Q-11,-72 0,-72 Q11,-72 11.5,-61Z" />
              <path d="M-2,-62 L16,-62 Q16,-59 -2,-60Z" />
            </g>
          )}
        </g>
      </g>
    </g>
  );
}

/** Standalone avatar used in side panels. */
export function Avatar({ look, size = 36 }: { look: Look; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-20 -78 40 40" className="avatar">
      <Character look={look} pose="standing" />
    </svg>
  );
}
