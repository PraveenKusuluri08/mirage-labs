import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_CHARS = 20_000;
const MAX_FILES = 3;
const ALLOWED = new Set(['pdf', 'txt', 'md', 'markdown', 'csv', 'json', 'doc', 'docx', 'rtf', 'log']);
const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'csv', 'json', 'log']);
const OFFICE_EXT = new Set(['doc', 'docx', 'rtf']);

const httpError = (status, message) => Object.assign(new Error(message), { status });

const cleanName = (name) => {
  const base = path.basename(String(name ?? '')).normalize('NFC').replace(/[\\/\0]/g, '').replace(/[\x00-\x1f]/g, '').trim();
  if (!base || base === '.' || base === '..') throw httpError(400, 'Invalid file name');
  return base.slice(0, 120);
};

const readText = (file) => fsp.readFile(file, 'utf8');

const officeText = (file) => new Promise((resolve, reject) => {
  execFile('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], { maxBuffer: MAX_BYTES, timeout: 20_000 }, (err, stdout) => {
    if (err) reject(httpError(400, 'Could not read that Word document'));
    else resolve(stdout);
  });
});

const pdfText = async (file) => {
  let pdfParse;
  try {
    pdfParse = require('pdf-parse');
  } catch {
    throw httpError(400, 'PDF reading is not available yet. Save it as a text or Word file and attach that.');
  }
  const data = await pdfParse(fs.readFileSync(file));
  return data.text || '';
};

async function extract(file, ext) {
  if (TEXT_EXT.has(ext)) return readText(file);
  if (OFFICE_EXT.has(ext)) return officeText(file);
  if (ext === 'pdf') return pdfText(file);
  throw httpError(400, 'Attach a PDF, Word, text, Markdown, or CSV file');
}

/** Documents the CEO attaches to a chat or a job. Text is kept beside the file so the team can read it. */
export class Documents {
  constructor(workspaceDir) {
    this.dir = path.join(workspaceDir, 'Uploads');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  async save(filename, req) {
    const name = cleanName(filename);
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!ALLOWED.has(ext)) throw httpError(400, 'Attach a PDF, Word, text, Markdown, or CSV file');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) throw httpError(413, 'Each document must be under 8 MB');
      chunks.push(chunk);
    }
    if (!bytes) throw httpError(400, 'That file is empty');
    const id = crypto.randomBytes(6).toString('hex');
    const stored = path.join(this.dir, `${id}-${name}`);
    await fsp.writeFile(stored, Buffer.concat(chunks), { mode: 0o600 });
    let text;
    try {
      text = String(await extract(stored, ext)).replace(/\u0000/g, '').trim();
    } catch (err) {
      await fsp.rm(stored, { force: true });
      throw err.status ? err : httpError(400, 'Could not read that document');
    }
    if (text.length < 2) {
      await fsp.rm(stored, { force: true });
      throw httpError(400, 'No readable text was found in that file');
    }
    const clipped = text.length > MAX_CHARS
      ? `${text.slice(0, MAX_CHARS)}\n\n[The rest of this document was left out so the answer stays focused. The full file is saved in Uploads.]`
      : text;
    await fsp.writeFile(path.join(this.dir, `.${id}.json`), JSON.stringify({ id, name, stored, chars: text.length }), { mode: 0o600 });
    await fsp.writeFile(path.join(this.dir, `.${id}.txt`), clipped, { mode: 0o600 });
    return { id, name, chars: text.length };
  }

  /** Loads up to 3 attachments the client named. Unknown ids are ignored. */
  load(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id)))].filter((id) => /^[a-f0-9]{12}$/.test(id)).slice(0, MAX_FILES);
    const out = [];
    for (const id of list) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(this.dir, `.${id}.json`), 'utf8'));
        const text = fs.readFileSync(path.join(this.dir, `.${id}.txt`), 'utf8');
        if (!meta.name || !meta.stored || !meta.stored.startsWith(this.dir + path.sep) || !fs.existsSync(meta.stored)) continue;
        out.push({ id, name: meta.name, text, stored: meta.stored });
      } catch { /* dropped upload */ }
    }
    return out;
  }

  block(ids) {
    const docs = this.load(ids);
    if (!docs.length) return '';
    return `Documents the CEO attached. Use them when you answer.\n\n${docs.map((d) => `### ${d.name}\n${d.text}`).join('\n\n')}`;
  }

  copyInto(docs, workspace) {
    if (!docs.length) return;
    const dir = path.join(workspace, 'attachments');
    fs.mkdirSync(dir, { recursive: true });
    for (const doc of docs) {
      fs.copyFileSync(doc.stored, path.join(dir, doc.name));
    }
  }
}
