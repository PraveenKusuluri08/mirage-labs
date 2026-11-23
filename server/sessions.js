import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Your Claude Code sessions, the ones you run in terminals, shown next to the office. Read from the
 * transcripts Claude Code already writes to ~/.claude/projects; nothing is copied. Each project is a
 * room and each recent session a desk with a status: working, your move, blocked or idle. A message
 * resumes that exact session in its own folder with `claude -p --resume`.
 */

const RECENT_DAYS = 7;
const TAIL_BYTES = 512 * 1024;
const FEED_BYTES = 2 * 1024 * 1024;
const HEAD_BYTES = 128 * 1024;
const WORKING_FOR_MS = 2 * 60 * 1000;
const YOUR_MOVE_FOR_MS = 24 * 60 * 60 * 1000;

function readSlice(file, start, length) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, start);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Parsed records from the end of a transcript. A partial first line is dropped; large files are never read whole. */
export function tailRecords(file, bytes = TAIL_BYTES) {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - bytes);
  const lines = readSlice(file, start, size - start).split('\n');
  if (start > 0) lines.shift();
  return parseLines(lines);
}

function headRecords(file) {
  const lines = readSlice(file, 0, HEAD_BYTES).split('\n');
  lines.pop();
  return parseLines(lines);
}

function parseLines(lines) {
  const out = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {}
  }
  return out;
}

const ts = (r) => (r?.timestamp ? Date.parse(r.timestamp) : 0);
const contentOf = (r) => r?.message?.content;
const isToolResult = (r) => Array.isArray(contentOf(r)) && contentOf(r).some((c) => c.type === 'tool_result');
const promptText = (r) => {
  const c = contentOf(r);
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter((x) => x.type === 'text').map((x) => x.text).join(' ');
  return '';
};
/** A typed prompt, not a tool result or an injected reminder. */
const isPrompt = (r) => r.type === 'user' && !r.isMeta && !isToolResult(r) && promptText(r).trim() && !/^<(command|local-command|system)/.test(promptText(r).trim());

/**
 * Working, your move, blocked or idle, from the last records of a transcript.
 * Mid-turn sessions that go quiet decay to idle, and so does a very old "your move".
 */
export function statusOf(records, now = Date.now()) {
  const turn = records.filter((r) => (r.type === 'user' || r.type === 'assistant' || r.type === 'system') && !r.isSidechain);
  const last = turn.at(-1);
  if (!last) return { status: 'idle', at: 0 };
  const at = Math.max(...turn.slice(-5).map(ts));
  const age = now - at;
  if (last.type === 'system' && (last.preventedContinuation || last.hookErrors?.length)) {
    // A stop hook that reported errors but let the turn end is a finished turn, not a block.
    return { status: last.preventedContinuation ? 'blocked' : age < YOUR_MOVE_FOR_MS ? 'waiting' : 'idle', at, why: last.stopReason || (last.hookErrors?.[0] ?? null) };
  }
  const lastAssistant = [...turn].reverse().find((r) => r.type === 'assistant');
  if (lastAssistant?.isApiErrorMessage && lastAssistant === turn.filter((r) => r.type !== 'system').at(-1)) {
    return { status: 'blocked', at, why: promptText(lastAssistant).slice(0, 160) };
  }
  const lastMsg = turn.filter((r) => r.type !== 'system').at(-1);
  const midTurn = lastMsg?.type === 'user' || lastMsg?.message?.stop_reason === 'tool_use';
  if (midTurn) return { status: age < WORKING_FOR_MS ? 'working' : 'idle', at };
  return { status: age < YOUR_MOVE_FOR_MS ? 'waiting' : 'idle', at };
}

