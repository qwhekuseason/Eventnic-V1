import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import { promptText } from '../utils/confirmAction';
import toast from 'react-hot-toast';
import { secureId } from '../config/api';
import { api, errorMessage } from '../lib/api';
import { useAuth } from './AuthContext';

/** Paystack reference plus buyer contact details, sent so the backend can verify the charge and send/look up tickets. */
export interface PurchasePayment {
  reference?: string;
  buyerName?: string;
  buyerEmail?: string;
  buyerPhone?: string;
}

export type EventStatus = 'draft' | 'pending' | 'published' | 'rejected';

export interface TicketTier {
  id: string;
  name: string;
  price: number;
  quantity: number;
  sold: number;
  admitsCount?: number;
}

export interface Speaker {
  id: string;
  name: string;
  title: string;
  imageUrl?: string;
}

export interface AgendaItem {
  id: string;
  title: string;
  start: string;
  end: string;
  description: string;
}

export interface Nominee {
  id: string;
  name: string;
  description: string;
  votes: number;
  email?: string;
  imageUrl?: string;
  /** Nominee code voters type on USSD (e.g. "07"); assigned by the server in API mode. */
  code?: string;
  phone?: string;
  socialLink?: string;
  /** Managers only: the nominee has signed in and linked this profile. */
  claimed?: boolean;
}

export interface VotingCategory {
  id: string;
  name: string;
  nominees: Nominee[];
}

export interface EventRecord {
  id: string;
  slug: string;
  title: string;
  category: string;
  locationType: string;
  location: string;
  locationCoordinates?: { lat: number; lng: number } | null;
  description: string;
  coverImage: string;
  date: string;
  time: string;
  organizerEmail: string;
  organizerName: string;
  votePrice: number;
  /** Organizer-chosen USSD event code (API mode). */
  ussdCode?: string;
  speakers: Speaker[];
  votingEnabled: boolean;
  votingEndDate?: string;
  votingCategories: VotingCategory[];
  ticketTiers: TicketTier[];
  agenda: AgendaItem[];
  rsvpEnabled: boolean;
  status: EventStatus;
  createdAt: number;
  feeBearer?: 'customer' | 'organizer'; // whether customer or organizer absorbs platform fee
  coAdmins?: { id: string; email: string; name?: string; role: string; addedAt: number }[];
}

/** In-progress event used by the multi-step create wizard. */
export interface DraftEvent {
  title: string;
  category: string;
  locationType: string;
  location: string;
  locationCoordinates?: { lat: number; lng: number } | null;
  description: string;
  coverImage: string;
  date: string;
  time: string;
  speakers: Speaker[];
  votingEnabled: boolean;
  votingEndDate?: string;
  votingCategories: VotingCategory[];
  /** GH₵ per vote. Votes are always paid, so voting events need one before review. */
  votePrice?: number;
  ussdCode?: string;
  ticketTiers: TicketTier[];
  agenda: AgendaItem[];
  rsvpEnabled: boolean;
  feeBearer?: 'customer' | 'organizer';
  coAdmins?: { id: string; email: string; name?: string; role: string; addedAt: number }[];
}

const DRAFT_KEY = 'eventnic_draft_v2';
const VOTES_KEY = 'eventnic_votes_v2';

export const uid = () => secureId().slice(0, 8);

export const slugify = (s: string) =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || `event-${uid()}`;

export const emptyDraft = (): DraftEvent => ({
  title: '',
  category: '',
  locationType: 'physical',
  location: '',
  locationCoordinates: null,
  description: '',
  coverImage: '',
  date: '',
  time: '',
  speakers: [],
  votingEnabled: false,
  votingEndDate: '',
  votingCategories: [],
  ticketTiers: [],
  agenda: [],
  rsvpEnabled: false,
  feeBearer: 'customer',
  coAdmins: [],
});

// ---- Pure aggregate helpers (work on a single event) ----
export const eventSold = (e: EventRecord) => e.ticketTiers.reduce((n, t) => n + (t.sold || 0), 0);
export const eventCapacity = (e: EventRecord) => e.ticketTiers.reduce((n, t) => n + (t.quantity || 0), 0);
export const eventRevenue = (e: EventRecord) =>
  e.ticketTiers.reduce((n, t) => n + (t.sold || 0) * (t.price || 0), 0);
