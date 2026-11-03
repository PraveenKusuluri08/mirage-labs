import { useRef, useState } from 'react';
import { api } from '../api';
import type { ImagesState, Mission } from '../types';

/**
 * The post's pictures: upload your own photos, or have one made from Mei's description
 * with the image service you picked. Nothing is posted anywhere from here.
 */
export function PostPictures({ job, images }: { job: Mission; images?: ImagesState }) {
  const media = job.line?.media ?? [];
  const visual = job.line?.stations.find((s) => s.id === 'visual')?.output ?? null;
  const suggested = [visual?.imagePrompt, visual?.textOnImage ? `Text on the image: "${visual.textOnImage}"` : ''].filter(Boolean).join('\n');
  const [mode, setMode] = useState<'ai' | null>(null);
  const [prompt, setPrompt] = useState(suggested);
  const [busy, setBusy] = useState<'upload' | 'ai' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const service = images?.services.find((s) => s.id === images.service);
  const full = media.length >= 10;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setBusy('upload');
    try {
      for (const f of [...files].slice(0, 10 - media.length)) await api.upload(`/api/missions/${job.id}/line/media`, f);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const generate = async () => {
    setError(null);
    setBusy('ai');
    try {
      await api.post(`/api/missions/${job.id}/line/media/generate`, { prompt });
      setMode(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const pick = async (id: string, withKey?: string) => {
    setError(null);
    try {
      await api.post('/api/images/settings', { service: id, ...(withKey !== undefined ? { key: withKey } : {}) });
      setKeyFor(null);
      setKey('');
    } catch (e) {
      const s = images?.services.find((x) => x.id === id);
      if (s?.needsKey && !s.hasKey) setKeyFor(id);
      else setError((e as Error).message);
    }
  };

  return (
    <div className={`pics ${media.length ? '' : 'empty'}`}>
      <div className="pics-head">
        <b>Pictures</b>
        <span className="muted small">{media.length ? `${media.length} of 10` : 'Needed to post'}</span>
      </div>

      {media.length > 0 && (
        <div className="pics-strip">
          {media.map((m) => (
            <div key={m.file} className="pic">
              <img src={`/api/media/${m.file}`} alt="" loading="lazy" />
              <span className="pic-tag">{m.source === 'ai' ? '✨ AI' : 'Yours'}</span>
              <a className="pic-btn save" href={`/api/media/${m.file}`} download title="Download this picture">↓</a>
              <button className="pic-btn del" title="Remove" onClick={() => api.del(`/api/missions/${job.id}/line/media/${m.file}`).catch((e) => setError((e as Error).message))}>×</button>
            </div>
          ))}
          {busy === 'ai' && <div className="pic making"><span className="spinner" /><span>Making…</span></div>}
        </div>
      )}

      {!media.length && busy !== 'ai' && <p className="pics-ask">Add your own photos, or let AI make one from Mei’s description.</p>}
      {!media.length && busy === 'ai' && <div className="pic making big"><span className="spinner" /><span>Making your picture… this can take up to a minute.</span></div>}

      {!full && mode !== 'ai' && (
        <div className="pics-choices">
          <button className="pics-choice" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            <span aria-hidden="true">📷</span>
            <b>{busy === 'upload' ? 'Adding…' : media.length ? 'Add photos' : 'Upload photos'}</b>
            <small>From this computer</small>
          </button>
          <button className="pics-choice ai" disabled={busy !== null} onClick={() => setMode('ai')}>
            <span aria-hidden="true">✨</span>
            <b>{media.length ? 'Generate another' : 'Generate with AI'}</b>
            <small>{service ? `Using ${service.label}` : 'From a description'}</small>
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(e) => upload(e.target.files)} />
        </div>
      )}

      {mode === 'ai' && (
        <div className="pics-ai">
          <label className="pics-label">Describe the picture</label>
          <textarea rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. A bright flat-lay of a laptop, coffee and a notebook, soft morning light, lots of empty space at the top for text" />
          {suggested && prompt !== suggested && <button className="link small" onClick={() => setPrompt(suggested)}>Use Mei’s description again</button>}
          <div className="pics-label">Made with</div>
          <div className="pics-services">
            {images?.services.map((s) => (
              <button key={s.id} className={`pics-svc ${images.service === s.id ? 'on' : ''}`} onClick={() => pick(s.id)} title={s.about}>
                <b>{s.label}</b>
                <small>{s.needsKey ? (s.hasKey ? 'Key saved' : 'Needs a key') : 'No sign-up'}</small>
              </button>
            ))}
          </div>
          {keyFor && (() => {
            const s = images?.services.find((x) => x.id === keyFor);
            return (
              <div className="pics-key">
                <span className="small">Paste your {s?.label} key. It stays in this Mac’s Keychain.{s?.keyHelp && <> <a href={s.keyHelp} target="_blank" rel="noreferrer noopener">Get a key ↗</a></>}</span>
                <div className="row">
                  <input type="password" value={key} autoFocus placeholder="Key" onChange={(e) => setKey(e.target.value)} />
                  <button className="primary small-btn" disabled={!key.trim()} onClick={() => pick(keyFor, key)}>Save</button>
                  <button className="small-btn" onClick={() => setKeyFor(null)}>Cancel</button>
                </div>
              </div>
            );
          })()}
          {service && <p className="muted small">{service.about}{job.simulation ? ' This is a practice run, so you get a practice picture.' : ''}</p>}
          <div className="row pics-go">
            <button className="small-btn" onClick={() => setMode(null)}>Cancel</button>
            <button className="primary" disabled={!prompt.trim() || busy !== null} onClick={generate}>{busy === 'ai' ? 'Making…' : '✨ Make the picture'}</button>
          </div>
        </div>
      )}

      {error && <div className="error-box">{error}</div>}
    </div>
  );
}
