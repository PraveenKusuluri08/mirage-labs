import { useEffect, useState } from 'react';
import type { LogEntry, OfficeState } from './types';

/** Every request carries X-Office-Request; the server rejects mutating calls without it (CSRF defence). */
async function request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'X-Office-Request': '1' };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && location.pathname !== '/pair') location.assign('/pair');
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T = unknown>(path: string) => request<T>('GET', path),
  post: <T = unknown>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  del: <T = unknown>(path: string) => request<T>('DELETE', path),
  /** Sends a file as the raw request body (no multipart), with progress. */
  upload: <T extends { name: string } = { name: string; size: number }>(path: string, file: File, onProgress?: (fraction: number) => void) =>
    new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path);
      xhr.setRequestHeader('X-Office-Request', '1');
      xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let data: { error?: string; name?: string; size?: number } = {};
        try {
          data = JSON.parse(xhr.responseText);
        } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
        else reject(new Error(data.error ?? `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Upload failed (network)'));
      xhr.send(file);
    }),
};

export const fmtBytes = (b: number | null | undefined) => {
  if (b == null) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
};

export function useOffice() {
  const [state, setState] = useState<OfficeState | null>(null);
  const [logs, setLogs] = useState<Record<string, LogEntry[]>>({});
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let ws: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'snapshot') {
          setState(msg.state);
          setLogs(msg.logs);
        } else if (msg.type === 'state') {
          setState(msg.state);
        } else if (msg.type === 'log') {
          setLogs((prev) => ({ ...prev, [msg.agentId]: [...(prev[msg.agentId] ?? []).slice(-499), msg.entry] }));
        }
      };
      ws.onclose = (e) => {
        setConnected(false);
        if (closed) return;
        if (e.code === 4401) return location.assign('/pair');
        // A refused upgrade looks like a plain close; ask the server whether this device is still paired.
        fetch('/api/session', { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((s) => s.role === 'none' && location.assign('/pair'))
          .catch(() => {});
        retry = setTimeout(connect, 1500);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws.close();
    };
  }, []);

  return { state, logs, connected };
}

export function useIsPhone() {
  const query = '(max-width: 820px)';
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}
