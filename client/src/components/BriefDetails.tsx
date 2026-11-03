import { useRef, useState } from 'react';
import { api } from '../api';
import { emptyContent, parseItems } from '../briefParse';
import type { BriefContent, BriefImage, BriefItem, SiteBrief } from '../types';

/** What each kind of site needs from its owner. The rest stay hidden so nobody fills a form they don't need. */
export function wantsFor(kind: string) {
  const store = kind === 'online store';
  const place = store || kind === 'business site' || kind === 'event page';
  return {
    store,
    place,
    placeLabel: kind === 'event page' ? 'Venue' : 'Address',
    hours: store || kind === 'business site' || kind === 'event page',
    hoursLabel: kind === 'event page' ? 'Date and time' : 'Opening hours',
    items: store || kind === 'business site' || kind === 'portfolio' || kind === 'landing page' || kind === 'web app',
    itemsLabel: store ? 'Your products' : kind === 'portfolio' ? 'Your projects' : kind === 'business site' ? 'Your menu or services' : 'Plans or features',
    itemWord: store ? 'product' : kind === 'portfolio' ? 'project' : kind === 'business site' ? 'item' : 'plan',
    prices: kind !== 'portfolio',
    order: store,
  };
}

const ORDER_MODES: [BriefContent['orderMode'], string, string][] = [
  ['contact', 'Message or call to order', 'Shows your phone, email and Instagram on every product.'],
  ['form', 'Order form that emails me', 'A simple form that opens the customer’s email with their order filled in.'],
  ['paylink', 'Pay online with my payment link', 'A Buy button that goes to your Stripe, PayPal or other payment link.'],
  ['catalog', 'Just show products for now', 'A beautiful catalog with no ordering.'],
];

async function uploadImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Pick a picture (PNG, JPG, WebP or GIF)');
  return (await api.upload<{ name: string; file: string }>('/api/site-images', file)).file;
}

function Photo({ file, onPick, onClear, label }: { file?: string; onPick: (f: File) => void; onClear?: () => void; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="bd-photo">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); if (input.current) input.current.value = ''; }} />
      {file ? (
        <button type="button" className="bd-thumb" onClick={() => input.current?.click()} title="Change the picture"><img src={`/api/media/${file}`} alt="" /></button>
      ) : (
        <button type="button" className="bd-add-photo" onClick={() => input.current?.click()}>📷 {label}</button>
      )}
      {file && onClear && <button type="button" className="bd-x" aria-label="Remove the picture" onClick={onClear}>✕</button>}
    </span>
  );
}

/**
 * Step 2 of the brief: the owner's real details. The team uses exactly what is given here and marks
 * everything else as a placeholder, so a store never ships with invented prices or an invented address.
 */
