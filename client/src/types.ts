export type TeamId = 'leadership' | 'management' | 'infra' | 'research' | 'design' | 'execution' | 'quality' | 'docs' | 'assistant' | 'reception';
export type AgentStatus = 'idle' | 'queued' | 'thinking' | 'working';

export interface Look {
  skin: string;
  hair: string;
  hairStyle: 'bun' | 'short' | 'long' | 'curly' | 'afro' | 'ponytail' | 'spiky' | 'hijab';
  shirt: string;
  pants: string;
  accessory?: 'blazer' | 'glasses' | 'beard' | 'headphones' | 'cap';
  hijab?: string;
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  team: TeamId;
  bio: string;
  look: Look;
  status: AgentStatus;
  activity: string;
  activityTool: string | null;
  currentTaskId: string | null;
  pending: number;
  tasksDone: string[];
  toolCallCount: number;
  costUsd: number;
  lastError: string | null;
  model: string | null;
  /** Studio: standing instructions, preferred model, default connected apps. */
  instructions?: string;
  preferredModel?: string;
  connectors?: string[];
  hired?: boolean;
}

export interface Team {
  id: TeamId;
  name: string;
  lead: string;
  members: string[];
  color: string;
  /** What the CEO says this team is for. */
  about?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  summary: string;
  input: string;
  status: 'running' | 'done' | 'error';
  result: string | null;
  t: number;
}

export interface Task {
  id: string;
  missionId: string | null;
  agentId: string;
  kind: 'plan' | 'work' | 'blueprint' | 'consolidate' | 'final' | 'chat';
  title: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  output: string;
  error: string | null;
  toolCalls: ToolCall[];
  costUsd: number;
  model?: string | null;
  requestedModel?: string;
  /** Tokens used, and how full the model's context window got at its fullest. */
  tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number; searches: number } | null;
  peakContext?: number | null;
  contextWindow?: number | null;
  /** A side question answered while the agent was busy with a job. */
  quiet?: boolean;
}

export interface Assignment {
  id: string;
  team: TeamId;
  /** What this group does for this job, e.g. "Trend Scouts". */
  squad?: string;
  /** Connector ids the squad was given. */
  connectors?: string[];
  /** Skills Maya picked for the squad, and the ones it was actually given. */
  skills?: string[];
  skillsUsed?: string[];
  objective: string;
  dependsOn: string[];
  members?: { assignee: string; title: string; instructions: string }[];
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
  report: string | null;
}

export interface BlueprintSection { name: string; layout: string; content: string }
export interface BlueprintPage { name: string; path: string; purpose: string; sections: BlueprintSection[] }
export interface BlueprintNode { id: string; name: string; kind: string; description: string; connectsTo: string[] }

export interface Blueprint {
  title: string;
  kind: 'website' | 'ai_agent' | 'app' | 'other';
  summary: string;
  pages: BlueprintPage[];
  architecture: BlueprintNode[];
  style?: { palette?: string[]; fonts?: string; mood?: string };
  techStack?: string[];
  buildSteps?: string[];
  openQuestions?: string[];
  version: number;
  author: string;
}

export interface MissionConfig {
  simulation: boolean;
  preset: string;
  planningModel: string;
  workerModel: string;
  teamModels: Record<string, string>;
  effort: string;
  maxPerTeam: number;
  lean: boolean;
  approveBlueprints: boolean;
}

export interface JobQuote {
  estimateUsd: number;
  lowUsd: number;
  highUsd: number;
  capUsd: number;
  spentAtQuoteUsd: number;
  lines: { label: string; usd: number }[];
  /** Where the prices came from: this office's own past jobs, typical costs, or both. */
  basis: 'history' | 'typical' | 'mixed';
  at: number;
}

