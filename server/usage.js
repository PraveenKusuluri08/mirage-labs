/**
 * Usage: what the work cost and how much of the model's room it used. The Claude CLI reports tokens, each
 * model's context window and the plan's usage windows (5-hour, weekly); the harness reports tokens from the API.
 * Costs are API list prices, which is the real bill on an API key and the "equivalent value" on a Claude plan.
 */

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Token counts from an API usage object, in the shape the office stores. */
export function tokenTotals(u = {}) {
  return {
    input: n(u.input_tokens),
    output: n(u.output_tokens),
    cacheRead: n(u.cache_read_input_tokens),
    cacheWrite: n(u.cache_creation_input_tokens),
    searches: n(u.server_tool_use?.web_search_requests) + n(u.server_tool_use?.web_fetch_requests),
  };
}

/** How much one request sent to the model: this is what has to fit in the context window. */
export function promptSize(u = {}) {
  return n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens);
}

/** The CLI's per-model breakdown as a list. */
export function perModel(modelUsage = {}) {
  return Object.entries(modelUsage).map(([model, m]) => ({
    model,
    input: n(m.inputTokens),
    output: n(m.outputTokens),
    cacheRead: n(m.cacheReadInputTokens),
    cacheWrite: n(m.cacheCreationInputTokens),
    costUsd: n(m.costUSD),
    contextWindow: n(m.contextWindow) || null,
  }));
}

/** The plan's usage windows from a rate_limit_event: how full each is and when it resets. */
export function parseLimits(info, now = Date.now()) {
  if (!info || typeof info !== 'object') return null;
  const win = (w) => (w ? { used: Math.max(0, Math.min(1, n(w.utilization))), resetsAt: n(w.resetsAt) ? n(w.resetsAt) * 1000 : null, status: w.status ?? null } : null);
  const windows = info.unifiedWindows ?? {};
  const fiveHour = win(windows.five_hour) ?? (info.rateLimitType === 'five_hour' ? { used: info.status === 'rejected' ? 1 : null, resetsAt: n(info.resetsAt) * 1000 || null, status: info.status ?? null } : null);
  const sevenDay = win(windows.seven_day) ?? (String(info.rateLimitType ?? '').startsWith('seven_day') ? { used: info.status === 'rejected' ? 1 : null, resetsAt: n(info.resetsAt) * 1000 || null, status: info.status ?? null } : null);
  return {
    fiveHour,
    sevenDay,
    overage: info.overageStatus ? { status: info.overageStatus, inUse: Boolean(info.isUsingOverage || info.overageInUse), resetsAt: n(info.overageResetsAt) * 1000 || null } : null,
    seenAt: now,
  };
}

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 });
const addTokens = (a, b) => {
  for (const k of Object.keys(a)) a[k] += n(b?.[k]);
  return a;
};
const clip = (s, len) => (String(s).length > len ? `${String(s).slice(0, len - 1)}…` : String(s));

/** Everything the Usage screen shows, worked out from the finished tasks and jobs. */
export function summarize({ tasks = [], missions = [], settings = {}, now = Date.now(), limits = null }) {
  const startToday = new Date(now).setHours(0, 0, 0, 0);
  const startWeek = startToday - 6 * 86400000;
  const periods = { today: null, week: null, all: null };
  for (const k of Object.keys(periods)) periods[k] = { costUsd: 0, tasks: 0, tokens: emptyTokens(), tracked: 0 };
  const days = new Map();
  for (let i = 13; i >= 0; i--) days.set(dayKey(startToday - i * 86400000), { day: dayKey(startToday - i * 86400000), costUsd: 0, tasks: 0 });
  const models = new Map();
  const agents = new Map();
  const jobs = new Map();
  const recent = [];

  for (const t of tasks) {
    if (!['done', 'failed'].includes(t.status) || !t.finishedAt) continue;
    const cost = n(t.costUsd);
    const hasTokens = Boolean(t.tokens);
    for (const [k, since] of [['all', 0], ['week', startWeek], ['today', startToday]]) {
      if (t.finishedAt < since) continue;
      const p = periods[k];
      p.costUsd += cost;
      p.tasks += 1;
      if (hasTokens) {
        addTokens(p.tokens, t.tokens);
        p.tracked += 1;
      }
    }
    const d = days.get(dayKey(t.finishedAt));
    if (d) {
      d.costUsd += cost;
      d.tasks += 1;
    }
    for (const m of t.perModel?.length ? t.perModel : [{ model: String(t.model || 'unknown'), costUsd: cost }]) {
      const row = models.get(m.model) ?? { model: m.model, costUsd: 0, tasks: 0, tokens: emptyTokens(), contextWindow: null };
      row.costUsd += n(m.costUsd);
      row.tasks += 1;
      addTokens(row.tokens, { input: m.input, output: m.output, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite });
      row.contextWindow = m.contextWindow ?? row.contextWindow;
      models.set(m.model, row);
    }
    if (t.agentId) {
      const a = agents.get(t.agentId) ?? { agentId: t.agentId, costUsd: 0, tasks: 0 };
      a.costUsd += cost;
      a.tasks += 1;
      agents.set(t.agentId, a);
    }
    if (t.missionId) {
      const j = jobs.get(t.missionId) ?? { costUsd: 0, tasks: 0, tokens: emptyTokens(), peak: 0, window: null };
      j.costUsd += cost;
      j.tasks += 1;
      if (hasTokens) addTokens(j.tokens, t.tokens);
      j.peak = Math.max(j.peak, n(t.peakContext));
      j.window = t.contextWindow ?? j.window;
      jobs.set(t.missionId, j);
    }
    if (t.peakContext) recent.push({ id: t.id, title: clip(t.title ?? '', 70), agentId: t.agentId, model: String(t.model || ''), peak: n(t.peakContext), window: t.contextWindow ?? null, at: t.finishedAt });
  }

  const missionById = new Map(missions.map((m) => [m.id, m]));
  const topJobs = [...jobs.entries()]
    .map(([id, j]) => ({ id, title: clip(String(missionById.get(id)?.prompt ?? 'Job').split('\n')[0], 80), status: missionById.get(id)?.status ?? 'done', at: missionById.get(id)?.createdAt ?? 0, ...j }))
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, 8);
  const finishedJobs = topJobs.length ? [...jobs.values()].filter((j) => j.costUsd > 0) : [];
  const ctx = recent.sort((a, b) => b.at - a.at).slice(0, 10);
  const pct = (r) => (r.window ? r.peak / r.window : null);
  const fullest = ctx.reduce((best, r) => (pct(r) != null && (best == null || pct(r) > pct(best)) ? r : best), null);

  return {
    now,
    periods,
    days: [...days.values()],
    models: [...models.values()].sort((a, b) => b.costUsd - a.costUsd),
    agents: [...agents.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 8),
    topJobs,
    averageJobUsd: finishedJobs.length ? finishedJobs.reduce((s, j) => s + j.costUsd, 0) / finishedJobs.length : 0,
    context: { recent: ctx, fullest },
    budgets: { dailyUsd: n(settings.dailyBudgetUsd), jobUsd: n(settings.jobBudgetUsd) },
    limits,
    engine: settings.engine ?? 'cli',
  };
}
