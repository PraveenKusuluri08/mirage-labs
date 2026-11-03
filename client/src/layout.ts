export const VIEW = { w: 1300, h: 880 };

/** Desk-top line of each agent's workstation; seated characters sit here. */
export const DESKS: Record<string, { x: number; y: number }> = {
  elena: { x: 140, y: 335 },
  arjun: { x: 262, y: 335 },
  victor: { x: 772, y: 335 },
  dev: { x: 1160, y: 335 },
  maya: { x: 650, y: 335 },
  ravi: { x: 215, y: 448 },
  lena: { x: 370, y: 448 },
  omar: { x: 215, y: 585 },
  zara: { x: 370, y: 585 },
  noah: { x: 575, y: 478 },
  mei: { x: 725, y: 478 },
  sofia: { x: 930, y: 448 },
  kenji: { x: 1085, y: 448 },
  aisha: { x: 1008, y: 585 },
  diego: { x: 575, y: 655 },
  priya: { x: 725, y: 655 },
  nora: { x: 575, y: 768 },
  leo: { x: 725, y: 768 },
  ava: { x: 875, y: 768 },
  samira: { x: 180, y: 800 },
};

export const COFFEE_SPOT = { x: 895, y: 352 };
export const COOLER_SPOT = { x: 1075, y: 352 };

export const TOOL_ICONS: Record<string, string> = {
  WebSearch: '🔎',
  WebFetch: '🌐',
  Read: '📖',
  Write: '✍️',
  Edit: '✏️',
  Bash: '💻',
  Grep: '🔍',
  Glob: '🗂️',
  StructuredOutput: '📋',
  email_list: '📬',
  email_search: '📨',
  email_read: '✉️',
  email_request_send: '📤',
  purchase_request_approval: '🛒',
};

export const toolIcon = (name?: string | null) => {
  if (!name) return '🛠️';
  if (TOOL_ICONS[name]) return TOOL_ICONS[name];
  const short = name.includes('__') ? name.split('__').pop() : name;
  return (short && TOOL_ICONS[short]) || '🛠️';
};

/** Shortens a full model id (claude-sonnet-5-5) to something friendly (Sonnet 5.5). */
export function prettyModel(m?: string | null) {
  if (!m) return '';
  return m
    .split(',')
    .map((part) => {
      const s = part.trim();
      const match = s.match(/claude-([a-z]+)-(\d+)(?:-(\d+))?/i);
      if (match) return `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}`;
      return s;
    })
    .join(', ');
}