export const eventSoldPct = (e: EventRecord) => {
  const cap = eventCapacity(e);
  return cap > 0 ? Math.round((eventSold(e) / cap) * 100) : 0;
};
export const eventTotalVotes = (e: EventRecord) =>
  e.votingEnabled ? e.votingCategories.reduce((acc, cat) => acc + cat.nominees.reduce((n, nom) => n + nom.votes, 0), 0) : 0;
export const eventVotingRevenue = (e: EventRecord) =>
  eventTotalVotes(e) * (e.votePrice || 0);
export const eventTotalRevenue = (e: EventRecord) =>
  eventRevenue(e) + eventVotingRevenue(e);

export interface PlatformTotals {
  totalEvents: number;
  activeEvents: number;
  pending: number;
  revenue: number;
  ticketsSold: number;
}

export interface OrganizerTotals {
  revenue: number; // Combined total revenue (tickets + votes)
  ticketRevenue: number; // Portion from tickets
  votingRevenue: number; // Portion from votes
  totalVotes: number; // Total votes across all categories
  ticketsSold: number;
  activeEvents: number;
  totalEvents: number;
}

export interface NomineeStanding {
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  categoryId: string;
  category: string;
  nomineeId: string;
  description?: string;
  imageUrl?: string;
  socialLink?: string;
  votes: number;
  rank: number;
  totalNominees: number;
  leaderVotes: number;
}

interface EventsContextType {
  events: EventRecord[];
  eventsLoaded: boolean;
  draft: DraftEvent;
  // queries
  getEvent: (idOrSlug: string) => EventRecord | undefined;
  getEventsByOrganizer: (email: string) => EventRecord[];
  getPublishedEvents: () => EventRecord[];
  getPendingEvents: () => EventRecord[];
  platformTotals: () => PlatformTotals;
  organizerTotals: (email: string) => OrganizerTotals;
  nomineeStandings: (name: string) => NomineeStanding[];
  hasVoted: (eventId: string, categoryId: string) => boolean;
  // mutations
  createEvent: (data: DraftEvent, status: EventStatus, organizerEmail: string, organizerName: string, votePrice: number) => Promise<EventRecord>;
  updateEvent: (id: string, patch: Partial<EventRecord>) => Promise<void>;
  deleteEvent: (id: string) => Promise<void>;
  approveEvent: (id: string) => Promise<void>;
  /** The reason is shown to the organizer (required with the Postgres API). */
  rejectEvent: (id: string, reason?: string) => Promise<void>;
  /** Re-reads events from the server (API mode; a no-op with Firestore's live updates). */
  reloadEvents: () => Promise<void>;
  castVote: (eventId: string, categoryId: string, nomineeId: string, qty?: number, reference?: string) => Promise<boolean>;
  recordPurchase: (eventId: string, tierId: string, qty: number, attendeeNames?: string[], payment?: PurchasePayment) => Promise<string[]>;
  // draft
  updateDraft: (patch: Partial<DraftEvent>) => void;
  resetDraft: () => void;
}

const EventsContext = createContext<EventsContextType | undefined>(undefined);

function loadDraft(): DraftEvent {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return { ...emptyDraft(), ...JSON.parse(raw) };
  } catch (err) {
    console.error('Failed to parse stored draft:', err);
  }
  return emptyDraft();
}

function loadVotes(): string[] {
  try {
    const raw = localStorage.getItem(VOTES_KEY);
    if (raw) return JSON.parse(raw) as string[];
  } catch {
    /* ignore */
  }
  return [];
}


type ApiCoAdmin = { id: string; email: string; name: string | null; role: string; addedAt: number };
interface EventDto extends Omit<EventRecord, 'status' | 'organizerEmail' | 'coAdmins'> {
  organizerId: string;
  nominationsOpen: boolean;
  status: EventStatus | 'ended';
  manage?: { organizerEmail: string | null; rejectionReason: string | null; coAdmins: ApiCoAdmin[] };
}

/** Team roles in the organizer UI map onto the two the API knows. */
const toApiManagerRole = (role: string) => (role === 'scanner' || role === 'door_staff' ? 'check-in' : 'co-admin');
const fromApiManagerRole = (role: string) => (role === 'check-in' ? 'scanner' : 'co_organizer');

export type ApiEventRecord = EventRecord & { organizerId?: string; nominationsOpen?: boolean; rejectionReason?: string | null; ended?: boolean };

