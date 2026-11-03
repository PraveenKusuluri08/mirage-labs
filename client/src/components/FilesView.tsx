import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtBytes } from '../api';
import type { Mission, Share, Viewer } from '../types';

interface Props {
  shares: Share[];
  viewer: Viewer;
  activeMission: Mission | null;
}

interface Item { name: string; dir: boolean; size: number | null; modified: number }
interface Listing { share: string; access: 'read' | 'readwrite'; path: string; items: Item[] }

const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
const join = (...p: string[]) => p.filter(Boolean).join('/');
const TEXT_EXT = new Set(['md', 'txt', 'json', 'csv', 'html', 'css', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'yml', 'yaml', 'xml', 'svg', 'log', 'toml', 'sh', 'lock']);
const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
const canPreview = (it: Item) => !it.dir && (it.size ?? 0) > 0 && (it.size ?? 0) < 400_000 && (TEXT_EXT.has(extOf(it.name)) || !it.name.includes('.'));

export function FilesView({ shares, viewer, activeMission }: Props) {
  const visible = shares.filter((s) => s.access !== 'none');
  const [shareId, setShareId] = useState(() => visible[0]?.id ?? '');
  const [dir, setDir] = useState('');
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [newFolder, setNewFolder] = useState('');
  const [preview, setPreview] = useState<{ name: string; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const share = visible.find((s) => s.id === shareId);
  const writable = listing?.access === 'readwrite';

  const openText = async (name: string, rel: string) => {
    setError(null);
    setNotice(null);
    setPreview(null);
    try {
      const res = await fetch(`/api/files/download?${q({ share: shareId, path: rel })}`, { credentials: 'same-origin' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error ?? `Could not open ${name}`);
      }
      setPreview({ name, text: await res.text() });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const load = useCallback(async () => {
    if (!shareId) return;
    setError(null);
    setPreview(null);
    try {
      setListing(await api.get<Listing>(`/api/files/list?${q({ share: shareId, path: dir })}`));
    } catch (e) {
      setListing(null);
      setError((e as Error).message);
    }
  }, [shareId, dir]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!share && visible[0]) setShareId(visible[0].id);
  }, [share, visible]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    for (const f of Array.from(list)) {
      setProgress(0);
      await run(() => api.upload(`/api/files/upload?${q({ share: shareId, path: dir })}`, f, setProgress), `Uploaded ${f.name}`);
    }
    setProgress(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  if (!visible.length) {
    return <div className="files empty big">No folders are shared with this device. The Mac owner can grant access in Settings → Phone &amp; remote access.</div>;
  }

  const crumbs = dir ? dir.split('/') : [];

  return (
    <div className="files">
      <div className="files-top">
        <div className="seg">
          {visible.map((s) => (
            <button key={s.id} className={s.id === shareId ? 'on' : ''} onClick={() => { setShareId(s.id); setDir(''); setPreview(null); }}>
              {s.name} <span className="tiny">{s.access === 'readwrite' ? 'read & write' : 'read-only'}</span>
            </button>
          ))}
        </div>
        <div className="files-actions">
          {writable && (
            <>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
              <button className="primary" onClick={() => fileInput.current?.click()} disabled={progress != null}>
                {progress != null ? `Uploading ${Math.round(progress * 100)}%` : 'Upload'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="crumbs">
        <button className="link" onClick={() => setDir('')}>{share?.name}</button>
        {crumbs.map((c, i) => (
          <span key={i}> / <button className="link" onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))}>{c}</button></span>
        ))}
      </div>

      {error && <div className="error-box">{error}</div>}
      {notice && <div className="ok-box">{notice}</div>}
      {preview && (
        <div className="file-preview">
          <div className="file-preview-bar">
            <b className="truncate">{preview.name}</b>
            <button className="link" onClick={() => setPreview(null)}>Close</button>
          </div>
          <pre>{preview.text}</pre>
        </div>
      )}

      <div className="file-list">
        {dir && (
          <button className="file-row" onClick={() => setDir(crumbs.slice(0, -1).join('/'))}>
            <span className="file-icon">↩</span><span className="file-name">..</span>
          </button>
        )}
        {listing?.items.map((it) => {
          const rel = join(dir, it.name);
          return (
            <div key={it.name} className="file-row">
              <span className="file-icon">{it.dir ? '📁' : '📄'}</span>
              {it.dir ? (
                <button className="file-name link" onClick={() => setDir(rel)}>{it.name}</button>
              ) : canPreview(it) ? (
                <button className="file-name link" onClick={() => openText(it.name, rel)}>{it.name}</button>
              ) : (
                <a className="file-name" href={`/api/files/download?${q({ share: shareId, path: rel })}`} download={it.name}>{it.name}</a>
              )}
              <span className="file-meta">{it.dir ? '' : fmtBytes(it.size)}</span>
              <span className="file-meta hide-phone">{new Date(it.modified).toLocaleDateString()}</span>
              <span className="file-btns">
                {!it.dir && (
                  <a className="small-btn" href={`/api/files/download?${q({ share: shareId, path: rel })}`} download={it.name}>Save</a>
                )}
                {!it.dir && viewer.permissions.missions && activeMission && (
                  <button className="small-btn" title={`Copy into the mission workspace (inbox/) of “${activeMission.prompt}”`} onClick={() => run(() => api.post('/api/files/to-mission', { share: shareId, path: rel, missionId: activeMission.id }), `Sent ${it.name} to the mission inbox`)}>
                    → Mission
                  </button>
                )}
                {writable && (
                  <button className="small-btn danger" title="Delete" onClick={() => confirm(`Delete ${it.name}?`) && run(() => api.post('/api/files/delete', { share: shareId, path: rel }))}>✕</button>
                )}
              </span>
            </div>
          );
        })}
        {listing && !listing.items.length && <div className="empty">This folder is empty.</div>}
      </div>

      {writable && (
        <div className="row files-new">
          <input value={newFolder} placeholder="New folder name" onChange={(e) => setNewFolder(e.target.value)} />
          <button disabled={!newFolder.trim()} onClick={() => run(async () => { await api.post('/api/files/mkdir', { share: shareId, path: dir, name: newFolder.trim() }); setNewFolder(''); })}>Create folder</button>
        </div>
      )}
    </div>
  );
}
