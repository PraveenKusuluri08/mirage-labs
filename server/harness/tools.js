import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The Mirage harness's own tools. Names and inputs match Claude Code's (Read, Write, Edit, Glob,
 * Grep, Bash), so the models know them and the office's activity view reads them the same way.
 * Every path is confined to the job's folder; nothing here can reach outside it.
 */

const MAX_OUT = 30_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.drafts', 'dist', 'build', '.next']);

export class ToolError extends Error {}

const clipOut = (s) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n…[${s.length - MAX_OUT} more characters cut]` : s);

/** A model-supplied path, resolved inside `root` (symlinks included), or a ToolError. */
export function inside(root, p, { mustExist = false } = {}) {
  if (typeof p !== 'string' || !p.trim()) throw new ToolError('A path is required');
  const base = fs.realpathSync(root);
  const target = path.resolve(base, p.replace(/^~(?=\/|$)/, '/nonexistent-home'));
  let real = target;
  try {
    real = fs.realpathSync(target);
  } catch {
    if (mustExist) throw new ToolError(`No such file: ${p}`);
    // A new file: check the nearest folder that exists.
    let dir = path.dirname(target);
    while (!fs.existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
    real = path.join(fs.realpathSync(dir), path.relative(dir, target));
  }
  const rel = path.relative(base, real);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new ToolError(`${p} is outside this job's folder`);
  return real;
}

const rel = (root, abs) => path.relative(fs.realpathSync(root), abs) || '.';

/** Claude Code-style deny rules, e.g. "Bash(git push:*)". Returns the command prefixes they block. */
export function deniedPrefixes(rules = []) {
  return rules.map((r) => /^Bash\((.+?)(?::\*)?\)$/.exec(String(r))?.[1]).filter(Boolean);
}

