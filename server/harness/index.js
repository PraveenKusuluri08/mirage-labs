import fs from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { AbortError } from '../claudeRunner.js';
import { connect } from '../mcpClient.js';
import { ToolError, definitions, runTool } from './tools.js';
import { promptSize, tokenTotals } from '../usage.js';

/**
 * The Mirage harness: Mirage Labs' own agent loop on the Claude API, in place of a Claude Code
 * process per agent. It takes the same spec runClaude takes and resolves with the same shape
 * ({ text, structured, costUsd, durationMs, numTurns, model }), so the office runs on either.
 *
 * One task = one loop: send the conversation, stream the reply, run the tools it asks for
 * (files, commands, connected apps; web search and fetch run on Anthropic's side), send the
 * results back, until the agent finishes. Pays per token with a Claude API key.
 */

const SHORT = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-1' };

/** The office's model names ("sonnet", "opus") to API model ids. Full ids pass through. */
export function resolveModel(model) {
  const m = String(model ?? '').trim().toLowerCase();
  if (!m) return 'claude-opus-5-5';
  if (SHORT[m]) return SHORT[m];
  if (m.startsWith('claude-')) return m;
  const fam = Object.keys(SHORT).find((k) => m.includes(k));
  return fam ? SHORT[fam] : 'claude-opus-5-5';
}

// $ per million tokens: input, output, cache read, cache write. Web search is $10 per 1,000.
const PRICES = {
  'claude-fable': [10, 50, 0.25, 12.5],
  'claude-opus': [4, 20, 0.2, 5],
  'claude-sonnet': [2, 10, 0.2, 2.5],
  'claude-haiku': [0.1, 0.5, 0.01, 0.125],
};

export function costOf(model, u = {}) {
  const fam = Object.keys(PRICES).find((k) => model.startsWith(k)) ?? 'claude-opus';
  const [inp, out, read, write] = PRICES[fam];
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  return ((u.input_tokens ?? 0) * inp + (u.output_tokens ?? 0) * out + (u.cache_read_input_tokens ?? 0) * read + (u.cache_creation_input_tokens ?? 0) * write) / 1e6 + searches * 0.01;
}

/** Structured outputs accept a subset of JSON Schema: every object closed, no numeric or length limits. */
export function apiSchema(schema) {
  const DROP = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'pattern', 'default', 'examples']);
  const walk = (s) => {
    if (Array.isArray(s)) return s.map(walk);
    if (!s || typeof s !== 'object') return s;
    const out = {};
    for (const [k, v] of Object.entries(s)) if (!DROP.has(k)) out[k] = k === 'properties' ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, walk(pv)])) : walk(v);
    if (out.type === 'object' || out.properties) {
      out.additionalProperties = false;
      out.properties ??= {};
    }
    return out;
  };
  return walk(schema);
}

/** Tool names must match ^[a-zA-Z0-9_-]{1,64}$. */
const toolName = (s) => s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

/** Connected apps from the task's --mcp-config file, as tools. Their approval proxy still decides on writes. */
async function openConnectors(mcpConfig, allow) {
  if (!mcpConfig) return { defs: [], call: null, close: () => {} };
  const servers = JSON.parse(fs.readFileSync(mcpConfig, 'utf8')).mcpServers ?? {};
  const links = [];
  const route = new Map();
  const defs = [];
  for (const [id, cfg] of Object.entries(servers)) {
    let link;
    try {
      link = await connect(cfg);
    } catch {
      continue;
    }
    links.push(link);
    const listed = await link.request('tools/list', {}).catch(() => ({ tools: [] }));
    for (const t of listed.tools ?? []) {
      const full = `mcp__${id}__${t.name}`;
      if (!allow.some((a) => a === full || a === `mcp__${id}`)) continue;
      const name = toolName(full);
      route.set(name, { link, tool: t.name, shown: full });
      defs.push({ name, description: String(t.description ?? '').slice(0, 1000) || t.name, input_schema: t.inputSchema?.type ? t.inputSchema : { type: 'object', properties: {} } });
    }
  }
  const call = async (name, input) => {
    const r = route.get(name);
    if (!r) return null;
    const res = await r.link.request('tools/call', { name: r.tool, arguments: input ?? {} }, 10 * 60_000);
    const text = (res?.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n') || '(no output)';
    if (res?.isError) throw new ToolError(text);
    return text;
  };
  return { defs, call, route, close: () => links.forEach((l) => l.close()) };
}

function apiError(err) {
  if (err instanceof Anthropic.AuthenticationError) return Object.assign(new Error('The Claude API key was refused. Check it in Settings → Engine.'), { code: 'AUTH' });
  if (err instanceof Anthropic.PermissionDeniedError) return Object.assign(new Error(`The Claude API refused this: ${err.message}`), { code: 'AUTH' });
  if (err instanceof Anthropic.RateLimitError) return Object.assign(new Error('The Claude API is rate limiting this key. Try again in a minute.'), { code: 'RATE' });
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(err.message)) return Object.assign(new Error('Your Claude API credit has run out. Add credit at platform.claude.com → Billing.'), { code: 'BUDGET' });
    if (/effort/i.test(err.message)) return Object.assign(new Error(err.message), { code: 'EFFORT' });
  }
  return err instanceof Error ? err : new Error(String(err));
}

/** What the office's activity view should show for a server-side tool call. */
function shownServerTool(block) {
  if (block.name === 'web_search') return { name: 'WebSearch', input: { query: block.input?.query } };
  if (block.name === 'web_fetch') return { name: 'WebFetch', input: { url: block.input?.url } };
  return { name: block.name, input: block.input };
}

