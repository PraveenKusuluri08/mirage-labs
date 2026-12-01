import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import { perModel, promptSize, tokenTotals } from './usage.js';

export const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';

export class AbortError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortError';
  }
}

/**
 * Environment for a `claude` child process. API keys are stripped so the CLI
 * authenticates with the subscription login stored in the account's config dir.
 */
export function claudeEnv(account) {
  const env = { ...process.env };
  if (!process.env.OFFICE_ALLOW_API_KEY) {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  if (account?.configDir) env.CLAUDE_CONFIG_DIR = account.configDir;
  return env;
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : JSON.stringify(c)))
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content);
}

const LIMIT_RE = /(session|usage|weekly|rate) limit|hit your .*limit|limit reached|resets \d/i;
const AUTH_RE = /authenticat|log ?in|oauth|credential/i;

/** How long a call may go without any output before it is treated as hung. */
export const IDLE_MS = Number(process.env.MIRAGE_IDLE_MS) || 12 * 60 * 1000;

export function classifyError(message) {
  const err = new Error(message);
  if (LIMIT_RE.test(message)) err.code = 'USAGE_LIMIT';
  else if (AUTH_RE.test(message)) err.code = 'AUTH';
  else if (/effort/i.test(message)) err.code = 'EFFORT';
  return err;
}

/**
 * Runs one headless Claude Code session and streams its events.
 * `lean` swaps Claude Code's large default system prompt, MCP servers and skills
 * for a short custom prompt, which makes calls much cheaper and faster.
 * Resolves with { text, structured, costUsd, durationMs, numTurns, model }.
 */
export function runClaude({
  prompt,
  system,
  lean = true,
  tools = [],
  model,
  effort,
  schema,
  cwd,
  account,
  restricted,
  mcpConfig,
  mcpAllow = [],
  disallow = [],
  addDirs = [],
  chrome,
  onEvent = () => {},
  signal,
  idleMs = IDLE_MS,
}) {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--permission-prompts', 'none',
  ];
  if (system) args.push(lean ? '--system-prompt' : '--append-system-prompt', system);
  if (lean || mcpConfig) args.push('--strict-mcp-config', '--disable-slash-commands');
  if (mcpConfig) args.push('--mcp-config', mcpConfig);
  if (chrome) args.push('--chrome');
  const allowed = [...tools];
  if (mcpConfig) allowed.push(...mcpAllow);
  if (tools.length) args.push('--tools', tools.join(','));
  if (allowed.length) args.push('--allowedTools', allowed.join(','));
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  if (restricted) args.push('--restricted');
  // Folders outside the working one the agent may also use (career-ops keeps its code apart from your data).
  for (const d of addDirs) args.push('--add-dir', d);
  // Hard limits the agent cannot talk its way around, e.g. no git commit or push in code jobs.
  if (disallow.length) args.push('--disallowedTools', ...disallow);

  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());

    const child = spawn(CLAUDE_BIN, args, { cwd, env: claudeEnv(account), stdio: ['pipe', 'pipe', 'pipe'] });
    let result = null;
    let structured = null;
    let lastText = '';
    let stderr = '';
    let usedModel = model || null;
    let peakPrompt = 0;
    let lastPrompt = 0;

    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort, { once: true });

    // A call that goes silent (a dropped connection the CLI never notices) would hold the job forever.
    // Any line of output counts as alive; long tool runs still stream, and Bash itself stops at 10 minutes.
    let heardAt = Date.now();
    let stalled = false;
    const watchdog = idleMs > 0 ? setInterval(() => {
      if (Date.now() - heardAt < idleMs) return;
      stalled = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, Math.min(15000, idleMs)) : null;
    watchdog?.unref();
    child.stdout.on('data', () => { heardAt = Date.now(); });

    child.stdin.on('error', () => {});
    child.stdin.end(prompt);

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === 'system' && msg.subtype === 'init') {
        usedModel = msg.model;
        onEvent({ kind: 'system', text: `Session started · ${msg.model}`, model: msg.model });
      } else if (msg.type === 'rate_limit_event') {
        onEvent({ kind: 'limits', info: msg.rate_limit_info });
      } else if (msg.type === 'assistant') {
        if (msg.message?.usage) {
          lastPrompt = promptSize(msg.message.usage);
          peakPrompt = Math.max(peakPrompt, lastPrompt);
        }
        for (const block of msg.message?.content ?? []) {
          if (block.type === 'text' && block.text?.trim()) {
            lastText = block.text;
            onEvent({ kind: 'text', text: block.text });
          } else if (block.type === 'thinking' && block.thinking?.trim()) {
            onEvent({ kind: 'thinking', text: block.thinking });
          } else if (block.type === 'tool_use') {
            if (block.name === 'StructuredOutput') structured = block.input;
            onEvent({ kind: 'tool_use', id: block.id, name: block.name, input: block.input });
          }
        }
      } else if (msg.type === 'user') {
        const content = msg.message?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === 'tool_result') {
              onEvent({
                kind: 'tool_result',
                toolUseId: block.tool_use_id,
                text: toolResultText(block.content),
                isError: Boolean(block.is_error),
              });
            }
          }
        }
      } else if (msg.type === 'result') {
        result = msg;
      }
    });

    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-8000);
    });

    child.on('error', (err) => {
      clearInterval(watchdog);
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`Could not start "${CLAUDE_BIN}": ${err.message}`));
    });

    child.on('close', (code) => {
      clearInterval(watchdog);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new AbortError());
      if (stalled) {
        const err = new Error(`Claude went quiet for ${Math.round(idleMs / 60000)} minutes, so the call was stopped`);
        err.code = 'STALLED';
        return reject(err);
      }
      if (!result) return reject(classifyError(stderr.trim() || `claude exited with code ${code}`));
      if (result.is_error) {
        return reject(classifyError(result.result || result.terminal_reason || 'Claude returned an error'));
      }
      const models = Object.keys(result.modelUsage ?? {});
      resolve({
        text: result.result || lastText,
        structured: result.structured_output ?? structured,
        costUsd: result.total_cost_usd ?? 0,
        durationMs: result.duration_ms ?? 0,
        numTurns: result.num_turns ?? 0,
        model: models.length ? models.join(', ') : usedModel,
        tokens: tokenTotals(result.usage),
        perModel: perModel(result.modelUsage),
        peakContext: peakPrompt || null,
        lastContext: lastPrompt || null,
        contextWindow: Math.max(0, ...Object.values(result.modelUsage ?? {}).map((m) => Number(m.contextWindow) || 0)) || null,
      });
    });
  });
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new AbortError());
    }, { once: true });
  });

