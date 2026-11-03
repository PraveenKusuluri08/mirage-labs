import { execFile } from 'node:child_process';

/** A macOS notification, so you hear about approvals and finished jobs even with the app in the background. */
export function macNotify(title, body) {
  if (process.platform !== 'darwin' || process.env.MOCK === '1' && process.env.OFFICE_NOTIFY !== '1') return;
  const q = (s) => `"${String(s).replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').slice(0, 220)}"`;
  execFile('osascript', ['-e', `display notification ${q(body)} with title ${q(title)} sound name "Glass"`], { timeout: 5000 }, () => {});
}