const fromDto = (d: EventDto): ApiEventRecord => {
  const { manage, status, ...rest } = d;
  return {
    ...rest,
    // Pages treat past events by date; 'ended' only exists on the server.
    status: status === 'ended' ? 'published' : status,
    ended: status === 'ended',
    organizerEmail: manage?.organizerEmail ?? '',
    rejectionReason: manage?.rejectionReason ?? null,
    coAdmins: manage?.coAdmins.map((c) => ({ id: c.id, email: c.email, name: c.name ?? undefined, role: fromApiManagerRole(c.role), addedAt: c.addedAt })),
    speakers: (rest.speakers ?? []) as Speaker[],
    agenda: (rest.agenda ?? []) as AgendaItem[],
  };
};

const EVENT_FIELDS = [
  'title', 'category', 'locationType', 'location', 'locationCoordinates', 'description', 'coverImage', 'date', 'time',
  'speakers', 'agenda', 'rsvpEnabled', 'votingEnabled', 'votingEndDate', 'votePrice', 'nominationsOpen', 'feeBearer', 'ussdCode',
] as const;

const pick = (src: Record<string, unknown>, keys: readonly string[]) => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k];
  return out;
};

const structureBody = (tiers?: TicketTier[], categories?: VotingCategory[]) => ({
  ...(tiers ? { ticketTiers: tiers.map((t) => ({ id: t.id, name: t.name, price: Number(t.price) || 0, quantity: Number(t.quantity) || 0, admitsCount: t.admitsCount || undefined })) } : {}),
  ...(categories ? {
    votingCategories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      nominees: c.nominees.map((n) => ({
        id: n.id, name: n.name, description: n.description || '', email: n.email || '', phone: n.phone || '', imageUrl: n.imageUrl || '', socialLink: n.socialLink || '',
      })),
    })),
  } : {}),
});

/** Image-carrying saves can take a while on a slow connection. */
const SAVE_TIMEOUT = 60_000;

