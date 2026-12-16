import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import { getFirestore, collection, doc, updateDoc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { app } from '../config/firebase';
import { showCredentials } from '../utils/credentialsDialog';
import { apiBaseUrl, secureId, securePassword } from '../config/api';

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
  rejectEvent: (id: string) => Promise<void>;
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

const db = getFirestore(app);
const auth = getAuth(app);

export function EventsProvider({ children }: { children: ReactNode }) {
  const [events, setEvents] = useState<EventRecord[]>([]);
  // False until the first Firestore snapshot arrives, so pages can show a skeleton
  // instead of "not found" while events are still loading.
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [draft, setDraft] = useState<DraftEvent>(loadDraft);
  const [votes, setVotes] = useState<string[]>(loadVotes);

  // Sync events from Firestore
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, 'events'), (snapshot) => {
      const liveEvents: EventRecord[] = [];
      snapshot.forEach((doc) => {
        liveEvents.push(doc.data() as EventRecord);
      });
      // Sort by creation date descending
      setEvents(liveEvents.sort((a, b) => b.createdAt - a.createdAt));
      setEventsLoaded(true);
    }, (error) => {
      console.error("Error fetching live events:", error);
      setEventsLoaded(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft]);

  useEffect(() => {
    localStorage.setItem(VOTES_KEY, JSON.stringify(votes));
  }, [votes]);

  const getEvent = useCallback(
    (idOrSlug: string) => events.find((e) => e.id === idOrSlug || e.slug === idOrSlug),
    [events],
  );

  const getEventsByOrganizer = useCallback(
    (email: string) => {
      const lower = email.toLowerCase();
      return events
        .filter((e) => e.organizerEmail.toLowerCase() === lower || (e.coAdmins && e.coAdmins.some((a) => a.email.toLowerCase() === lower)))
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    [events],
  );

  const getPublishedEvents = useCallback(
    () => events.filter((e) => e.status === 'published').sort((a, b) => b.createdAt - a.createdAt),
    [events],
  );

  const getPendingEvents = useCallback(
    () => events.filter((e) => e.status === 'pending').sort((a, b) => b.createdAt - a.createdAt),
    [events],
  );

  const platformTotals = useCallback((): PlatformTotals => {
    const published = events.filter((e) => e.status === 'published');
    return {
      totalEvents: events.length,
      activeEvents: published.length,
      pending: events.filter((e) => e.status === 'pending').length,
      revenue: published.reduce((n, e) => n + eventTotalRevenue(e), 0),
      ticketsSold: published.reduce((n, e) => n + eventSold(e), 0),
    };
  }, [events]);

  const organizerTotals = useCallback(
    (email: string): OrganizerTotals => {
      const lower = email.toLowerCase();
      const mine = events.filter((e) => e.organizerEmail.toLowerCase() === lower || (e.coAdmins && e.coAdmins.some((a) => a.email.toLowerCase() === lower)));
      const ticketRevenue = mine.reduce((n, e) => n + eventRevenue(e), 0);
      const votingRevenue = mine.reduce((n, e) => n + eventVotingRevenue(e), 0);
      const totalVotes = mine.reduce((n, e) => n + eventTotalVotes(e), 0);
      return {
        revenue: ticketRevenue + votingRevenue,
        ticketRevenue,
        votingRevenue,
        totalVotes,
        ticketsSold: mine.reduce((n, e) => n + eventSold(e), 0),
        activeEvents: mine.filter((e) => e.status === 'published').length,
        totalEvents: mine.length,
      };
    },
    [events],
  );

  const nomineeStandings = useCallback(
    (name: string): NomineeStanding[] => {
      const target = name.trim().toLowerCase();
      const out: NomineeStanding[] = [];
      for (const e of events) {
        if (!e.votingEnabled) continue;
        for (const cat of e.votingCategories) {
          const sorted = [...cat.nominees].sort((a, b) => b.votes - a.votes);
          const idx = sorted.findIndex((n) => n.name.trim().toLowerCase() === target);
          if (idx === -1) continue;
          out.push({
            eventId: e.id,
            eventSlug: e.slug,
            eventTitle: e.title,
            categoryId: cat.id,
            category: cat.name,
            nomineeId: sorted[idx].id,
            description: sorted[idx].description,
            imageUrl: sorted[idx].imageUrl,
            socialLink: (sorted[idx] as Nominee & { socialLink?: string }).socialLink,
            votes: sorted[idx].votes,
            rank: idx + 1,
            totalNominees: sorted.length,
            leaderVotes: sorted[0]?.votes ?? 0,
          });
        }
      }
      return out;
    },
    [events],
  );

  const hasVoted = useCallback(
    (eventId: string, categoryId: string) => votes.includes(`${eventId}:${categoryId}`),
    [votes],
  );

  const createEvent = useCallback(
    async (data: DraftEvent, status: EventStatus, organizerEmail: string, organizerName: string, votePrice: number): Promise<EventRecord> => {
      const token = await auth.currentUser?.getIdToken();
      
      const response = await fetch(`${apiBaseUrl}/api/events/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ data, status, organizerEmail, organizerName, votePrice })
      });

      if (!response.ok) {
        throw new Error('Failed to create event via backend');
      }

      const result = await response.json();
      return result.record;
    },
    [],
  );

  const updateEvent = useCallback(async (id: string, patch: Partial<EventRecord>) => {
    // Tiers and categories carry sold/vote counters, so they are saved through the backend,
    // which keeps the server's counts. Everything else is written directly.
    const { ticketTiers, votingCategories, ...rest } = patch;
    if (ticketTiers || votingCategories) {
      const token = await getAuth(app).currentUser?.getIdToken();
      const res = await fetch(`${apiBaseUrl}/api/events/${id}/structure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ticketTiers, votingCategories }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to update event');
      }
    }
    if (Object.keys(rest).length) await updateDoc(doc(db, 'events', id), rest);
  }, []);

  const deleteEvent = useCallback(async (id: string) => {
    await deleteDoc(doc(db, 'events', id));
  }, []);

  const approveEvent = useCallback(async (id: string) => {
    // 1. Mark the event as published
    await updateDoc(doc(db, 'events', id), { status: 'published' });

    // 2. Auto-generate nominee accounts for all pre-set nominees in votingCategories
    try {
      const auth = getAuth(app);
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;

      // Find the event from the live snapshot array (captured in this closure via `events` state)
      // We read from Firestore directly so we always have the latest data
      const { getDoc } = await import('firebase/firestore');
      const eventSnap = await getDoc(doc(db, 'events', id));
      if (!eventSnap.exists()) return;

      const eventData = eventSnap.data() as EventRecord;
      const slug = eventData.slug || id;
      const categories = eventData.votingCategories || [];

      const createdAccounts: { name: string; email: string; password: string }[] = [];

      for (const category of categories) {
        for (const nominee of (category.nominees || [])) {
          if (!nominee.name) continue;

          // Build auto email: firstname+eventslug@eventnic.com
          const firstName = nominee.name.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
          const eventAbbr = slug.split('-')[0].toLowerCase();
          const email = `${firstName}+${eventAbbr}@eventnic.com`;
          const password = securePassword();

          try {
            const response = await fetch(`${apiBaseUrl}/api/nominees/create-account`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
              },
              body: JSON.stringify({
                email,
                password,
                name: nominee.name,
                phone: (nominee as any).phone || '',
                imageUrl: nominee.imageUrl || '',
                eventId: id,
              }),
            });

            if (response.ok) {
              createdAccounts.push({ name: nominee.name, email, password });
            } else {
              const errData = await response.json().catch(() => ({}));
              console.warn(`Nominee account creation skipped for "${nominee.name}":`, errData?.error);
            }
          } catch (err) {
            console.warn(`Could not create account for nominee "${nominee.name}":`, err);
          }
        }
      }

      if (createdAccounts.length > 0) {
        showCredentials({ title: 'Event approved', description: `${createdAccounts.length} nominee account${createdAccounts.length === 1 ? ' was' : 's were'} created. Share each login privately with the nominee.`, accounts: createdAccounts });
      }
    } catch (err) {
      // Non-fatal: event is already approved, account creation is best-effort
      console.warn('Auto-generating nominee accounts after approval failed:', err);
    }
  }, []);

  const rejectEvent = useCallback(async (id: string) => {
    await updateDoc(doc(db, 'events', id), { status: 'rejected' });
  }, []);

  const castVote = useCallback(
    async (eventId: string, categoryId: string, nomineeId: string, qty: number = 1, reference?: string): Promise<boolean> => {
      // Signed-in voters are tracked by uid so their votes show on the Voter Dashboard.
      let voterId = getAuth(app).currentUser?.uid || localStorage.getItem('anonVoterId');

      if (!voterId) {
        voterId = uid();
        localStorage.setItem('anonVoterId', voterId);
      }

      try {
        const response = await fetch(`${apiBaseUrl}/api/events/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId, categoryId, nomineeId, qty, voterId, reference })
        });

        if (!response.ok) {
          console.error('Backend rejected vote');
          return false;
        }

        const key = `${eventId}:${categoryId}`;
        setVotes((prev) => [...prev, key]);
        return true;
      } catch (error) {
        console.error('Vote failed:', error);
        return false;
      }
    },
    [votes],
  );

  const recordPurchase = useCallback(async (eventId: string, tierId: string, qty: number, attendeeNames?: string[], payment?: PurchasePayment) => {
    try {
      const auth = getAuth(app);
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : null;
      const res = await fetch(`${apiBaseUrl}/api/events/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ eventId, tierId, qty, attendeeNames, ...payment }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to purchase ticket via backend');
      }
      const data = await res.json().catch(() => ({}));
      return (data.ticketIds as string[]) || [];
    } catch (err) {
      console.error('recordPurchase error:', err);
      throw err;
    }
  }, []);

  const updateDraft = useCallback((patch: Partial<DraftEvent>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetDraft = useCallback(() => setDraft(emptyDraft()), []);

  const value: EventsContextType = {
    events,
    eventsLoaded,
    draft,
    getEvent,
    getEventsByOrganizer,
    getPublishedEvents,
    getPendingEvents,
    platformTotals,
    organizerTotals,
    nomineeStandings,
    hasVoted,
    createEvent,
    updateEvent,
    deleteEvent,
    approveEvent,
    rejectEvent,
    castVote,
    recordPurchase,
    updateDraft,
    resetDraft,
  };

  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}

export function useEvents() {
  const ctx = useContext(EventsContext);
  if (ctx === undefined) throw new Error('useEvents must be used within an EventsProvider');
  return ctx;
}