export interface Mission {
  id: string;
  prompt: string;
  status: 'awaiting_mac_approval' | 'awaiting_loop_check' | 'planning' | 'awaiting_quote' | 'in_progress' | 'awaiting_approval' | 'needs_input' | 'over_cap' | 'finalizing' | 'done' | 'failed' | 'cancelled';
  /** The price, worked out once Maya has a plan. */
  quote?: JobQuote | null;
  /** The job may not start a new model call past this. */
  capUsd?: number | null;
  capRaisedUsd?: number;
  /** A request to repair earlier work. */
  isFix?: boolean;
  /** Going live adds the Office Replay page and its badge, unless this is false. */
  shareReplay?: boolean;
  /** Why this fix was held before it ran, and what the CEO decided. */
  loopCheck?: { reason: 'no-change' | 'repeat'; fixes: number; spentUsd: number; text: string; decision?: string } | null;
  /** For a follow-up: how many files it added, changed or removed. */
  changedFiles?: number;
  /** Questions agents asked the CEO during this job. */
  questions?: MissionQuestion[];
  /** Notes the CEO added while it ran. */
  ceoNotes?: { text: string; t: number }[];
  followUpOf?: string | null;
  playbookId?: string | null;
  /** Developer edition: the project this job works on, and its own branch. */
  repoId?: string | null;
  repo?: CodeJob | null;
  /** Production line: the job moves station by station. */
  line?: LineRun | null;
  files?: string[];
  /** Name of the paired device that sent it; null when sent from the Mac. */
  source?: string | null;
  attachments?: string[];
  /** Files were copied from an earlier job because this request referred to them. */
  broughtForward?: boolean;
  broughtIn?: string[];
  createdAt: number;
  finishedAt: number | null;
  workspace: string;
  /** Maya's wrap-up as a card: the answer, key points, numbers and sources. */
  result?: ResultCard | null;
  /** No file was asked for: the work folder is temporary and gone once the job ends. */
  scratch?: boolean;
  /** The confirmed brief for a website request, if the CEO went through "Here's what I understood". */
  brief?: SiteBrief | null;
  /** A Careers desk run: which career-ops action, and the gate it stopped at if any. */
  career?: { action: string; mode: string; label: string; input: { text: string; report: string | null; count: number | null }; needs?: { gate: string; detail: string } | null } | null;
  /** Going live: whether the job's site can go online, where it already lives, and what's happening now. */
  deploy?: MissionDeploy | null;
  plan: { summary: string; assignments: Assignment[] } | null;
  blueprint: Blueprint | null;
  finalReport: string | null;
  error: string | null;
  costUsd: number;
  calls?: number;
  config?: MissionConfig;
  simulation: boolean;
  /** Answered from local memory, with no model call. */
  fromMemory?: boolean;
}

export interface MissionQuestion { id: string; from: string; question: string; answer: string | null; t: number; answeredAt: number | null }

export interface Presence {
  phase: 'called' | 'ready' | 'working' | 'waiting' | 'done' | 'stopped';
  parentId?: string | null;
  instruction?: string;
  missionId?: string | null;
  updatedAt: number;
}

export interface Message {
  id: string;
  missionId: string;
  from: string;
  to: string;
  kind: 'request' | 'assignment' | 'handoff' | 'report' | 'chat' | 'review' | 'approval' | 'debate' | 'proposal' | 'hire' | 'note' | 'question' | 'talk';
  summary: string;
  t: number;
  replyTo?: string | null;
  debateId?: string;
  proposalId?: string;
  proposalStatus?: 'open' | 'accepted' | 'edited';
  proposalPrompt?: string;
  proposalPeople?: string[];
  /** Break-room lines carry 'open'; structured talks carry their talk id. */
  talkId?: string;
}

export interface OfficeGate {
  id: string;
  kind: 'web' | 'files' | 'browser';
  agentId: string;
  missionId: string | null;
  taskId: string | null;
  sentence: string;
  status: 'pending' | 'accepted' | 'refused';
  createdAt: number;
  decidedAt?: number;
}

export interface LogEntry {
  id: string;
  t: number;
  kind: 'system' | 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'handoff' | 'task_start' | 'task_done' | 'error';
  taskId?: string;
  name?: string;
  text?: string;
  input?: string;
  isError?: boolean;
  peer?: string;
  direction?: 'in' | 'out';
}

