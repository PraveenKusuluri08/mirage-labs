import { useState } from 'react';
import { api } from '../api';
import type { DeployHost, Mission, SocialNetwork } from '../types';
import { AppLogo } from './AppLogo';
import { ConnectToken } from './ConnectToken';

/**
 * Posting the finished post to Instagram: connect a professional account once, have a free Netlify
 * or Vercel for the pictures (Instagram fetches them from a public link), confirm, and get the link.
 */
export function PostToInstagram({ job, network, hosts }: { job: Mission; network?: SocialNetwork; hosts: DeployHost[] }) {
  const [connecting, setConnecting] = useState<'instagram' | DeployHost | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  if (!network || !job.line?.ready) return null;
  const pub = job.line.publish;
  const pics = job.line.media?.length ?? 0;
  const pictureHost = hosts.filter((h) => h.kind === 'host' && h.connected);
  const busy = Boolean(pub?.busy) || sending;

  const post = async () => {
    setError(null);
    setSending(true);
    try {
      await api.post(`/api/missions/${job.id}/line/instagram`, {});
      setConfirming(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={`golive ig-post ${pub?.post ? 'is-live' : ''}`}>
      <div className="gl-head">
        <AppLogo id="instagram" size={34} />
        <div className="gl-words">
          <b>{pub?.post ? 'Posted to Instagram' : 'Post it to Instagram'}</b>
          <span>
            {pub?.post
              ? <>Live on <b>@{pub.post.username}</b> with {pub.post.pictures} picture{pub.post.pictures === 1 ? '' : 's'}.</>
              : network.connected ? `Goes out on @${network.username} with ${pics || 'no'} picture${pics === 1 ? '' : 's'} and the caption above.` : 'Connect your Instagram professional account once, then post with one click.'}
          </span>
        </div>
      </div>

      {pub?.post && (
        <div className="gl-live">
          <AppLogo id="instagram" size={22} />
          <a href={pub.post.permalink} target="_blank" rel="noreferrer" className="gl-link">{pub.post.permalink.replace(/^https?:\/\/(www\.)?/, '')}</a>
          <a className="small-btn primary push" href={pub.post.permalink} target="_blank" rel="noreferrer">View post</a>
        </div>
      )}

      {pub?.busy && (
        <div className="gl-busy" role="status"><span className="gl-spin" aria-hidden="true" /><span><b>Posting</b> · {pub.busy.step}…</span></div>
      )}
      {(error || pub?.error) && <div className="error-box gl-error">{error ?? pub?.error}</div>}

      {!pub?.post && !pub?.busy && !connecting && (
        <>
          {!network.connected ? (
            <button className="primary" onClick={() => setConnecting('instagram')}>Connect Instagram</button>
          ) : !pictureHost.length ? (
            <div className="ig-need">
              <span className="muted small">Instagram downloads the pictures from a public link, so they go up to your Netlify or Vercel first. Both are free.</span>
              <div className="ig-need-row">
                {hosts.filter((h) => h.kind === 'host').map((h) => (
                  <button key={h.id} className="small-btn" onClick={() => setConnecting(h)}><AppLogo id={h.id} size={16} /> Connect {h.name}</button>
                ))}
              </div>
            </div>
          ) : !pics ? (
            <span className="muted small">Add a picture above first: Instagram posts need at least one.</span>
          ) : confirming ? (
            <div className="ig-confirm">
              <span>This goes <b>public</b> on <b>@{network.username}</b> right now. Post it?</span>
              <div className="ig-need-row">
                <button className="primary small-btn" disabled={busy} onClick={post}>{sending ? 'Starting…' : 'Yes, post it'}</button>
                <button className="small-btn" onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button className="primary" disabled={busy} onClick={() => setConfirming(true)}>Post to @{network.username}</button>
          )}
        </>
      )}

      {network.connected && !connecting && !pub?.busy && (
        <span className="muted small">
          Connected as @{network.username}{pictureHost.length ? ` · pictures via ${pictureHost[0].name}` : ''} ·{' '}
          <button className="link" onClick={() => api.del('/api/social/instagram').catch((e) => setError((e as Error).message))}>Disconnect</button>
        </span>
      )}

      {connecting === 'instagram' && (
        <ConnectToken
          id="instagram"
          name="Instagram"
          endpoint="/api/social/instagram"
          steps={network.steps.map((s, i) => (i === 1 ? <>Open <a href={network.tokenUrl} target="_blank" rel="noreferrer">Meta for Developers ↗</a>{s.replace(/^Open Meta for Developers ↗/, '')}</> : s))}
          onClose={() => setConnecting(null)}
        />
      )}
      {connecting && connecting !== 'instagram' && (
        <ConnectToken
          id={connecting.id}
          name={connecting.name}
          endpoint={`/api/deploy/hosts/${connecting.id}`}
          steps={[<><a href={connecting.tokenUrl} target="_blank" rel="noreferrer">Open {connecting.name} ↗</a> and sign in.</>, connecting.help]}
          onClose={() => setConnecting(null)}
        />
      )}
    </div>
  );
}
