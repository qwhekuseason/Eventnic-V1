import type { EventRecord } from '../contexts/EventsContext';

export const priceLabel = (e: EventRecord) => {
  const prices = (e.ticketTiers || []).map((t) => Number(t.price)).filter((p) => p > 0);
  if (prices.length === 0) return 'Free';
  const min = Math.min(...prices);
  return e.ticketTiers.length > 1 ? `From GH₵ ${min.toLocaleString()}` : `GH₵ ${min.toLocaleString()}`;
};

/** "Sat, 11 Jul" style date, or "Date TBA". */
export const formatEventDate = (date?: string, time?: string) => {
  if (!date) return 'Date TBA';
  const d = new Date(`${date}T${time || '12:00'}`);
  if (Number.isNaN(d.getTime())) return date;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return time ? `${day} · ${time}` : day;
};

/** "Saturday, 11 July 2026", or null when the date is missing/invalid. */
export const formatLongDate = (date?: string) => {
  if (!date) return null;
  const d = new Date(`${date}T12:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

/** Short month + day for date badges: { month: 'JUL', day: '11' }. */
export const dateBadge = (date?: string) => {
  if (!date) return null;
  const d = new Date(`${date}T12:00`);
  if (Number.isNaN(d.getTime())) return null;
  return { month: d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase(), day: String(d.getDate()) };
};

export const money = (n: number) =>
  'GH₵ ' + (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The code voters type on USSD; older Firestore events fall back to the id prefix. */
export const nomineeCode = (n: { id: string; code?: string }) => n.code || n.id.slice(0, 4).toUpperCase();