export interface Account {
  id: string;
  label: string;
  provider?: 'claude' | 'chatgpt';
  configDir: string | null;
  status: { loggedIn: boolean; authMethod?: string; email?: string | null; subscription?: string | null; error?: string } | null;
  limit: string | null;
  login: { output: string; running: boolean } | null;
  loginCommand: string;
}

export interface Settings {
  engine?: 'cli' | 'harness';
  simulation: boolean;
  preset: string;
  planningModel: string;
  workerModel: string;
  teamModels: Record<string, string>;
  effort: string;
  customModels: string[];
  approveBlueprints: boolean;
  maxConcurrent: number;
  allowBash: boolean;
  restrictFiles: boolean;
  accountMode: 'single' | 'rotate';
  accountId: string;
  provider: 'claude' | 'chatgpt';
  dailyBudgetUsd?: number;
  jobBudgetUsd?: number;
  quoteAskAboveUsd?: number;
  trust?: { web: 'always' | 'ask'; files: 'always' | 'ask'; browser: 'always' | 'ask' };
  notify?: boolean;
}

export type AssistantActionKind = 'email_send' | 'purchase' | 'connector_action';
export type AssistantActionStatus = 'pending' | 'approved' | 'declined' | 'cancelled';

export interface AssistantAction {
  id: string;
  kind: AssistantActionKind;
  status: AssistantActionStatus;
  agentId: string;
  missionId: string | null;
  title: string;
  summary: string;
  to?: string;
  subject?: string;
  body?: string;
  merchant?: string;
  items?: string;
  amountUsd?: number | null;
  /** connector_action: which app and tool, and what it will be called with. */
  connectorId?: string;
  tool?: string;
  details?: unknown;
  createdAt: number;
  decidedAt: number | null;
}

export interface AssistantState {
  gmailAddress: string;
  gmailConnected: boolean;
  spendingCapUsd: number;
  spentTodayUsd: number;
  remainingUsd: number;
  pending: AssistantAction[];
}

export interface Preset {
  label: string;
  description: string;
  planningModel: string;
  workerModel: string;
  effort: string;
  maxPerTeam: number;
  lean: boolean;
}

export interface ModelOption { id: string; label: string; note: string }
export interface ModelTest { status: 'running' | 'ok' | 'error'; resolved?: string; durationMs?: number; error?: string }

export interface Conversation {
  id: string;
  question: string;
  answer: string | null;
  status: 'pending' | 'done' | 'failed';
  /** memory: no model call. model: a fresh answer that was saved for next time. */
  source?: 'memory' | 'model' | null;
  error: string | null;
  from: string;
  t: number;
  answeredAt: number | null;
  taskId: string | null;
  attachments?: string[];
}

export interface Viewer {
  role: 'mac' | 'device';
  deviceId?: string;
  name: string;
  permissions: { view: boolean; missions: boolean; ask: boolean; settings: boolean };
}

export type FileAccess = 'none' | 'read' | 'readwrite';

export interface Share {
  id: string;
  name: string;
  mode: 'read' | 'readwrite';
  builtin: boolean;
  path?: string;
  access: FileAccess;
}

export interface Device {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
  lastIp: string;
  userAgent: string;
  permissions: { missions: boolean; ask: boolean; files: Record<string, FileAccess> };
}

export interface FileLogEntry { t: number; who: string; action: string; share: string; path: string; size?: number; mission?: string }

export interface RemoteState {
  enabled: boolean;
  requireMacApproval: boolean;
  shares: Share[];
  listening?: boolean;
  listenError?: string | null;
  port?: number;
  addresses?: { address: string; iface: string; kind: 'lan' | 'tailscale'; url: string }[];
  pairing?: { code: string; expiresAt: number; url: string | null; bad: number } | null;
  devices?: Device[];
  fileLog?: FileLogEntry[];
}

export interface StorageSummary { totalBytes: number; totalFiles: number; callsToday: number; at: number }