/** One line for a tool call: the command, the file, or the pattern. */
export function describeTool(name, input = {}) {
  const base = (p) => String(p ?? '').split('/').filter(Boolean).at(-1) ?? '';
  if (name === 'Bash') return `Ran ${String(input.command ?? '').split('\n')[0].slice(0, 120)}`;
  if (name === 'Read') return `Read ${base(input.file_path)}`;
  if (name === 'Edit' || name === 'MultiEdit') return `Edited ${base(input.file_path)}`;
  if (name === 'Write') return `Wrote ${base(input.file_path)}`;
  if (name === 'Grep') return `Searched for ${String(input.pattern ?? '').slice(0, 60)}`;
  if (name === 'Glob') return `Looked for ${String(input.pattern ?? '').slice(0, 60)}`;
  if (name === 'WebFetch' || name === 'WebSearch') return `${name === 'WebFetch' ? 'Opened' : 'Searched the web for'} ${String(input.url ?? input.query ?? '').slice(0, 80)}`;
  if (name === 'Task' || name === 'Agent') return `Started a helper: ${String(input.description ?? '').slice(0, 80)}`;
  return `Used ${name.replace(/^mcp__[^_]+__/, '')}`;
}

/** The readable steps of a session: what you said, what Claude said, and each tool call. */
export function stepsOf(records, limit = 80) {
  const steps = [];
  for (const r of records) {
    if (r.isSidechain) continue;
    if (isPrompt(r)) steps.push({ t: ts(r), who: 'you', text: promptText(r).trim().slice(0, 2000) });
    else if (r.type === 'assistant' && Array.isArray(contentOf(r))) {
      for (const c of contentOf(r)) {
        if (c.type === 'text' && c.text.trim()) steps.push({ t: ts(r), who: 'claude', text: c.text.trim().slice(0, 4000) });
        if (c.type === 'tool_use') steps.push({ t: ts(r), who: 'tool', text: describeTool(c.name, c.input) });
      }
    } else if (r.type === 'system' && r.subtype === 'stop_hook_summary' && r.hookErrors?.length) {
      steps.push({ t: ts(r), who: 'error', text: `Hook error: ${String(r.hookErrors[0]).slice(0, 300)}` });
    }
  }
  return steps.slice(-limit);
}

function titleOf(head, tail) {
  const all = [...tail].reverse().concat(head);
  const named = all.find((r) => r.type === 'custom-title' || r.type === 'ai-title' || r.type === 'summary');
  if (named) return named.customTitle || named.aiTitle || named.summary;
  const first = head.find(isPrompt);
  return first ? promptText(first).trim().replace(/\s+/g, ' ').slice(0, 80) : 'Untitled session';
}

export class ClaudeSessions {
  constructor({ root = path.join(os.homedir(), '.claude', 'projects'), claudeBin = 'claude', hide = [] } = {}) {
    this.root = root;
    this.claudeBin = claudeBin;
    this.hide = hide.map((p) => path.resolve(p));
    this.cache = new Map();
    this.runs = new Map();
  }

  /** Mirage's own jobs also write transcripts; those belong to the office, not this list. */
  hidden(cwd) {
    return !cwd || this.hide.some((h) => cwd === h || cwd.startsWith(h + path.sep));
  }

  summarize(file) {
    const st = fs.statSync(file);
    const hit = this.cache.get(file);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.summary;
    const tail = tailRecords(file);
    const head = st.size > TAIL_BYTES ? headRecords(file) : tail;
    const cwd = tail.findLast((r) => r.cwd)?.cwd ?? head.find((r) => r.cwd)?.cwd ?? null;
    const lastSaid = [...tail].reverse().find((r) => r.type === 'assistant' && Array.isArray(contentOf(r)) && contentOf(r).some((c) => c.type === 'text' && c.text.trim()));
    const s = statusOf(tail);
    const summary = {
      id: path.basename(file, '.jsonl'),
      cwd,
      project: cwd ? path.basename(cwd) : path.basename(path.dirname(file)),
      title: titleOf(head, tail),
      status: s.status,
      why: s.why ?? null,
      lastAt: s.at || st.mtimeMs,
      lastText: lastSaid ? contentOf(lastSaid).filter((c) => c.type === 'text').map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '',
      branch: tail.findLast((r) => r.gitBranch)?.gitBranch ?? null,
      file,
    };
    this.cache.set(file, { size: st.size, mtimeMs: st.mtimeMs, summary });
    return summary;
  }

