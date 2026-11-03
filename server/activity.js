import fs from 'node:fs';
import path from 'node:path';

/**
 * An append-only record of everything that reaches outside the office or changes how it behaves:
 * jobs started, approvals asked and decided, connector writes, settings and Studio changes.
 * It lives in data/activity.jsonl so it survives restarts and can be read outside the app.
 */
const KEEP_IN_MEMORY = 400;

export class Activity {
  constructor({ dataDir, onChange }) {
    this.file = path.join(dataDir, 'activity.jsonl');
    this.onChange = onChange;
    this.items = [];
    try {
      const lines = fs.readFileSync(this.file, 'utf8').trim().split('\n').filter(Boolean);
      this.items = lines.slice(-KEEP_IN_MEMORY).map((l) => JSON.parse(l));
    } catch {}
  }

  /** kind: job | approval | connector | settings | studio | room | security. who: 'you', a device name, or an agent id. */
  add(kind, text, extra = {}) {
    const item = { t: Date.now(), kind, text: String(text).slice(0, 400), ...extra };
    this.items.push(item);
    if (this.items.length > KEEP_IN_MEMORY) this.items.splice(0, this.items.length - KEEP_IN_MEMORY);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      fs.appendFileSync(this.file, `${JSON.stringify(item)}\n`, { mode: 0o600 });
    } catch {}
    this.onChange?.();
    return item;
  }

  recent(n = 200) {
    return this.items.slice(-n);
  }
}