export interface DataCenterStats {
  at: number;
  workspaceDir: string;
  totalBytes: number;
  totalFiles: number;
  missionCount: number;
  folderCount: number;
  missions: { folder: string; missionId: string | null; prompt: string | null; status: string | null; bytes: number; files: number; lastModified: number }[];
  largestFiles: { path: string; bytes: number; modified: number }[];
  recentFiles: { path: string; bytes: number; modified: number }[];
  tasks: { total: number; done: number; failed: number; chats: number };
  claudeCalls: { total: number; today: number; simulated: number };
  models: { model: string; calls: number }[];
}

export interface ConnectorField { key: string; label: string; kind: 'text' | 'secret' | 'path' | 'secretLines'; placeholder?: string; default?: string }
export interface CatalogConnector {
  id: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  transport: 'stdio' | 'http' | 'sse';
  custom: boolean;
  readOnly: boolean;
  for?: string[];
  /** oauth: click Connect and sign in. token: paste a key. */
  auth: 'oauth' | 'token';
  category: string;
  advanced: boolean;
  tokenHelp: string | null;
  fields: ConnectorField[];
}
export interface ConnectorTool { name: string; description: string }
export interface Connector {
  id: string;
  catalogId: string;
  auth: 'oauth' | 'token';
  signedIn: boolean;
  name: string;
  icon: string;
  color: string;
  enabled: boolean;
  readOnly: boolean;
  values: Record<string, string>;
  status: { state: 'untested' | 'testing' | 'ok' | 'error' | 'signin'; tools?: ConnectorTool[]; error?: string | null; checkedAt?: number };
  addedAt: number;
}
export type StationStatus = 'waiting' | 'working' | 'done' | 'rework' | 'failed';
export interface LineStation { id: string; label: string; agent: string; status: StationStatus; output: any; note: string | null; edited: boolean; attempts: number; startedAt: number | null; finishedAt: number | null; error: string | null }
export interface LineReady {
  caption: string;
  hashtags: string[];
  full: string;
  visual: { size?: string; concept?: string; layout?: string; textOnImage?: string; palette?: string[]; style?: string; altText?: string; imagePrompt?: string } | null;
  sources: { source: string; url: string; date: string }[];
  metrics: { hookChars: number; captionChars: number; hashtags: number; imageWords: number };
  review: any;
}
export interface PostMedia { file: string; source: 'upload' | 'ai'; service?: string; prompt: string | null; at: number }
export interface LinePublish { busy: { step: string } | null; error: string | null; post: { id: string; permalink: string; username: string; pictures: number; at: number } | null; picsHost: string | null }
export interface LineRun { id: string; name: string; stations: LineStation[]; reworks: number; ready: LineReady | null; media?: PostMedia[]; publish?: LinePublish }
export interface SocialNetwork { id: 'instagram'; name: string; tokenUrl: string; steps: string[]; connected: boolean; username: string | null }
export interface ImageService { id: string; label: string; about: string; needsKey: boolean; hasKey: boolean; keyHelp: string | null }
export interface ImagesState { service: string; services: ImageService[] }
export interface LineInfo { id: string; name: string; icon: string; stations: { id: string; label: string; agent: string }[] }

export interface Repo { id: string; name: string; path: string; baseBranch: string; remote: string | null; remoteUrl: string; checkCommand: string; addedAt: number }
export interface CodeJob {
  repoId: string;
  name: string;
  branch: string;
  base: string;
  baseSha: string;
  dir: string;
  committed: { sha: string; message: string; at: number } | null;
  pushed: { remote: string; at: number; compareUrl: string | null } | null;
  discarded?: number;
}
export interface CodeChanges {
  branch: string;
  base: string;
  files: { path: string; status: string; additions: number; deletions: number; binary?: boolean }[];
  diff: string;
  ahead: boolean;
  committed: CodeJob['committed'];
  pushed: CodeJob['pushed'];
  check: { command: string; status: 'running' | 'passed' | 'failed'; output: string; code: number | null; startedAt: number; finishedAt: number | null } | null;
}