  /** Recent sessions grouped into rooms by project. The newest session of a project always keeps its room. */
  list(now = Date.now()) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(this.root, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      return { rooms: [], counts: { working: 0, waiting: 0, blocked: 0, idle: 0 } };
    }
    const rooms = new Map();
    for (const d of dirs) {
      const dir = path.join(this.root, d.name);
      let files = [];
      try {
        files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f: path.join(dir, f), m: fs.statSync(path.join(dir, f)).mtimeMs }));
      } catch {
        continue;
      }
      files.sort((a, b) => b.m - a.m);
      const keep = files.filter((x, i) => i === 0 || now - x.m < RECENT_DAYS * 86400000).filter((x) => now - x.m < 30 * 86400000);
      for (const { f } of keep) {
        let s;
        try {
          s = this.summarize(f);
        } catch {
          continue;
        }
        if (this.hidden(s.cwd)) continue;
        const run = this.runs.get(s.id);
        const desk = { ...s, file: undefined, status: run ? 'working' : s.status, driving: Boolean(run) };
        const key = s.cwd ?? d.name;
        if (!rooms.has(key)) rooms.set(key, { cwd: s.cwd, name: s.project, desks: [] });
        rooms.get(key).desks.push(desk);
      }
    }
    const order = { blocked: 0, waiting: 1, working: 2, idle: 3 };
    const list = [...rooms.values()].map((r) => ({ ...r, desks: r.desks.sort((a, b) => order[a.status] - order[b.status] || b.lastAt - a.lastAt) }));
    list.sort((a, b) => order[a.desks[0].status] - order[b.desks[0].status] || b.desks[0].lastAt - a.desks[0].lastAt);
    const counts = { working: 0, waiting: 0, blocked: 0, idle: 0 };
    for (const r of list) for (const d of r.desks) counts[d.status] += 1;
    return { rooms: list, counts };
  }

  find(id) {
    if (!/^[\w-]{8,80}$/.test(String(id))) throw Object.assign(new Error('No such session'), { status: 404 });
    for (const d of fs.readdirSync(this.root)) {
      const f = path.join(this.root, d, `${id}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
    throw Object.assign(new Error('No such session'), { status: 404 });
  }

  /** The session's summary and its last steps. */
  feed(id) {
    const file = this.find(id);
    const s = this.summarize(file);
    const run = this.runs.get(id);
    return { ...s, file: undefined, status: run ? 'working' : s.status, driving: Boolean(run), steps: stepsOf(tailRecords(file, FEED_BYTES)), runError: this.lastErrors?.get(id) ?? null };
  }

  /**
   * Sends a message: resumes this exact session in its own folder. Runs with Claude Code's normal
   * permissions, so anything that would need a yes in a terminal is refused rather than allowed.
   */
  send(id, text, onDone = () => {}) {
    const msg = String(text ?? '').trim();
    if (!msg) throw new Error('Type a message first');
    if (msg.length > 20000) throw new Error('That message is too long');
    if (this.runs.has(id)) throw new Error('This session is already working. Stop it first, or wait.');
    const s = this.summarize(this.find(id));
    if (!s.cwd || !fs.existsSync(s.cwd)) throw new Error('This session’s project folder is gone');
    const child = spawn(this.claudeBin, ['-p', '--resume', id, '--output-format', 'json'], { cwd: s.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    let err = '';
    let out = '';
    child.stdout.on('data', (d) => { out = (out + d).slice(-20000); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.stdin.end(msg);
    (this.lastErrors ??= new Map()).delete(id);
    this.runs.set(id, child);
    child.on('close', (code, signal) => {
      this.runs.delete(id);
      this.cache.clear();
      let failed = code !== 0 && !signal ? (err.trim() || `Claude stopped with code ${code}`) : null;
      try {
        const res = JSON.parse(out);
        if (res.is_error) failed = res.result || failed || 'Claude reported an error';
      } catch {}
      if (failed) this.lastErrors.set(id, failed.slice(0, 400));
      onDone();
    });
    child.on('error', (e) => {
      this.runs.delete(id);
      this.lastErrors.set(id, e.message);
      onDone();
    });
    return { ok: true };
  }

  stop(id) {
    const child = this.runs.get(id);
    if (!child) return { ok: false };
    child.kill('SIGINT');
    setTimeout(() => this.runs.has(id) && child.kill('SIGKILL'), 4000);
    return { ok: true };
  }
}
