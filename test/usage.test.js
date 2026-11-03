import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLimits, perModel, promptSize, summarize, tokenTotals } from '../server/usage.js';

const NOW = new Date('2026-10-28T15:00:00').getTime();
const at = (daysAgo, h = 10) => new Date(new Date(NOW).setHours(h, 0, 0, 0) - daysAgo * 86400000).getTime();

test('tokens and prompt size come from an API usage object', () => {
  const u = { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 21709, cache_creation_input_tokens: 19038, server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 } };
  assert.deepEqual(tokenTotals(u), { input: 2, output: 4, cacheRead: 21709, cacheWrite: 19038, searches: 3 });
  assert.equal(promptSize(u), 40749);
  assert.deepEqual(tokenTotals(undefined), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 });
});

test('perModel reads the CLI breakdown with each model’s context window', () => {
  const [m] = perModel({ 'claude-haiku-5-5': { inputTokens: 2, outputTokens: 4, cacheReadInputTokens: 10, cacheCreationInputTokens: 5, costUSD: 0.004, contextWindow: 1000000 } });
  assert.deepEqual([m.model, m.costUsd, m.contextWindow, m.cacheRead], ['claude-haiku-5-5', 0.004, 1000000, 10]);
});

test('parseLimits reads the plan windows and extra usage', () => {
  const l = parseLimits({
    status: 'rejected', resetsAt: 1793216400, rateLimitType: 'five_hour', overageStatus: 'allowed', overageResetsAt: 1793491200, isUsingOverage: true,
    unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1793216400, status: 'rejected' }, seven_day: { utilization: 0.56, resetsAt: 1793397600, status: 'allowed' } },
  }, 5);
  assert.deepEqual([l.fiveHour.used, l.fiveHour.resetsAt, l.sevenDay.used, l.overage.inUse, l.seenAt], [1, 1793216400000, 0.56, true, 5]);
  // Without the windows, the single reported type still fills its bar.
  assert.equal(parseLimits({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1 }).fiveHour.used, 1);
  assert.equal(parseLimits(null), null);
});

test('summarize adds up money by period, day, model, teammate and job', () => {
  const tasks = [
    { id: 't1', missionId: 'm1', agentId: 'lena', status: 'done', title: 'Evaluate', finishedAt: at(0), costUsd: 5, model: 'claude-opus-5-5', tokens: { input: 10, output: 20, cacheRead: 100, cacheWrite: 50, searches: 0 }, peakContext: 200000, contextWindow: 1000000, perModel: [{ model: 'claude-opus-5-5', costUsd: 4.5, input: 10, output: 20, cacheRead: 100, cacheWrite: 50, contextWindow: 1000000 }, { model: 'claude-haiku-5-5', costUsd: 0.5, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, contextWindow: 1000000 }] },
    { id: 't2', missionId: 'm1', agentId: 'maya', status: 'done', title: 'Plan', finishedAt: at(3), costUsd: 1, model: 'claude-sonnet-5-5' },
    { id: 't3', missionId: 'm2', agentId: 'maya', status: 'done', title: 'Old', finishedAt: at(20), costUsd: 2, model: 'claude-sonnet-5-5' },
    { id: 't4', missionId: 'm2', agentId: 'maya', status: 'running', title: 'Not done', finishedAt: null, costUsd: 99 },
  ];
  const missions = [{ id: 'm1', prompt: 'Evaluate a job\n\nlink', status: 'done', createdAt: 1 }, { id: 'm2', prompt: 'Old job', status: 'done', createdAt: 2 }];
  const u = summarize({ tasks, missions, settings: { dailyBudgetUsd: 10, jobBudgetUsd: 3, engine: 'cli' }, now: NOW });
  assert.deepEqual([u.periods.today.costUsd, u.periods.week.costUsd, u.periods.all.costUsd], [5, 6, 8]);
  assert.deepEqual([u.periods.today.tracked, u.periods.all.tracked, u.periods.all.tokens.cacheRead], [1, 1, 100]);
  assert.equal(u.days.length, 14);
  assert.equal(u.days.at(-1).costUsd, 5);
  assert.deepEqual(u.models.map((m) => [m.model, m.costUsd]), [['claude-opus-5-5', 4.5], ['claude-sonnet-5-5', 3], ['claude-haiku-5-5', 0.5]]);
  assert.deepEqual(u.topJobs.map((j) => [j.title, j.costUsd, j.tasks]), [['Evaluate a job', 6, 2], ['Old job', 2, 1]]);
  assert.equal(u.averageJobUsd, 4);
  assert.deepEqual([u.context.fullest.peak, u.context.fullest.window], [200000, 1000000]);
  assert.deepEqual(u.budgets, { dailyUsd: 10, jobUsd: 3 });
  assert.equal(u.agents[0].agentId, 'lena');
});
