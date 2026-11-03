import type { ReactNode } from 'react';
import {
  siAirtable, siAtlassian, siBrave, siClickup, siCloudflare, siGithub, siGoogledrive, siHuggingface, siInstagram, siIntercom,
  siLinear, siNetlify, siNotion, siSentry, siSupabase, siVercel, siWebflow, siWix, siZapier,
} from 'simple-icons';

type Mark = { path: string; hex: string; bg?: string };

/** Brand marks from Simple Icons (CC0), keyed by catalog id. A few colours are nudged so they read on a white tile. */
const MARKS: Record<string, Mark> = {
  'zapier-oauth': siZapier, zapier: siZapier,
  notion: siNotion, 'notion-token': siNotion,
  drive: siGoogledrive,
  brave: siBrave,
  webflow: siWebflow,
  wix: { ...siWix, hex: '000000' },
  intercom: { ...siIntercom, hex: '1F8DED' },
  atlassian: siAtlassian,
  linear: siLinear,
  clickup: siClickup,
  airtable: siAirtable,
  sentry: siSentry,
  vercel: siVercel,
  netlify: siNetlify,
  supabase: siSupabase,
  cloudflare: siCloudflare,
  huggingface: { ...siHuggingface, bg: '#1f2433' },
  github: siGithub,
  instagram: siInstagram,
};

/** Apps whose logos Simple Icons doesn't carry: simple marks in their brand colours. */
const DRAWN: Record<string, ReactNode> = {
  canva: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="canva-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00c4cc" />
          <stop offset="1" stopColor="#7d2ae8" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="11" fill="url(#canva-g)" />
      <path d="M15.6 15.1c-.9 1-2.2 1.7-3.5 1.7-2.4 0-3.9-2-3.6-4.5.3-2.6 2.5-4.9 4.9-4.9 1.1 0 1.9.5 1.9 1.3 0 .7-.5 1.2-1 1.2-.4 0-.5-.3-.5-.6 0-.4-.2-.8-.7-.8-1.2 0-2.6 1.8-2.8 3.7-.2 1.6.6 2.8 1.9 2.8 1 0 2-.6 2.8-1.4z" fill="#fff" />
    </svg>
  ),
  monday: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="7" width="5" height="12" rx="2.5" transform="rotate(30 4 13)" fill="#ff3d57" />
      <rect x="8" y="7" width="5" height="12" rx="2.5" transform="rotate(30 10.5 13)" fill="#ffcb00" />
      <circle cx="19.5" cy="16.5" r="2.7" fill="#00ca72" />
    </svg>
  ),
  slack: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9.5" y="2" width="3.4" height="9" rx="1.7" fill="#36c5f0" />
      <rect x="2" y="11.1" width="9" height="3.4" rx="1.7" fill="#e01e5a" />
      <rect x="11.1" y="13" width="3.4" height="9" rx="1.7" fill="#ecb22e" />
      <rect x="13" y="9.5" width="9" height="3.4" rx="1.7" fill="#2eb67d" />
    </svg>
  ),
  folder: (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4l2 2h7A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="#1e88e5" /><path d="M3 9h18v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="#42a5f5" /></svg>
  ),
  'custom-remote': (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#475569" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18" /></svg>
  ),
  'custom-local': (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#475569" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 10 3 2.5L7 15M12.5 15H17" /></svg>
  ),
};

export function AppLogo({ id, size = 40, fallback }: { id: string; size?: number; fallback?: { icon: string; color: string } }) {
  const mark = MARKS[id];
  const drawn = DRAWN[id];
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.26), background: mark?.bg ?? '#fff' };
  if (mark) {
    return (
      <span className="app-logo" style={style}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={mark.path} fill={`#${mark.hex}`} /></svg>
      </span>
    );
  }
  if (drawn) return <span className="app-logo" style={style}>{drawn}</span>;
  return <span className="app-logo" style={{ ...style, background: fallback?.color ?? '#475569', color: '#fff' }}>{fallback?.icon ?? '•'}</span>;
}
