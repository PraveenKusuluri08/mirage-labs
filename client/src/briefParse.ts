import type { BriefContent, BriefItem } from './types';

export const emptyContent = (): BriefContent => ({
  name: '', tagline: '', about: '', address: '', phone: '', email: '', hours: '', links: '',
  items: [], sectionText: {}, orderMode: 'contact', payLink: '', delivery: '', images: [],
});

const PRICE = /((?:[$€£₹¥]|Rs\.?|INR|USD|EUR|GBP)\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:[$€£₹¥]|USD|EUR|GBP|INR|rs\b|dollars?|euros?|rupees?))/i;
const EDGE = /^[\s\-–—:|,·•*]+|[\s\-–—:|,·•*]+$/g;

/**
 * Turns a pasted price list ("Croissant - $3.50 - buttery and flaky", one per line) into product rows.
 * The price is found by its currency, so names with dashes and commas stay whole.
 */
export function parseItems(text: string): BriefItem[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40).map((line) => {
    const m = PRICE.exec(line);
    if (!m) {
      const [name, ...rest] = line.split(/\s+[-–—:|]\s+/);
      return { name: name.replace(EDGE, ''), price: '', description: rest.join(' – ').replace(EDGE, '') };
    }
    const before = line.slice(0, m.index).replace(EDGE, '');
    const after = line.slice(m.index + m[0].length).replace(EDGE, '');
    if (before) return { name: before, price: m[1].trim(), description: after };
    const [name, ...rest] = after.split(/\s+[-–—:|]\s+/);
    return { name: name.replace(EDGE, ''), price: m[1].trim(), description: rest.join(' – ').replace(EDGE, '') };
  }).filter((i) => i.name);
}

/** How much of the useful details are filled in, for the "7 of 11" counter. */
export function filledCount(c: BriefContent, sections: string[], wants: { place: boolean; hours: boolean; items: boolean; order: boolean }) {
  const checks = [
    !!c.name, !!c.tagline, !!c.about, !!(c.phone || c.email),
    ...(wants.place ? [!!c.address] : []),
    ...(wants.hours ? [!!c.hours] : []),
    ...(wants.items ? [c.items.length > 0, c.items.some((i) => i.price), c.items.some((i) => i.image)] : []),
    // The default choice only counts once it has what it needs: a way to reach them, or their payment link.
    ...(wants.order ? [c.orderMode === 'catalog' || (c.orderMode === 'paylink' ? !!c.payLink : !!(c.email || (c.orderMode === 'contact' && c.phone)))] : []),
    c.images.length > 0,
    sections.some((s) => (c.sectionText[s] ?? '').trim()),
  ];
  return { done: checks.filter(Boolean).length, total: checks.length };
}
