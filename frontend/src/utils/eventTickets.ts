import { api } from '../lib/api';

/** A sold ticket as the organizer pages show it (the Firestore shape, which the API maps onto). */
export interface TicketRow {
  id: string;
  eventId: string;
  attendeeName?: string;
  attendeeEmail?: string;
  attendeePhone?: string;
  tierName?: string;
  status: string;
  createdAt?: number;
  checkedInAt?: number | null;
  pricePaid?: number;
  orderReference?: string;
  [key: string]: unknown;
}

interface Attendee {
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  tierName: string;
  pricePaid: number;
  orderReference: string;
  purchasedAt: number;
  checkedInAt: number | null;
}

/** Safety cap: 20 pages of 200 per event. */
const MAX_PAGES = 20;

async function apiAttendees(eventId: string): Promise<TicketRow[]> {
  const out: TicketRow[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res: { attendees: Attendee[]; nextCursor: string | null } = await api(`/api/events/${eventId}/attendees`, { query: { limit: 200, cursor } });
    for (const a of res.attendees) {
      out.push({
        id: a.code,
        eventId,
        attendeeName: a.name,
        attendeeEmail: a.email ?? undefined,
        attendeePhone: a.phone ?? undefined,
        tierName: a.tierName,
        status: a.checkedInAt ? 'checked_in' : 'valid',
        createdAt: a.purchasedAt,
        checkedInAt: a.checkedInAt,
        pricePaid: a.pricePaid,
        orderReference: a.orderReference,
      });
    }
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return out;
}

/** Every ticket sold for these events, newest first. */
export async function loadEventTickets(eventIds: string[]): Promise<TicketRow[]> {
  if (eventIds.length === 0) return [];
  const rows = (await Promise.all(eventIds.map(apiAttendees))).flat();
  return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