function serverResultText(block) {
  const c = block.content;
  if (Array.isArray(c)) return c.slice(0, 8).map((r) => `${r.title ?? ''} ${r.url ?? ''}`.trim()).join('\n') || 'No results';
  if (c?.error_code) return `Error: ${c.error_code}`;
  if (c?.url) return `Fetched ${c.url}`;
  return 'Done';
}

export async function runHarness({
  prompt,
  system,
  tools = [],
  model,
  effort,
  schema,
  cwd,
  mcpConfig,
  mcpAllow = [],
  disallow = [],
  apiKey,
  maxTurns = 80,
  onEvent = () => {},
  signal,
  client: injected,
}) {
  if (signal?.aborted) throw new AbortError();
  if (!apiKey && !injected) throw Object.assign(new Error('The Mirage harness needs a Claude API key. Add one in Settings → Engine.'), { code: 'AUTH' });
  const started = Date.now();
  const client = injected ?? new Anthropic({ apiKey, maxRetries: 3 });
  const id = resolveModel(model);
  const haiku = id.startsWith('claude-haiku');
  const connectors = await openConnectors(mcpConfig, mcpAllow);
  const local = definitions(tools);
  const serverTools = [
    tools.includes('WebSearch') && { type: haiku ? 'web_search_20250305' : 'web_search_20260209', name: 'web_search', max_uses: 8 },
    tools.includes('WebFetch') && { type: haiku ? 'web_fetch_20250910' : 'web_fetch_20260209', name: 'web_fetch', max_uses: 10 },
  ].filter(Boolean);
  const apiTools = [...local, ...connectors.defs, ...serverTools];
  const outputConfig = {
    ...(effort ? { effort } : {}),
    ...(schema ? { format: { type: 'json_schema', schema: apiSchema(schema) } } : {}),
  };
  const messages = [{ role: 'user', content: prompt }];
  const usage = {};
  let cost = 0;
  let turns = 0;
  let finalText = '';
  let peakPrompt = 0;
  let lastPrompt = 0;
  onEvent({ kind: 'system', text: `Session started · ${id} (Mirage harness)`, model: id });

  try {
    for (;;) {
      if (++turns > maxTurns) throw new Error(`Stopped after ${maxTurns} steps without finishing`);
      let message;
      try {
        const stream = client.messages.stream({
          model: id,
          max_tokens: 32000,
          system: system || 'You are a helpful, careful assistant.',
          cache_control: { type: 'ephemeral' },
          messages,
          ...(apiTools.length ? { tools: apiTools } : {}),
          ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        }, { signal });
        message = await stream.finalMessage();
      } catch (err) {
        if (signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw new AbortError();
        throw apiError(err);
      }
      cost += costOf(id, message.usage);
      lastPrompt = promptSize(message.usage);
      peakPrompt = Math.max(peakPrompt, lastPrompt);
      for (const [k, v] of Object.entries(message.usage ?? {})) if (typeof v === 'number') usage[k] = (usage[k] ?? 0) + v;

      const toolUses = [];
      const texts = [];
      for (const block of message.content) {
        if (block.type === 'text' && block.text.trim()) {
          texts.push(block.text);
          onEvent({ kind: 'text', text: block.text });
        } else if (block.type === 'thinking' && block.thinking?.trim()) {
          onEvent({ kind: 'thinking', text: block.thinking });
        } else if (block.type === 'tool_use') {
          toolUses.push(block);
          onEvent({ kind: 'tool_use', id: block.id, name: connectors.route?.get(block.name)?.shown ?? block.name, input: block.input });
        } else if (block.type === 'server_tool_use') {
          onEvent({ kind: 'tool_use', id: block.id, ...shownServerTool(block) });
        } else if (block.type.endsWith('_tool_result') && block.tool_use_id) {
          onEvent({ kind: 'tool_result', toolUseId: block.tool_use_id, text: serverResultText(block), isError: Boolean(block.content?.error_code) });
        }
      }
      if (texts.length) finalText = texts.join('\n\n');

      if (message.stop_reason === 'refusal') throw new Error('Claude declined this request.');
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content });
        continue;
      }
      if (!toolUses.length) {
        if (message.stop_reason === 'max_tokens' && !finalText) throw new Error('The reply was too long and got cut off');
        break;
      }
      if (message.stop_reason === 'max_tokens') throw new Error('A tool call was cut off because the reply was too long');

      messages.push({ role: 'assistant', content: message.content });
      // Run this turn's tool calls together and send every result back in one message.
      const results = await Promise.all(toolUses.map(async (t) => {
        let content;
        let isError = false;
        try {
          content = (await connectors.call?.(t.name, t.input)) ?? await runTool(t.name, t.input, { root: cwd, deny: disallow, signal });
        } catch (err) {
          if (signal?.aborted) throw new AbortError();
          content = err instanceof ToolError ? err.message : `Error: ${err.message}`;
          isError = true;
        }
        onEvent({ kind: 'tool_result', toolUseId: t.id, text: content, isError });
        return { type: 'tool_result', tool_use_id: t.id, content, ...(isError ? { is_error: true } : {}) };
      }));
      messages.push({ role: 'user', content: results });
    }
  } finally {
    connectors.close();
  }

  let structured = null;
  if (schema && finalText) {
    try {
      structured = JSON.parse(finalText.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      structured = null;
    }
  }
  return { text: finalText, structured, costUsd: cost, durationMs: Date.now() - started, numTurns: turns, model: id, usage, tokens: tokenTotals(usage), perModel: [{ model: id, ...Object.fromEntries(Object.entries(tokenTotals(usage)).filter(([k]) => k !== 'searches')), costUsd: cost, contextWindow: null }], peakContext: peakPrompt || null, lastContext: lastPrompt || null, contextWindow: null };
}
