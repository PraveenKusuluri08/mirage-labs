export const COMPANY = {
  name: 'Mirage Labs',
  tagline: 'An open-air AI company in the middle of the desert',
};

export const TEAMS = {
  leadership: { id: 'leadership', name: 'Leadership', lead: 'elena', members: ['elena', 'arjun', 'victor'], color: '#eab308' },
  management: { id: 'management', name: 'Management', lead: 'maya', members: ['maya'], color: '#a855f7' },
  infra: { id: 'infra', name: 'Data Center', lead: 'dev', members: ['dev'], color: '#22d3ee' },
  research: { id: 'research', name: 'Research Lab', lead: 'ravi', members: ['ravi', 'lena', 'omar', 'zara'], color: '#0ea5e9' },
  design: { id: 'design', name: 'Design Studio', lead: 'noah', members: ['noah', 'mei'], color: '#14b8a6' },
  execution: { id: 'execution', name: 'Execution Floor', lead: 'sofia', members: ['sofia', 'kenji', 'aisha'], color: '#f97316' },
  quality: { id: 'quality', name: 'Quality Desk', lead: 'diego', members: ['diego'], color: '#22c55e' },
  docs: { id: 'docs', name: 'Docs Studio', lead: 'priya', members: ['priya'], color: '#ec4899' },
  assistant: { id: 'assistant', name: 'Personal Assistants', lead: 'nora', members: ['nora', 'leo', 'ava'], color: '#f43f5e' },
  reception: { id: 'reception', name: 'Lobby', lead: 'samira', members: ['samira'], color: '#d6b98c' },
};