export function BriefDetails({ brief, content, setContent, onError }: { brief: SiteBrief; content: BriefContent; setContent: (fn: (c: BriefContent) => BriefContent) => void; onError: (m: string | null) => void }) {
  const w = wantsFor(brief.kind);
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const field = <K extends keyof BriefContent>(k: K) => (e: { target: { value: string } }) => setContent((c) => ({ ...c, [k]: e.target.value }));
  const upload = async (f: File, then: (file: string) => void) => {
    onError(null);
    setBusy(true);
    try {
      then(await uploadImage(f));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const setItem = (i: number, patch: Partial<BriefItem>) => setContent((c) => ({ ...c, items: c.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const logo = content.images.find((i) => i.role === 'logo');
  const hero = content.images.find((i) => i.role === 'hero');
  const gallery = content.images.filter((i) => i.role === 'gallery');
  const setImage = (role: BriefImage['role'], file: string) => setContent((c) => ({ ...c, images: role === 'gallery' ? [...c.images, { file, role }].slice(0, 12) : [...c.images.filter((i) => i.role !== role), { file, role }] }));

  return (
    <div className="bd">
      <p className="bd-lead">
        {w.store
          ? 'Give me the real details for your shop. Anything you leave blank becomes a clearly marked placeholder: I never make up prices, addresses or reviews.'
          : 'Add your real details so the site is yours from the first version. Leave anything blank and it becomes a marked placeholder.'}
      </p>

      <div className="bd-grid">
        <label><span>{w.store ? 'Shop name' : 'Name'}</span><input value={content.name} onChange={field('name')} placeholder="Rise & Shine Bakery" /></label>
        <label><span>One-line tagline</span><input value={content.tagline} onChange={field('tagline')} placeholder="Fresh bread, baked before sunrise" /></label>
        <label><span>Phone</span><input value={content.phone} onChange={field('phone')} placeholder="+1 555 123 4567" inputMode="tel" /></label>
        <label><span>Email</span><input value={content.email} onChange={field('email')} placeholder="hello@yourshop.com" inputMode="email" /></label>
        {w.place && <label className="wide"><span>{w.placeLabel}</span><input value={content.address} onChange={field('address')} placeholder="12 Baker Street, Springfield, 12345" /></label>}
        {w.hours && <label className="wide"><span>{w.hoursLabel}</span><input value={content.hours} onChange={field('hours')} placeholder={brief.kind === 'event page' ? 'Saturday 14 June, 6pm to 11pm' : 'Mon to Sat 7am to 6pm, Sun 8am to 2pm'} /></label>}
        <label className="wide"><span>Instagram, Facebook or website links</span><input value={content.links} onChange={field('links')} placeholder="instagram.com/riseandshine, facebook.com/riseandshine" /></label>
      </div>

      <label className="bd-field"><span className="brief-label">Your story, in your words</span>
        <textarea rows={3} value={content.about} onChange={field('about')} placeholder="How it started, who’s behind it, what makes it special. A few sentences is plenty." />
      </label>

      <div className="brief-block">
        <span className="brief-label">Your pictures</span>
        <div className="bd-images">
          <div><Photo file={logo?.file} label="Logo" onPick={(f) => upload(f, (file) => setImage('logo', file))} onClear={() => setContent((c) => ({ ...c, images: c.images.filter((i) => i.role !== 'logo') }))} /><em>Logo</em></div>
          <div><Photo file={hero?.file} label="Main picture" onPick={(f) => upload(f, (file) => setImage('hero', file))} onClear={() => setContent((c) => ({ ...c, images: c.images.filter((i) => i.role !== 'hero') }))} /><em>Main picture at the top</em></div>
          {gallery.map((g) => (
            <div key={g.file}><Photo file={g.file} label="" onPick={() => {}} onClear={() => setContent((c) => ({ ...c, images: c.images.filter((i) => i.file !== g.file) }))} /><em>Gallery</em></div>
          ))}
          {gallery.length < 8 && <div><Photo label="Add a picture" onPick={(f) => upload(f, (file) => setImage('gallery', file))} /><em>Shop, team, process</em></div>}
        </div>
        <span className="muted small">{busy ? 'Uploading…' : 'PNG, JPG or WebP. No pictures yet? The team uses tasteful placeholders and marks them.'}</span>
      </div>

      {w.items && (
        <div className="brief-block">
          <div className="bd-items-head">
            <span className="brief-label">{w.itemsLabel}</span>
            <button type="button" className="link small" onClick={() => setPaste(!paste)}>{paste ? 'Close' : 'Paste my price list'}</button>
          </div>
          {paste && (
            <div className="bd-paste">
              <textarea rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'One per line, like:\nSourdough loaf - $7.50 - slow-fermented, crisp crust\nButter croissant $3.50\nChocolate babka, $12'} />
              <button type="button" className="small-btn primary" disabled={!pasted.trim()} onClick={() => { setContent((c) => ({ ...c, items: [...c.items, ...parseItems(pasted)].slice(0, 40) })); setPasted(''); setPaste(false); }}>Add these</button>
            </div>
          )}
          <ul className="bd-items">
            {content.items.map((it, i) => (
              <li key={i}>
                <Photo file={it.image} label="Photo" onPick={(f) => upload(f, (file) => setItem(i, { image: file }))} onClear={() => setItem(i, { image: undefined })} />
                <div className="bd-item-fields">
                  <input value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} placeholder={`${w.itemWord[0].toUpperCase()}${w.itemWord.slice(1)} name`} aria-label="Name" />
                  {w.prices && <input className="price" value={it.price} onChange={(e) => setItem(i, { price: e.target.value })} placeholder="$0.00" aria-label="Price" />}
                  <input className="desc" value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} placeholder="A short description" aria-label="Description" />
                </div>
                <button type="button" className="bd-x" aria-label={`Remove ${it.name || w.itemWord}`} onClick={() => setContent((c) => ({ ...c, items: c.items.filter((_, j) => j !== i) }))}>✕</button>
              </li>
            ))}
          </ul>
          {content.items.length < 40 && <button type="button" className="small-btn" onClick={() => setContent((c) => ({ ...c, items: [...c.items, { name: '', price: '', description: '' }] }))}>+ Add a {w.itemWord}</button>}
          {w.store && !content.items.length && <span className="muted small">No products yet? Leave this empty and the site shows clearly marked sample products.</span>}
        </div>
      )}

      {w.order && (
        <div className="brief-block">
          <span className="brief-label">How do customers order?</span>
          <div className="bd-order">
            {ORDER_MODES.map(([id, label, about]) => (
              <button key={id} type="button" className={`brief-style ${content.orderMode === id ? 'on' : ''}`} aria-pressed={content.orderMode === id} onClick={() => setContent((c) => ({ ...c, orderMode: id }))}>
                <b>{label}</b><span>{about}</span>
              </button>
            ))}
          </div>
          {content.orderMode === 'paylink' && <label className="bd-field"><span className="brief-label">Your payment link</span><input value={content.payLink} onChange={field('payLink')} placeholder="https://buy.stripe.com/…  or  paypal.me/yourshop" /></label>}
          <label className="bd-field"><span className="brief-label">Delivery, pickup or shipping</span><input value={content.delivery} onChange={field('delivery')} placeholder="Pickup in store. Local delivery within 5 miles, $4. Free over $40." /></label>
          <span className="muted small">This builds a beautiful shop with working order buttons. A full cart with card payments needs a store platform such as Shopify, and I can point the site at one later.</span>
        </div>
      )}

      {brief.sections.length > 0 && (
        <details className="bd-sections" open={w.store}>
          <summary>What each section should say <span className="muted">(optional)</span></summary>
          {brief.sections.map((s) => (
            <label key={s} className="bd-field"><span className="brief-label">{s}</span>
              <textarea rows={2} value={content.sectionText[s] ?? ''} onChange={(e) => setContent((c) => ({ ...c, sectionText: { ...c.sectionText, [s]: e.target.value } }))} placeholder="Your own words, or leave blank and I’ll write it from what I know" />
            </label>
          ))}
        </details>
      )}
    </div>
  );
}

export { emptyContent };