export interface PlaybookSquad { squad: string; team: TeamId; members: string[]; connectors: string[]; dependsOn: number[]; instructions: string }
export interface Playbook {
  id: string;
  name: string;
  icon: string;
  description: string;
  prompt: string;
  projectType: string;
  squads: PlaybookSquad[];
  schedule: { enabled: boolean; time: string; days: number[] };
  lastRunDate: string | null;
  lastMissionId: string | null;
}
export interface EditionInfo { id: string; label: string; icon: string; about: string; teams: string[] }
export interface ActivityItem { t: number; kind: string; text: string; who?: string; missionId?: string }

export interface StudioState {
  edition: string | null;
  editions: EditionInfo[];
  aboutMe: string;
  playbooks: Playbook[];
  templates: { key: string; name: string; icon: string; description: string }[];
  edited: string[];
}

export interface ConnectorsState { catalog: CatalogConnector[]; connected: Connector[] }

export interface OfficeState {
  skills?: SkillsState;
  deploy?: { hosts: DeployHost[] };
  social?: { networks: SocialNetwork[] };
  careers?: CareersState;
  limits?: UsageLimits | null;
  harness?: HarnessState;
  images?: ImagesState;
  company: { name: string; tagline: string };
  teams: Record<TeamId, Team>;
  agents: Agent[];
  missions: Mission[];
  tasks: Task[];
  messages: Message[];
  gates: OfficeGate[];
  presence?: Record<string, Presence>;
  conversations: Record<string, Conversation[]>;
  storage: StorageSummary | null;
  settings: Settings;
  presets: Record<string, Preset>;
  modelOptions: ModelOption[];
  modelTests: Record<string, ModelTest>;
  accounts: Account[];
  workspaceDir: string;
  viewer: Viewer;
  remote: RemoteState;
  assistant: AssistantState;
  connectors?: ConnectorsState;
  studio?: StudioState;
  talk?: { id: string; topic: string; people: string[]; rounds: number; status: string; turns: number } | null;
  room?: { running: boolean; today: number };
  activity?: ActivityItem[];
  repos?: Repo[];
  lines?: LineInfo[];
  spentTodayUsd?: number;
}

export interface ResultCard {
  headline: string;
  verdict: 'ready' | 'partial' | 'blocked';
  highlights: { icon: string; title: string; detail: string; source: number }[];
  numbers: { value: string; label: string }[];
  sources: { title: string; url: string; date: string }[];
  /** Pictures that are part of the result, e.g. the post's photos. */
  images?: string[];
  confidence: 'high' | 'medium' | 'low' | null;
  confidenceWhy: string;
  next: { label: string; detail: string } | null;
  people: { name: string; did: string }[];
  answer: string;
}

export interface HarnessState { hasKey: boolean; fromEnv: boolean }

export interface Skill { id: string; name: string; description: string; enabled: boolean; teams: string[]; bytes: number; files: number; source: 'claude' | 'mine'; sourcePath: string | null; importedAt: number }
export interface SkillsState { skills: Skill[]; available: { id: string; name: string; description: string; imported: boolean; changed: boolean }[]; claudeDir: string }
export interface SkillDetail extends Skill { text: string; fileList: string[] }

export interface DeployHost { id: 'vercel' | 'netlify' | 'github'; name: string; kind: 'host' | 'code'; domain: string; tokenUrl: string; help: string; connected: boolean; account: string | null }
export interface DeploySite { siteId: string; url: string; manageUrl: string | null; files: number; at: number }
export interface MissionDeploy {
  project: { ok: boolean; kind: 'static' | 'app' | null; label: string; dir?: string; framework?: string | null; reason?: string };
  sites: Partial<Record<'vercel' | 'netlify', DeploySite>>;
  code: { repo: string; url: string; files: number; at: number } | null;
  name: string | null;
  busy: { what: string; step: string } | null;
  error: string | null;
  /** Pre-launch testing: the phone preview, the automatic report, and your "tried it on a real phone" tick. */
  preview?: { url: string | null; qr: string | null; expiresAt: number; fingerprint: string } | null;
  report?: SiteReport | null;
  phone?: { at: number; fingerprint: string } | null;
}
export interface SiteCheck { id: string; title: string; status: 'pass' | 'warn' | 'fail'; detail: string }
export interface SiteReport {
  at: number;
  summary: { pass: number; warn: number; fail: number };
  metrics: { fastLoadMs?: number; slowLoadMs?: number; slowFcpMs?: number | null; bytes?: number; requests?: number };
  profile: { latency: number; kbps: number };
  checks: SiteCheck[];
}