export function EventsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [events, setEvents] = useState<ApiEventRecord[]>([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [draft, setDraft] = useState<DraftEvent>(loadDraft);
  const [votes] = useState<string[]>(loadVotes);
  const loadSeq = useRef(0);

  useEffect(() => { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); }, [draft]);
  useEffect(() => { localStorage.setItem(VOTES_KEY, JSON.stringify(votes)); }, [votes]);

  const role = user?.role;
  const userId = user?.id;

  /** Public events, plus the caller's own (any status), plus everything for admins. */
  const reloadEvents = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const loadPublic = async () => {
        const out: EventDto[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 5; page++) {
          const res: { events: EventDto[]; nextCursor: string | null } = await api('/api/events', { query: { limit: 100, cursor } });
          out.push(...res.events);
          cursor = res.nextCursor;
          if (!cursor) break;
        }
        return out;
      };
      const none = { events: [] as EventDto[] };
      const [pub, mine, all] = await Promise.all([
        loadPublic(),
        userId ? api<{ events: EventDto[] }>('/api/events/mine').catch(() => none) : none,
        userId && role === 'ADMIN' ? api<{ events: EventDto[] }>('/api/admin/events').catch(() => none) : none,
      ]);
      const extra = [...mine.events, ...all.events];
      if (seq !== loadSeq.current) return;
      // Managed copies carry the organizer email and team, so they win over public ones.
      const byId = new Map<string, ApiEventRecord>();
      for (const d of pub) byId.set(d.id, fromDto(d));
      for (const d of extra) byId.set(d.id, fromDto(d));
      setEvents([...byId.values()].sort((a, b) => b.createdAt - a.createdAt));
    } catch (err) {
      console.error('Could not load events', err);
    } finally {
      if (seq === loadSeq.current) setEventsLoaded(true);
    }
  }, [userId, role]);

  // Fetching from the API on mount and when the signed-in user changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void reloadEvents(); }, [reloadEvents]);

  // Stand-in for live updates until results stream over SSE: refresh when the tab comes back
  // and once a minute while it is open.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void reloadEvents(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void reloadEvents(); }, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [reloadEvents]);

  const upsert = useCallback((d: EventDto) => {
    const rec = fromDto(d);
    setEvents((prev) => {
      const i = prev.findIndex((e) => e.id === rec.id);
      if (i === -1) return [rec, ...prev];
      const next = [...prev];
      // A public copy (no manage block) must not wipe the team we already know.
      next[i] = d.manage ? rec : { ...rec, organizerEmail: prev[i].organizerEmail, coAdmins: prev[i].coAdmins, rejectionReason: prev[i].rejectionReason };
      return next;
    });
    return rec;
  }, []);

  /**
   * Events run by this person: owned (by id, so phone-only accounts work) or co-organized (by
   * email). An empty email never matches, since public copies carry no organizer email.
   */
  const byOrganizer = useCallback((email: string) => {
    const lower = email.trim().toLowerCase();
    const isMe = Boolean(userId) && (lower === '' || user?.email.toLowerCase() === lower);
    return events.filter((e) =>
      (isMe && e.organizerId === userId)
      || (lower !== '' && e.organizerEmail.toLowerCase() === lower)
      || (lower !== '' && (e.coAdmins?.some((a) => a.email.toLowerCase() === lower) ?? false)));
  }, [events, userId, user?.email]);

  const getEvent = useCallback((idOrSlug: string) => events.find((e) => e.id === idOrSlug || e.slug === idOrSlug), [events]);
  const getEventsByOrganizer = useCallback((email: string) => byOrganizer(email).sort((a, b) => b.createdAt - a.createdAt), [byOrganizer]);
  const getPublishedEvents = useCallback(() => events.filter((e) => e.status === 'published').sort((a, b) => b.createdAt - a.createdAt), [events]);
  const getPendingEvents = useCallback(() => events.filter((e) => e.status === 'pending').sort((a, b) => b.createdAt - a.createdAt), [events]);

  const platformTotals = useCallback((): PlatformTotals => {
    const published = events.filter((e) => e.status === 'published');
    return {
      totalEvents: events.length,
      activeEvents: published.filter((e) => !e.ended).length,
      pending: events.filter((e) => e.status === 'pending').length,
      revenue: published.reduce((n, e) => n + eventTotalRevenue(e), 0),
      ticketsSold: published.reduce((n, e) => n + eventSold(e), 0),
    };
  }, [events]);

  const organizerTotals = useCallback((email: string): OrganizerTotals => {
    const mine = byOrganizer(email);
    const ticketRevenue = mine.reduce((n, e) => n + eventRevenue(e), 0);
    const votingRevenue = mine.reduce((n, e) => n + eventVotingRevenue(e), 0);
    return {
      revenue: ticketRevenue + votingRevenue,
      ticketRevenue,
      votingRevenue,
      totalVotes: mine.reduce((n, e) => n + eventTotalVotes(e), 0),
      ticketsSold: mine.reduce((n, e) => n + eventSold(e), 0),
      activeEvents: mine.filter((e) => e.status === 'published' && !e.ended).length,
      totalEvents: mine.length,
    };
  }, [byOrganizer]);

  const nomineeStandings = useCallback((name: string): NomineeStanding[] => {
    const target = name.trim().toLowerCase();
    const out: NomineeStanding[] = [];
    for (const e of events) {
      if (!e.votingEnabled) continue;
      for (const cat of e.votingCategories) {
        const sorted = [...cat.nominees].sort((a, b) => b.votes - a.votes);
        const idx = sorted.findIndex((n) => n.name.trim().toLowerCase() === target);
        if (idx === -1) continue;
        out.push({
          eventId: e.id, eventSlug: e.slug, eventTitle: e.title, categoryId: cat.id, category: cat.name,
          nomineeId: sorted[idx].id, description: sorted[idx].description, imageUrl: sorted[idx].imageUrl,
          votes: sorted[idx].votes, rank: idx + 1, totalNominees: sorted.length, leaderVotes: sorted[0]?.votes ?? 0,
        });
      }
    }
    return out;
  }, [events]);

  const hasVoted = useCallback((eventId: string, categoryId: string) => votes.includes(`${eventId}:${categoryId}`), [votes]);

  const syncManagers = useCallback(async (id: string, wanted: NonNullable<EventRecord['coAdmins']>, current: NonNullable<EventRecord['coAdmins']>) => {
    const key = (e: string) => e.trim().toLowerCase();
    const have = new Map(current.map((c) => [key(c.email), c]));
    const want = new Map(wanted.map((c) => [key(c.email), c]));
    for (const [email, c] of have) if (!want.has(email)) await api(`/api/events/${id}/managers/${c.id}`, { method: 'DELETE' });
    for (const [email, c] of want) {
      if (!have.has(email)) await api(`/api/events/${id}/managers`, { method: 'POST', body: { email, name: c.name || undefined, role: toApiManagerRole(c.role) } });
    }
  }, []);

  const fetchOne = useCallback(async (id: string) => upsert(await api<EventDto>(`/api/events/${encodeURIComponent(id)}`)), [upsert]);

  const createEvent = useCallback(async (data: DraftEvent, status: EventStatus): Promise<EventRecord> => {
    const body = {
      ...pick(data as unknown as Record<string, unknown>, EVENT_FIELDS),
      ...structureBody(data.ticketTiers, data.votingEnabled ? data.votingCategories : []),
      status: status === 'draft' ? 'draft' : 'pending',
    };
    const created = await api<EventDto>('/api/events', { method: 'POST', body, timeoutMs: SAVE_TIMEOUT });
    upsert(created);
    if (data.coAdmins?.length) {
      await syncManagers(created.id, data.coAdmins, []);
      return fetchOne(created.id);
    }
    return fromDto(created);
  }, [upsert, syncManagers, fetchOne]);

  const updateEvent = useCallback(async (id: string, patch: Partial<EventRecord>) => {
    const current = events.find((e) => e.id === id);
    const fields = pick(patch as Record<string, unknown>, EVENT_FIELDS);
    if (Object.keys(fields).length) {
      upsert(await api<EventDto>(`/api/events/${id}`, { method: 'PATCH', body: fields, timeoutMs: SAVE_TIMEOUT }));
    }
    if (patch.ticketTiers || patch.votingCategories) {
      upsert(await api<EventDto>(`/api/events/${id}/structure`, { method: 'PUT', body: structureBody(patch.ticketTiers, patch.votingCategories), timeoutMs: SAVE_TIMEOUT }));
    }
    if (patch.coAdmins) {
      await syncManagers(id, patch.coAdmins, current?.coAdmins ?? []);
      await fetchOne(id);
    }
    if (patch.status && patch.status !== current?.status) {
      if (patch.status === 'pending') upsert(await api<EventDto>(`/api/events/${id}/submit`, { method: 'POST' }));
      else if (patch.status === 'published') upsert(await api<EventDto>(`/api/admin/events/${id}/approve`, { method: 'POST' }));
      else if (patch.status === 'rejected') {
        upsert(await api<EventDto>(`/api/admin/events/${id}/reject`, { method: 'POST', body: { reason: 'This event does not meet our listing guidelines yet.' } }));
      }
    }
  }, [events, upsert, syncManagers, fetchOne]);

  const deleteEvent = useCallback(async (id: string) => {
    await api(`/api/events/${id}`, { method: 'DELETE' });
    setEvents((prev) => prev.filter((e) => e.id !== id));
  }, []);

  // Nominees claim their profile by email (Phase 4), so approval no longer creates accounts.
  // Admin pages call these without handling errors, so they report back here.
  const approveEvent = useCallback(async (id: string) => {
    try {
      const d = upsert(await api<EventDto>(`/api/admin/events/${id}/approve`, { method: 'POST' }));
      toast.success(`${d.title} is live.`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }, [upsert]);

  const rejectEvent = useCallback(async (id: string, reason?: string) => {
    const title = events.find((e) => e.id === id)?.title ?? 'this event';
    const text = reason?.trim() || await promptText({
      title: `Reject ${title}?`,
      description: 'The organizer sees your reason and can fix the event and send it again.',
      confirmLabel: 'Reject event',
      destructive: true,
      input: { label: 'Reason for the organizer', placeholder: 'e.g. Add a clear cover image and the venue address.', required: true },
    });
    if (!text) return;
    try {
      upsert(await api<EventDto>(`/api/admin/events/${id}/reject`, { method: 'POST', body: { reason: text } }));
      toast.success(`${title} was sent back to the organizer.`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }, [events, upsert]);

  // Votes are always paid on the API: they go through orders (utils/orders) and are counted
  // only after Paystack confirms the payment. There is no free vote to cast.
  const castVote = useCallback(async () => false, []);

  const recordPurchase = useCallback(async (): Promise<string[]> => {
    throw new Error('Tickets are bought through orders. Please refresh the page and try again.');
  }, []);

  const updateDraft = useCallback((p: Partial<DraftEvent>) => setDraft((prev) => ({ ...prev, ...p })), []);
  const resetDraft = useCallback(() => setDraft(emptyDraft()), []);

  const value: EventsContextType = {
    events, eventsLoaded, draft,
    getEvent, getEventsByOrganizer, getPublishedEvents, getPendingEvents, platformTotals, organizerTotals, nomineeStandings, hasVoted,
    createEvent, updateEvent, deleteEvent, approveEvent, rejectEvent, castVote, recordPurchase,
    updateDraft, resetDraft, reloadEvents,
  };

  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}


export function useEvents() {
  const ctx = useContext(EventsContext);
  if (ctx === undefined) throw new Error('useEvents must be used within an EventsProvider');
  return ctx;
}
