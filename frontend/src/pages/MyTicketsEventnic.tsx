import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { getFirestore, collection, query, where, getDocs } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import { app } from '../config/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useEvents, type EventRecord } from '../contexts/EventsContext';
import { EventCover } from '../components/EventCard';
import { isEventPast } from '../utils/eventDates';
import { formatEventDate } from '../utils/eventFormat';

interface TicketDoc {
  id: string;
  eventId: string;
  tierId: string;
  status: string;
  attendeeName?: string;
  customerName?: string;
  createdAt?: number;
}

interface TicketView extends TicketDoc {
  event?: EventRecord;
  tierName: string;
  admitsCount: number;
}

function TicketRow({ ticket, past, onOpen }: { ticket: TicketView; past: boolean; onOpen: () => void }) {
  const ev = ticket.event;
  const status = ticket.status === 'checked_in' ? 'Checked in' : past ? 'Event ended' : 'Valid';
  return (
    <article className={`bg-surface rounded-2xl border border-outline-variant overflow-hidden flex flex-col sm:flex-row ${past ? 'opacity-75' : 'card-hover'}`}>
      <div className={`sm:w-52 aspect-[16/9] sm:aspect-auto shrink-0 bg-surface-container ${past ? 'grayscale' : ''}`}>
        <EventCover event={{ title: ev?.title || 'Event', coverImage: ev?.coverImage || '', category: ev?.category || '' }} />
      </div>
      <div className="p-md sm:p-lg flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-md">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-md ${status === 'Valid' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-container text-on-surface-variant'}`}>{status}</span>
            <span className="text-[12px] font-mono text-on-surface-variant">{ticket.id.slice(0, 8).toUpperCase()}</span>
          </div>
          <h3 className="font-bold text-on-surface text-[17px] truncate">{ev?.title || 'Event no longer available'}</h3>
          <p className="text-[14px] text-on-surface-variant">{formatEventDate(ev?.date, ev?.time)}{ev?.location ? ` · ${ev.location}` : ''}</p>
          <p className="text-[14px] text-on-surface-variant mt-0.5">
            {ticket.tierName}{ticket.admitsCount > 1 ? ` · admits ${ticket.admitsCount}` : ''}{ticket.attendeeName ? ` · ${ticket.attendeeName}` : ''}
          </p>
        </div>
        {!past && (
          <button onClick={onOpen} className="btn-primary shrink-0">
            <span className="material-symbols-outlined !text-[18px]">qr_code_2</span> Show ticket
          </button>
        )}
      </div>
    </article>
  );
}

export default function MyTicketsEventnic() {
  const { user } = useAuth();
  const { events, eventsLoaded } = useEvents();
  const [docs, setDocs] = useState<TicketDoc[] | null>(null);
  const [selected, setSelected] = useState<TicketView | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    getDocs(query(collection(getFirestore(app), 'tickets'), where('userId', '==', user.id)))
      .then((snap) => { if (!cancelled) setDocs(snap.docs.map((d) => d.data() as TicketDoc)); })
      .catch((e) => { console.error('Failed to fetch tickets:', e); if (!cancelled) setDocs([]); });
    return () => { cancelled = true; };
  }, [user]);

  if (!user) {
    return (
      <main className="pt-[140px] pb-xxl px-margin text-center min-h-[60vh]">
        <span className="w-14 h-14 rounded-full bg-primary/10 text-primary inline-flex items-center justify-center mb-md">
          <span className="material-symbols-outlined">confirmation_number</span>
        </span>
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Your tickets</h1>
        <p className="text-on-surface-variant mb-lg max-w-[28rem] mx-auto">Bought tickets without an account? Find them with your email or ticket ID — or sign in to see everything in one place.</p>
        <div className="flex flex-col sm:flex-row gap-sm justify-center">
          <Link to="/ticket-lookup" className="btn-primary">Find my tickets</Link>
          <Link to="/login" className="btn-outline">Sign in</Link>
        </div>
      </main>
    );
  }

  const loading = docs === null || !eventsLoaded;
  const tickets: TicketView[] = (docs || [])
    .map((t) => {
      const event = events.find((e) => e.id === t.eventId);
      const tier = event?.ticketTiers?.find((x) => x.id === t.tierId);
      return { ...t, event, tierName: tier?.name || 'General admission', admitsCount: tier?.admitsCount || 1 };
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const isPast = (t: TicketView) => t.status !== 'valid' || (t.event ? isEventPast(t.event) : true);
  const upcoming = tickets.filter((t) => !isPast(t)).sort((a, b) => (a.event?.date || '').localeCompare(b.event?.date || ''));
  const past = tickets.filter(isPast);

  return (
    <main className="max-w-[960px] mx-auto px-margin pt-[104px] pb-xxl">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-md mb-xl">
        <div>
          <h1 className="text-[30px] font-bold text-on-surface">My tickets</h1>
          <p className="text-on-surface-variant">Show the QR code at the entrance — on your phone or printed.</p>
        </div>
        <Link to="/explore" className="btn-outline shrink-0">
          <span className="material-symbols-outlined !text-[18px]">explore</span> Find events
        </Link>
      </header>

      {loading ? (
        <div className="space-y-md">
          {[0, 1].map((i) => <div key={i} className="skeleton h-36 !rounded-2xl" />)}
        </div>
      ) : tickets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-outline-variant bg-surface-container-low px-lg py-xxl text-center">
          <h2 className="text-[18px] font-bold text-on-surface">No tickets yet</h2>
          <p className="text-on-surface-variant mt-1 mb-lg">Tickets you buy while signed in will show up here.</p>
          <div className="flex flex-col sm:flex-row gap-sm justify-center">
            <Link to="/explore" className="btn-primary">Browse events</Link>
            <Link to="/ticket-lookup" className="btn-outline">Find tickets bought as a guest</Link>
          </div>
        </div>
      ) : (
        <div className="space-y-xxl">
          <section>
            <h2 className="text-[18px] font-bold text-on-surface mb-md">Upcoming <span className="text-on-surface-variant font-normal">({upcoming.length})</span></h2>
            {upcoming.length === 0 ? (
              <p className="text-on-surface-variant rounded-2xl border border-outline-variant p-lg text-center">No upcoming tickets.</p>
            ) : (
              <div className="space-y-md">
                {upcoming.map((t) => <TicketRow key={t.id} ticket={t} past={false} onOpen={() => setSelected(t)} />)}
              </div>
            )}
          </section>
          {past.length > 0 && (
            <section>
              <h2 className="text-[18px] font-bold text-on-surface mb-md">Past <span className="text-on-surface-variant font-normal">({past.length})</span></h2>
              <div className="space-y-md">
                {past.map((t) => <TicketRow key={t.id} ticket={t} past onOpen={() => setSelected(t)} />)}
              </div>
            </section>
          )}
        </div>
      )}

      <AnimatePresence>
        {selected && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-md bg-black/60 backdrop-blur-sm"
            onClick={() => setSelected(null)}
            role="dialog" aria-modal="true" aria-label="Ticket QR code"
          >
            <motion.div
              initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-surface rounded-3xl shadow-2xl w-full max-w-[380px] overflow-hidden"
            >
              <div className="p-lg text-center border-b border-dashed border-outline-variant relative">
                <button onClick={() => setSelected(null)} className="absolute top-3 right-3 w-9 h-9 rounded-full hover:bg-surface-container flex items-center justify-center" aria-label="Close">
                  <span className="material-symbols-outlined !text-[20px]">close</span>
                </button>
                <p className="text-[13px] font-semibold text-primary">{selected.tierName}</p>
                <h3 className="text-[19px] font-bold text-on-surface leading-tight px-lg">{selected.event?.title}</h3>
                <p className="text-[14px] text-on-surface-variant mt-1">{formatEventDate(selected.event?.date, selected.event?.time)}</p>
              </div>
              <div className="p-lg flex flex-col items-center">
                <div className="bg-white p-3 rounded-2xl border border-outline-variant">
                  <QRCodeSVG value={selected.id} size={200} level="H" />
                </div>
                <p className="font-mono font-semibold tracking-widest text-on-surface mt-md select-all">{selected.id.slice(0, 8).toUpperCase()}</p>
                {selected.attendeeName && <p className="text-[14px] text-on-surface-variant">{selected.attendeeName}</p>}
                <p className="text-[12px] text-on-surface-variant text-center mt-md">Turn your screen brightness up when scanning.</p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