export interface CareerAction { id: string; mode: string; label: string; icon: string; agent: string; input: 'job' | 'report' | 'company' | 'count' | null; about: string }
export interface CareersState { found: boolean; version: string | null; dataRoot: string | null; actions: CareerAction[] }
export interface CareerJob { url: string | null; company: string; role: string; location: string; salary: string; posted: string; report?: string; score?: number | null }
export interface CareerReport { file: string; num: string | null; company: string; role: string; score: number | null; date: string | null; url: string | null }
export interface CareerApplication { num: string; date: string; company: string; role: string; score: string; status: string; pdf: string; report: string; notes: string }
export interface CareerOverview {
  found: boolean;
  version?: string;
  dataRoot?: string;
  profile?: { name: string | null; roles: string[]; headline: string | null; hasCv: boolean };
  pipeline?: { pending: CareerJob[]; pendingCount: number; doneCount: number };
  tracker?: CareerApplication[];
  statuses?: Record<string, number>;
  reports?: CareerReport[];
  outputs?: { file: string; at: number }[];
  lastScan?: { at: string; found: number; added: number } | null;
}

export interface UsageTokens { input: number; output: number; cacheRead: number; cacheWrite: number; searches: number }
export interface UsageWindow { used: number | null; resetsAt: number | null; status: string | null }
export interface UsageLimits { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; overage: { status: string; inUse: boolean; resetsAt: number | null } | null; seenAt: number }
export interface UsagePeriod { costUsd: number; tasks: number; tokens: UsageTokens; tracked: number }
export interface UsageContextRun { id: string; title: string; agentId: string; model: string; peak: number; window: number | null; at: number }
export interface UsageSummary {
  now: number;
  periods: { today: UsagePeriod; week: UsagePeriod; all: UsagePeriod };
  days: { day: string; costUsd: number; tasks: number }[];
  models: { model: string; costUsd: number; tasks: number; tokens: UsageTokens; contextWindow: number | null }[];
  agents: { agentId: string; costUsd: number; tasks: number }[];
  topJobs: { id: string; title: string; status: string; at: number; costUsd: number; tasks: number; tokens: UsageTokens; peak: number; window: number | null }[];
  averageJobUsd: number;
  context: { recent: UsageContextRun[]; fullest: UsageContextRun | null };
  budgets: { dailyUsd: number; jobUsd: number };
  limits: UsageLimits | null;
  engine: string;
}

export interface BriefItem { name: string; price: string; description: string; image?: string }
export interface BriefImage { file: string; role: 'logo' | 'hero' | 'gallery' }
/** The owner's real details. Anything left blank becomes a marked placeholder, never an invented fact. */
export interface BriefContent {
  name: string; tagline: string; about: string; address: string; phone: string; email: string; hours: string; links: string;
  items: BriefItem[];
  sectionText: Record<string, string>;
  orderMode: 'contact' | 'form' | 'paylink' | 'catalog';
  payLink: string; delivery: string;
  images: BriefImage[];
}
export interface BriefQuestion { id: string; question: string; options: string[]; recommended: string; answer?: string }
/** What the CEO means by a short website request: the guess, adjusted and confirmed before the team builds. */
export interface SiteBrief {
  understood: string; kind: string; audience: string; goal: string; sections: string[]; vibe: string[];
  style: string; palette: string; extras: string[]; build: 'plain' | 'react' | 'vue' | 'angular';
  questions: BriefQuestion[]; assumptions: string[]; notes: string;
  content?: BriefContent;
}
export type IntakeResult = { needed: false } | { needed: true; brief: SiteBrief; source: 'ai' | 'quick'; costUsd?: number };