function blockedCommand(command, prefixes) {
  // Check every simple command in a pipeline or list, not just the first.
  const parts = String(command).split(/&&|\|\||;|\||\n|`|\$\(/).map((p) => p.trim().replace(/^(sudo|env|command|exec|nohup)\s+/, ''));
  return prefixes.find((pre) => parts.some((p) => p === pre || p.startsWith(`${pre} `)));
}

/** Tool definitions for the API, for the Claude Code tool names a task was given. */
export function definitions(names) {
  const defs = {
    Read: {
      description: 'Read a text file in the job folder. Returns numbered lines. Use offset/limit for long files.',
      input_schema: { type: 'object', properties: { file_path: { type: 'string', description: 'Path relative to the job folder' }, offset: { type: 'integer', description: '1-based first line' }, limit: { type: 'integer', description: 'How many lines' } }, required: ['file_path'] },
    },
    Write: {
      description: 'Create or overwrite a file in the job folder with the full content.',
      input_schema: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] },
    },
    Edit: {
      description: 'Replace exact text in a file. old_string must appear exactly once unless replace_all is true.',
      input_schema: { type: 'object', properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['file_path', 'old_string', 'new_string'] },
    },
    Glob: {
      description: 'List files matching a glob pattern such as "**/*.html", inside the job folder.',
      input_schema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string', description: 'Folder to search from, default the job folder' } }, required: ['pattern'] },
    },
    Grep: {
      description: 'Search file contents with a regular expression. Returns file:line: text matches.',
      input_schema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, glob: { type: 'string', description: 'Only files matching this glob, e.g. "*.css"' }, ignore_case: { type: 'boolean' } }, required: ['pattern'] },
    },
    Bash: {
      description: 'Run a shell command in the job folder. Use for builds, tests and file utilities. No interactive commands.',
      input_schema: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'integer', description: 'Seconds, default 120, at most 600' } }, required: ['command'] },
    },
  };
  return names.filter((n) => defs[n]).map((n) => ({ name: n, ...defs[n] }));
}

function walk(dir, out, limit = 4000) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= limit) return;
    const full = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (!SKIP_DIRS.has(d.name)) walk(full, out, limit);
    } else if (d.isFile()) out.push(full);
  }
}

/** Runs one tool. Returns the text for the tool result; throws ToolError for the model to see. */
export async function runTool(name, input, { root, deny = [], signal }) {
  const i = input ?? {};
  switch (name) {
    case 'Read': {
      const file = inside(root, i.file_path, { mustExist: true });
      if (fs.statSync(file).isDirectory()) throw new ToolError(`${i.file_path} is a folder; use Glob to list it`);
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      const start = Math.max(1, Number(i.offset) || 1);
      const count = Math.min(Number(i.limit) || 2000, 2000);
      const shown = lines.slice(start - 1, start - 1 + count).map((l, n) => `${String(start + n).padStart(5)}\t${l.length > 2000 ? `${l.slice(0, 2000)}…` : l}`);
      return clipOut(shown.join('\n') + (start - 1 + count < lines.length ? `\n…(${lines.length} lines in all)` : ''));
    }
    case 'Write': {
      const file = inside(root, i.file_path);
      if (typeof i.content !== 'string') throw new ToolError('content must be text');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, i.content);
      return `Wrote ${rel(root, file)} (${i.content.length} characters)`;
    }
    case 'Edit': {
      const file = inside(root, i.file_path, { mustExist: true });
      const text = fs.readFileSync(file, 'utf8');
      if (typeof i.old_string !== 'string' || !i.old_string) throw new ToolError('old_string is required');
      const hits = text.split(i.old_string).length - 1;
      if (!hits) throw new ToolError('old_string was not found in the file. Read the file and copy the text exactly.');
      if (hits > 1 && !i.replace_all) throw new ToolError(`old_string appears ${hits} times. Add more surrounding text, or set replace_all.`);
      fs.writeFileSync(file, i.replace_all ? text.split(i.old_string).join(i.new_string ?? '') : text.replace(i.old_string, () => i.new_string ?? ''));
      return `Edited ${rel(root, file)} (${i.replace_all ? hits : 1} change${hits > 1 && i.replace_all ? 's' : ''})`;
    }
    case 'Glob': {
      const from = inside(root, i.path || '.', { mustExist: true });
      const found = fs.globSync(String(i.pattern || '**/*'), { cwd: from })
        .filter((f) => !f.split(path.sep).some((part) => SKIP_DIRS.has(part)))
        .slice(0, 500);
      return found.length ? found.map((f) => rel(root, path.join(from, f))).join('\n') : 'No files matched.';
    }
    case 'Grep': {
      let re;
      try {
        re = new RegExp(String(i.pattern), i.ignore_case ? 'i' : '');
      } catch (err) {
        throw new ToolError(`Bad pattern: ${err.message}`);
      }
      const from = inside(root, i.path || '.', { mustExist: true });
      const files = [];
      if (fs.statSync(from).isFile()) files.push(from);
      else walk(from, files);
      const only = i.glob ? new RegExp(`^${String(i.glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '.')}$`) : null;
      const out = [];
      for (const f of files) {
        if (out.length >= 200) break;
        if (only && !only.test(path.basename(f)) && !only.test(rel(root, f))) continue;
        let text;
        try {
          if (fs.statSync(f).size > 2_000_000) continue;
          text = fs.readFileSync(f, 'utf8');
        } catch {
          continue;
        }
        if (text.includes('\u0000')) continue;
        text.split('\n').forEach((line, n) => {
          if (out.length < 200 && re.test(line)) out.push(`${rel(root, f)}:${n + 1}: ${line.trim().slice(0, 300)}`);
        });
      }
      return out.length ? clipOut(out.join('\n')) : 'No matches.';
    }
    case 'Bash': {
      const command = String(i.command ?? '').trim();
      if (!command) throw new ToolError('command is required');
      const blocked = blockedCommand(command, deniedPrefixes(deny));
      if (blocked) throw new ToolError(`"${blocked}" is not allowed here. The CEO does that step themselves.`);
      const timeout = Math.min(Math.max(Number(i.timeout) || 120, 1), 600) * 1000;
      const env = { ...process.env };
      for (const k of Object.keys(env)) if (/^(ANTHROPIC_|OPENAI_|OFFICE_)|TOKEN|SECRET|PASSWORD|API_KEY/i.test(k)) delete env[k];
      return await new Promise((resolve, reject) => {
        const child = spawn('/bin/bash', ['-lc', command], { cwd: fs.realpathSync(root), env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        const add = (d) => {
          out += d;
          if (out.length > MAX_OUT * 2) out = out.slice(-MAX_OUT * 2);
        };
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
        const stop = () => child.kill('SIGKILL');
        signal?.addEventListener('abort', stop, { once: true });
        child.on('error', (err) => reject(new ToolError(err.message)));
        child.on('close', (code, sig) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', stop);
          const tail = sig === 'SIGKILL' ? `\n(stopped after ${timeout / 1000}s)` : code ? `\n(exit code ${code})` : '';
          resolve(clipOut((out.trim() || '(no output)') + tail));
        });
      });
    }
    default:
      throw new ToolError(`Unknown tool ${name}`);
  }
}