function writeSimulatedFile(cwd, rel, body) {
  if (!cwd || !rel || typeof body !== 'string') return;
  const root = path.resolve(cwd);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return;
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

/** Simulated run used in demo mode (MOCK=1); never calls Claude. */
export async function runMock({ mock = {}, model, cwd, onEvent = () => {}, signal }) {
  const started = Date.now();
  const label = `simulated ${model || 'default'}`;
  onEvent({ kind: 'system', text: `Session started · ${label}`, model: label });
  await sleep(400 + Math.random() * 500, signal);
  if (mock.intro) onEvent({ kind: 'text', text: mock.intro });
  let n = 0;
  for (const step of mock.steps ?? []) {
    await sleep(500 + Math.random() * 900, signal);
    const id = `mock_${Date.now()}_${n++}`;
    onEvent({ kind: 'tool_use', id, name: step.tool, input: step.input });
    if (step.tool === 'Write') writeSimulatedFile(cwd, step.input?.file_path, step.body);
    await sleep(400 + Math.random() * 700, signal);
    onEvent({ kind: 'tool_result', toolUseId: id, text: step.result ?? 'ok', isError: false });
  }
  await sleep(300 + Math.random() * 500, signal);
  if (mock.structured) {
    onEvent({ kind: 'tool_use', id: `mock_so_${Date.now()}`, name: 'StructuredOutput', input: mock.structured });
  }
  if (mock.text) onEvent({ kind: 'text', text: mock.text });
  return { text: mock.text ?? '', structured: mock.structured ?? null, costUsd: 0, durationMs: Date.now() - started, numTurns: 1, model: label };
}
