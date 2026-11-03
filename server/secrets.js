import { execFileSync } from 'node:child_process';

/**
 * Secrets in the macOS Keychain. The secret goes in over stdin as hex, so it never shows up
 * in the process list. On other systems `available` is false and callers keep their file copy.
 */
const SERVICE = 'mirage-office-connectors';
export const available = process.platform === 'darwin' && process.env.OFFICE_NO_KEYCHAIN !== '1';
export const MARK = '__keychain__';

export function setSecret(account, value) {
  if (!available) return false;
  const hex = Buffer.from(String(value), 'utf8').toString('hex');
  const acct = String(account).replace(/[^a-zA-Z0-9._-]/g, '_');
  execFileSync('security', ['-i'], { input: `add-generic-password -U -s ${SERVICE} -a ${acct} -X ${hex}\n`, stdio: ['pipe', 'ignore', 'pipe'], timeout: 8000 });
  return true;
}

export function getSecret(account) {
  if (!available) return null;
  const acct = String(account).replace(/[^a-zA-Z0-9._-]/g, '_');
  try {
    return execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', acct, '-w'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 }).toString().replace(/\n$/, '');
  } catch {
    return null;
  }
}

export function deleteSecret(account) {
  if (!available) return;
  const acct = String(account).replace(/[^a-zA-Z0-9._-]/g, '_');
  try {
    execFileSync('security', ['delete-generic-password', '-s', SERVICE, '-a', acct], { stdio: 'ignore', timeout: 8000 });
  } catch {}
}
