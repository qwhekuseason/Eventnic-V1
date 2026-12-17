/**
 * Live vote counts over Server-Sent Events (API mode). The server polls once per event and
 * pushes only when counts change, so many watchers cost the database nothing extra.
 */
import { useEffect, useState } from 'react';
import { apiOrigin, api } from './api';

export interface LiveResults {
  eventId: string;
  totalVotes: number;
  categories: Array<{ id: string; name: string; nominees: Array<{ id: string; name: string; votes: number }> }>;
}

/** nomineeId → votes, kept current while the page is open. Null until the first update. */
export function useLiveVotes(idOrSlug: string | undefined): Map<string, number> | null {
  const [votes, setVotes] = useState<Map<string, number> | null>(null);

  useEffect(() => {
    if (!idOrSlug) return;
    const path = `/api/events/${encodeURIComponent(idOrSlug)}/results`;
    const apply = (r: LiveResults) => {
      const next = new Map<string, number>();
      for (const c of r.categories) for (const n of c.nominees) next.set(n.id, n.votes);
      setVotes(next);
    };

    if (typeof EventSource === 'undefined') {
      // Old browsers: poll instead.
      let alive = true;
      const tick = () => api<LiveResults>(path).then((r) => alive && apply(r)).catch(() => {});
      tick();
      const timer = window.setInterval(tick, 10_000);
      return () => { alive = false; window.clearInterval(timer); };
    }

    // EventSource reconnects by itself (the server sends retry: 5000).
    const source = new EventSource(`${apiOrigin}${path}/stream`);
    source.addEventListener('results', (e) => {
      try { apply(JSON.parse((e as MessageEvent<string>).data) as LiveResults); } catch { /* ignore a bad frame */ }
    });
    return () => source.close();
  }, [idOrSlug]);

  return votes;
}

/** Fees the server will charge, for showing totals before checkout. */
export interface Fees { ticketFeePercent: number; voteFeePercent: number; vendorListingFee?: number }
let feesPromise: Promise<Fees> | null = null;
export const loadApiFees = () => {
  feesPromise ??= api<Fees>('/api/fees').catch((err) => { feesPromise = null; throw err; });
  return feesPromise;
};