export const AGENTS = [
  {
    id: 'elena', name: 'Elena', role: 'Chief Operating Officer', team: 'leadership',
    bio: 'Heads company operations. Maya reports to her; she keeps delivery on track and answers questions about how the company runs.',
    look: { skin: '#e0ac69', hair: '#3b1f0e', hairStyle: 'bun', shirt: '#ca8a04', pants: '#1c1917', accessory: 'blazer' },
  },
  {
    id: 'arjun', name: 'Arjun', role: 'Chief Technology Officer', team: 'leadership',
    bio: 'Heads technology. Owns the technical direction of everything the company builds.',
    look: { skin: '#8d5524', hair: '#0f0f0f', hairStyle: 'short', shirt: '#1e3a8a', pants: '#111827', accessory: 'glasses' },
  },
  {
    id: 'victor', name: 'Victor', role: 'Chief Data Officer', team: 'leadership',
    bio: 'Heads data and infrastructure. The Data Center reports to him.',
    look: { skin: '#f1c27d', hair: '#9ca3af', hairStyle: 'short', shirt: '#0f766e', pants: '#1f2937', accessory: 'beard' },
  },
  {
    id: 'dev', name: 'Dev', role: 'Data Center Engineer', team: 'infra',
    bio: 'Runs the data center. Knows what every mission produced, where files live and how much is stored. Ask him about your data.',
    look: { skin: '#a16e4b', hair: '#1a1a1a', hairStyle: 'spiky', shirt: '#0891b2', pants: '#1e293b', accessory: 'headphones' },
  },
  {
    id: 'maya', name: 'Maya', role: 'Manager', team: 'management',
    bio: 'Runs the company. Turns CEO requests into plans, routes work to teams and briefs the CEO.',
    look: { skin: '#c68642', hair: '#2b1a10', hairStyle: 'bun', shirt: '#7c3aed', pants: '#1e1b4b', accessory: 'blazer' },
  },
  {
    id: 'ravi', name: 'Ravi', role: 'Research Lead', team: 'research',
    bio: 'Leads deep research. Splits questions across the lab and consolidates findings.',
    look: { skin: '#8d5524', hair: '#111111', hairStyle: 'short', shirt: '#0369a1', pants: '#374151', accessory: 'glasses' },
  },
  {
    id: 'lena', name: 'Lena', role: 'Researcher', team: 'research',
    bio: 'Web research specialist. Finds primary sources and verifies facts.',
    look: { skin: '#f1c27d', hair: '#d97706', hairStyle: 'long', shirt: '#0ea5e9', pants: '#1f2937' },
  },
  {
    id: 'omar', name: 'Omar', role: 'Researcher', team: 'research',
    bio: 'Market and technology researcher. Compares options and trade-offs.',
    look: { skin: '#a16e4b', hair: '#3f2a1d', hairStyle: 'curly', shirt: '#38bdf8', pants: '#334155', accessory: 'beard' },
  },
  {
    id: 'zara', name: 'Zara', role: 'Data Analyst', team: 'research',
    bio: 'Crunches numbers, builds comparisons and pulls insights out of data.',
    look: { skin: '#5c3a21', hair: '#1a1a1a', hairStyle: 'afro', shirt: '#06b6d4', pants: '#1e293b', accessory: 'glasses' },
  },
  {
    id: 'noah', name: 'Noah', role: 'Solutions Architect', team: 'design',
    bio: 'Designs the architecture of apps and AI agents before anything gets built: components, models, tools and data flow.',
    look: { skin: '#e8b98a', hair: '#6b4423', hairStyle: 'curly', shirt: '#0d9488', pants: '#1f2937', accessory: 'glasses' },
  },
  {
    id: 'mei', name: 'Mei', role: 'UX/UI Designer', team: 'design',
    bio: 'Plans pages, layouts and visual style so the CEO can see the product before it is built.',
    look: { skin: '#f5d0b0', hair: '#6d28d9', hairStyle: 'long', shirt: '#2dd4bf', pants: '#134e4a' },
  },
  {
    id: 'sofia', name: 'Sofia', role: 'Execution Lead', team: 'execution',
    bio: 'Leads the builders. Breaks work into parallel tracks and ships results.',
    look: { skin: '#e0ac69', hair: '#5b3a1e', hairStyle: 'ponytail', shirt: '#ea580c', pants: '#292524' },
  },
  {
    id: 'kenji', name: 'Kenji', role: 'Engineer', team: 'execution',
    bio: 'Writes code, scripts and automation. Runs commands to verify things work.',
    look: { skin: '#f3d2b3', hair: '#0f0f0f', hairStyle: 'spiky', shirt: '#f97316', pants: '#1c1917', accessory: 'headphones' },
  },
  {
    id: 'aisha', name: 'Aisha', role: 'Engineer', team: 'execution',
    bio: 'Builds documents, configs and code. Owns integration and polish.',
    look: { skin: '#9c6644', hair: '#2d1b12', hairStyle: 'hijab', shirt: '#fb923c', pants: '#3f3f46', hijab: '#be123c' },
  },
  {
    id: 'diego', name: 'Diego', role: 'QA Reviewer', team: 'quality',
    bio: 'Reviews deliverables, runs checks and reports defects before anything reaches the CEO.',
    look: { skin: '#d2a679', hair: '#4a2c17', hairStyle: 'short', shirt: '#16a34a', pants: '#14532d', accessory: 'cap' },
  },
  {
    id: 'priya', name: 'Priya', role: 'Technical Writer', team: 'docs',
    bio: 'Turns raw results into clear, polished reports and documentation.',
    look: { skin: '#b07850', hair: '#1c1009', hairStyle: 'long', shirt: '#db2777', pants: '#312e81' },
  },
  {
    id: 'nora', name: 'Nora', role: 'Personal Assistant Lead', team: 'assistant',
    bio: 'Runs the concierge desk. Routes email to Leo and shopping to Ava, and never sends mail or spends money without your OK.',
    look: { skin: '#e8c4a8', hair: '#4a2c17', hairStyle: 'bun', shirt: '#e11d48', pants: '#1f2937', accessory: 'blazer' },
  },
  {
    id: 'leo', name: 'Leo', role: 'Email Secretary', team: 'assistant',
    bio: 'Reads, searches, summarizes and drafts Gmail. Sending waits for your approval every time.',
    look: { skin: '#c68642', hair: '#111827', hairStyle: 'short', shirt: '#fb7185', pants: '#334155', accessory: 'glasses' },
  },
  {
    id: 'ava', name: 'Ava', role: 'Shopping Concierge', team: 'assistant',
    bio: 'Fills Amazon and DoorDash carts in Chrome. Stops at checkout and shows you the price before anything is paid.',
    look: { skin: '#f5d0b0', hair: '#9f1239', hairStyle: 'ponytail', shirt: '#fda4af', pants: '#3f3f46', accessory: 'headphones' },
  },
  {
    id: 'samira', name: 'Samira', role: 'Receptionist', team: 'reception',
    bio: 'Greets you in the lobby and connects you with anyone in the office. She does not take on the work herself.',
    look: { skin: '#c68642', hair: '#1a120b', hairStyle: 'long', shirt: '#d6b98c', pants: '#44403c', accessory: 'blazer' },
  },
];

export const agentById = Object.fromEntries(AGENTS.map((a) => [a.id, a]));
