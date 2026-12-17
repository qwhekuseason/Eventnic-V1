import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { GoogleMap, useLoadScript, Marker } from '@react-google-maps/api';
import { useEvents, eventSold, type EventRecord, type TicketTier } from '../contexts/EventsContext';
import { createGoogleCalendarUrl, downloadICSFile } from '../utils/calendar';
import PageSkeleton from '../components/PageSkeleton';
import { EventCover } from '../components/EventCard';
import { isEventPast, isVotingClosed } from '../utils/eventDates';
import { formatLongDate, dateBadge, priceLabel } from '../utils/eventFormat';
import { eventTypeIcon, eventTypeBlock } from '../utils/eventTypes';

const tierRemaining = (t: TicketTier) => Math.max(0, t.quantity - t.sold);
const tierSoldOut = (t: TicketTier) => t.quantity > 0 && t.sold >= t.quantity;
const tierPrice = (t: TicketTier) => (Number(t.price) > 0 ? `GH₵ ${Number(t.price).toLocaleString()}` : 'Free');

/** Small icon + label + value row used in the key-facts list. */
function Fact({ icon, title, children }: { icon: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex gap-md">
      <span className="w-11 h-11 rounded-xl border border-outline-variant bg-surface flex items-center justify-center shrink-0">
        <span className="material-symbols-outlined !text-[22px] text-on-surface-variant">{icon}</span>
      </span>
      <div className="min-w-0 pt-0.5">
        <p className="font-semibold text-on-surface">{title}</p>
        {children && <div className="text-[14px] text-on-surface-variant mt-0.5">{children}</div>}
      </div>
    </div>
  );
}

function CalendarMenu({ event }: { event: EventRecord }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const data = { title: event.title, date: event.date, time: event.time, location: event.location, description: event.description };

  return (
    <div className="relative inline-block" ref={ref}>
      <button type="button" onClick={() => setOpen(!open)} className="text-primary font-semibold text-[14px] hover:underline inline-flex items-center gap-0.5">
        Add to calendar <span className="material-symbols-outlined !text-[18px]">expand_more</span>
      </button>
      {open && (
        <div className="absolute left-0 mt-1 w-56 bg-surface rounded-xl shadow-xl border border-outline-variant p-1.5 z-30">
          <button type="button" onClick={() => { window.open(createGoogleCalendarUrl(data), '_blank'); setOpen(false); }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-surface-container flex items-center gap-sm text-[14px] text-on-surface">
            <span className="material-symbols-outlined !text-[18px] text-on-surface-variant">event</span> Google Calendar
          </button>
          <button type="button" onClick={() => { downloadICSFile(data); setOpen(false); }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-surface-container flex items-center gap-sm text-[14px] text-on-surface">
            <span className="material-symbols-outlined !text-[18px] text-on-surface-variant">download</span> Apple / Outlook (.ics)
          </button>
        </div>
      )}
    </div>
  );
}

/** Ticket picker: select a tier, then continue to checkout. Sticky on desktop. */
function TicketBox({ event, ended }: { event: EventRecord; ended: boolean }) {
  const navigate = useNavigate();
  const firstAvailable = event.ticketTiers.find((t) => !tierSoldOut(t));
  const [selected, setSelected] = useState(firstAvailable?.id);
  const allSoldOut = !firstAvailable;
  const tier = event.ticketTiers.find((t) => t.id === selected);

  return (
    <div id="tickets" className="bg-surface rounded-2xl border border-outline-variant shadow-lg overflow-hidden scroll-mt-24">
      <div className="px-lg pt-lg pb-md border-b border-outline-variant">
        <h2 className="text-[18px] font-bold text-on-surface">Tickets</h2>
        <p className="text-[14px] text-on-surface-variant">{ended ? 'Ticket sales have closed.' : allSoldOut ? 'All tickets are sold out.' : 'Select a ticket type to continue.'}</p>
      </div>

      <div className="p-md space-y-2" role="radiogroup" aria-label="Ticket types">
        {event.ticketTiers.map((t) => {
          const soldOut = tierSoldOut(t);
          const disabled = soldOut || ended;
          const active = selected === t.id && !disabled;
          const remaining = tierRemaining(t);
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => setSelected(t.id)}
              className={`w-full text-left rounded-xl border p-3.5 flex items-center gap-3 ${
                active ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-outline-variant hover:border-outline'
              } disabled:opacity-55 disabled:cursor-not-allowed disabled:hover:border-outline-variant`}
            >
              <span className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-primary' : 'border-outline'}`}>
                {active && <span className="w-2 h-2 rounded-full bg-primary" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-on-surface truncate">{t.name}</span>
                <span className="block text-[13px] text-on-surface-variant">
                  {(t.admitsCount || 1) > 1 ? `Admits ${t.admitsCount} · ` : ''}
                  {soldOut ? 'Sold out' : ended ? 'Sales ended' : remaining <= 20 ? `Only ${remaining} left` : `${remaining.toLocaleString()} available`}
                </span>
              </span>
              <span className="font-bold text-on-surface shrink-0">{tierPrice(t)}</span>
            </button>
          );
        })}
      </div>

      <div className="px-md pb-md">
        <button
          disabled={ended || allSoldOut || !tier}
          onClick={() => tier && navigate(`/checkout?event=${event.id}&tier=${tier.id}`)}
          className="btn-primary w-full !min-h-12 text-[16px]"
        >
          {ended ? 'Event has ended' : allSoldOut ? 'Sold out' : 'Get tickets'}
        </button>
        <p className="mt-3 text-[12px] text-on-surface-variant flex items-center justify-center gap-1.5">
          <span className="material-symbols-outlined !text-[15px]">lock</span>
          Secure checkout by Paystack · Card &amp; Mobile Money
        </p>
      </div>
    </div>
  );
}

function VotingCard({ event, compact = false }: { event: EventRecord; compact?: boolean }) {
  const closed = isVotingClosed(event);
  const nominees = event.votingCategories.reduce((n, c) => n + c.nominees.length, 0);
  return (
    <div className={`rounded-2xl border border-outline-variant bg-surface ${compact ? 'p-lg' : 'p-lg md:p-xl'}`}>
      <div className="flex items-center gap-2 mb-2">
        {closed ? (
          <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant">Voting closed</span>
        ) : (
          <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Voting open
          </span>
        )}
        {event.votePrice > 0 && <span className="text-[12px] text-on-surface-variant">GH₵ {event.votePrice} per vote</span>}
      </div>
      <h2 className="text-[18px] font-bold text-on-surface">Awards &amp; voting</h2>
      <p className="text-on-surface-variant text-[15px] mt-1">
        {event.votingCategories.length} {event.votingCategories.length === 1 ? 'category' : 'categories'} · {nominees} {nominees === 1 ? 'nominee' : 'nominees'}
        {closed ? ' · See the final results.' : ' · Vote online or by USSD.'}
      </p>
      <div className="flex flex-col sm:flex-row gap-sm mt-md">
        <Link to={`/event/${event.slug}/vote`} className="btn-primary">{closed ? 'View results' : 'Vote now'}</Link>
        {!closed && <Link to={`/event/${event.slug}/nominate`} className="btn-outline">Nominate someone</Link>}
      </div>
    </div>
  );
}

export default function PublicEventPage() {
  const { slug } = useParams();
  const { getEvent, eventsLoaded } = useEvents();
  const event = getEvent(slug || '');

  const { isLoaded } = useLoadScript({ googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '' });

  if (!event && !eventsLoaded) return <PageSkeleton />;

  if (!event) {
    return (
      <main className="pt-[140px] pb-xxl max-w-container-max mx-auto px-margin text-center min-h-[60vh]">
        <span className="w-14 h-14 rounded-full bg-surface-container inline-flex items-center justify-center mb-md">
          <span className="material-symbols-outlined text-on-surface-variant">event_busy</span>
        </span>
        <h1 className="text-[28px] font-bold text-on-surface mb-sm">Event not found</h1>
        <p className="text-on-surface-variant mb-lg">This event may have been removed or isn't published yet.</p>
        <Link to="/explore" className="btn-primary inline-flex">Browse events</Link>
      </main>
    );
  }

  const ended = isEventPast(event);
  const hasTickets = event.ticketTiers.length > 0;
  const hasVoting = event.votingEnabled && event.votingCategories.length > 0;
  const badge = dateBadge(event.date);
  const longDate = formatLongDate(event.date);
  const isOnline = event.locationType === 'online';
  const going = eventSold(event);
  const hasCoords = !!event.locationCoordinates && !isOnline;
  const mapsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${event.locationCoordinates!.lat},${event.locationCoordinates!.lng}`
    : event.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}` : null;

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try { await navigator.share({ title: event.title, url }); return; } catch { /* dismissed */ }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Event link copied');
    } catch {
      toast.error('Couldn\'t copy the link. Copy it from the address bar.');
    }
  };

  return (
    <main className="pt-[80px] pb-[96px] lg:pb-xxl">
      <div className="max-w-container-max mx-auto px-0 sm:px-margin">
        {/* Cover */}
        <div className="relative aspect-[16/9] sm:aspect-[21/9] max-h-[460px] w-full sm:rounded-3xl overflow-hidden bg-surface-container sm:mt-md">
          <EventCover event={event} className={ended ? 'grayscale-[40%]' : ''} />
          {ended && (
            <span className="absolute top-4 left-4 bg-on-surface/85 text-surface px-3 py-1 rounded-lg text-[13px] font-semibold">This event has ended</span>
          )}
        </div>
      </div>

      <div className="max-w-container-max mx-auto px-margin grid lg:grid-cols-[minmax(0,1fr)_380px] gap-xl lg:gap-xxl mt-lg lg:mt-xl">
        {/* Main column */}
        <div className="min-w-0">
          <div className="flex items-start gap-md">
            {badge && (
              <div className={`${eventTypeBlock(event.category)} hidden sm:flex w-16 shrink-0 flex-col items-center rounded-2xl py-2 leading-none text-center`}>
                <span className="font-display text-[26px] font-bold">{badge.day}</span>
                <span className="text-[11px] font-bold mt-1 tracking-wide">{badge.month}</span>
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary mb-1">
                <span className="material-symbols-outlined !text-[16px]">{eventTypeIcon(event.category)}</span>
                {event.category || 'Event'}
              </p>
              <h1 className="text-[24px] sm:text-[30px] leading-[1.12] font-bold tracking-[-0.03em] text-on-surface">{event.title}</h1>
              <p className="text-on-surface-variant mt-sm flex items-center gap-2 text-[15px]">
                <span className="w-7 h-7 rounded-full bg-primary/10 text-primary text-[13px] font-bold flex items-center justify-center">
                  {(event.organizerName || 'O').charAt(0).toUpperCase()}
                </span>
                Hosted by <span className="font-semibold text-on-surface">{event.organizerName || 'the organizer'}</span>
              </p>
            </div>
            <button onClick={share} className="btn-outline !min-h-10 !px-3 shrink-0" aria-label="Share event">
              <span className="material-symbols-outlined !text-[18px]">ios_share</span>
              <span className="hidden sm:inline">Share</span>
            </button>
          </div>

          {/* Key facts */}
          <div className="mt-xl grid sm:grid-cols-2 gap-lg">
            <Fact icon="calendar_month" title={longDate || 'Date to be announced'}>
              {event.time && <span>Starts at {event.time}</span>}
              {event.time && event.date && !ended && <span> · </span>}
              {event.date && !ended && <CalendarMenu event={event} />}
            </Fact>
            <Fact icon={isOnline ? 'videocam' : 'location_on'} title={isOnline ? 'Online event' : event.location || 'Venue to be announced'}>
              {isOnline ? 'The access link is emailed with your ticket.' : mapsUrl && (
                <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="text-primary font-semibold hover:underline">Get directions</a>
              )}
            </Fact>
            {hasTickets && (
              <Fact icon="confirmation_number" title={ended ? 'Sales ended' : priceLabel(event)}>
                {going > 0 ? `${going.toLocaleString()} ${going === 1 ? 'person' : 'people'} going` : 'Tickets on sale now'}
              </Fact>
            )}
          </div>

          {/* Ticket box inline on mobile/tablet */}
          {hasTickets && (
            <div className="lg:hidden mt-xl">
              <TicketBox event={event} ended={ended} />
            </div>
          )}

          {event.description && (
            <section className="mt-xxl">
              <h2 className="text-[20px] font-bold text-on-surface mb-sm">About this event</h2>
              <p className="text-on-surface-variant text-[16px] leading-[1.7] whitespace-pre-line">{event.description}</p>
            </section>
          )}

          {hasVoting && (
            <section className={`mt-xxl ${!hasTickets ? 'lg:hidden' : ''}`}>
              <VotingCard event={event} />
            </section>
          )}

          {event.speakers.length > 0 && (
            <section className="mt-xxl">
              <h2 className="text-[20px] font-bold text-on-surface mb-md">Speakers &amp; guests</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-md">
                {event.speakers.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 rounded-xl border border-outline-variant p-3">
                    <span className="w-12 h-12 rounded-full overflow-hidden bg-surface-container flex items-center justify-center shrink-0">
                      {s.imageUrl ? <img className="w-full h-full object-cover" src={s.imageUrl} alt={s.name || 'Speaker'} /> : <span className="material-symbols-outlined text-on-surface-variant">person</span>}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold text-on-surface truncate">{s.name}</span>
                      <span className="block text-[13px] text-on-surface-variant truncate">{s.title}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {event.agenda.length > 0 && (
            <section className="mt-xxl">
              <h2 className="text-[20px] font-bold text-on-surface mb-md">Schedule</h2>
              <ol className="relative border-l border-outline-variant ml-2 space-y-lg">
                {event.agenda.map((a) => (
                  <li key={a.id} className="pl-lg relative">
                    <span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full bg-primary ring-4 ring-surface" />
                    <p className="text-[13px] font-semibold text-primary">{a.start || 'TBA'}{a.end ? ` – ${a.end}` : ''}</p>
                    <p className="font-semibold text-on-surface">{a.title}</p>
                    {a.description && <p className="text-[15px] text-on-surface-variant mt-0.5">{a.description}</p>}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {!isOnline && (event.location || hasCoords) && (
            <section className="mt-xxl">
              <h2 className="text-[20px] font-bold text-on-surface mb-md">Location</h2>
              <div className="rounded-2xl border border-outline-variant overflow-hidden">
                {hasCoords && isLoaded && (
                  <div className="h-[260px]">
                    <GoogleMap
                      mapContainerStyle={{ width: '100%', height: '100%' }}
                      center={event.locationCoordinates!}
                      zoom={15}
                      options={{ disableDefaultUI: true, zoomControl: true }}
                    >
                      <Marker position={event.locationCoordinates!} />
                    </GoogleMap>
                  </div>
                )}
                <div className="p-md flex items-center justify-between gap-md">
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface truncate">{event.location || 'Venue'}</p>
                    <p className="text-[14px] text-on-surface-variant">In-person event</p>
                  </div>
                  {mapsUrl && (
                    <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn-outline !min-h-10 shrink-0">
                      <span className="material-symbols-outlined !text-[18px]">directions</span> Directions
                    </a>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Sidebar (desktop) */}
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-lg">
            {hasTickets && <TicketBox event={event} ended={ended} />}
            {hasVoting && !hasTickets && <VotingCard event={event} compact />}
          </div>
        </aside>
      </div>

      {/* Mobile buy bar */}
      {hasTickets && !ended && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur border-t border-outline-variant px-margin py-3 flex items-center gap-md">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-on-surface-variant">Tickets</p>
            <p className="font-bold text-on-surface truncate">{priceLabel(event)}</p>
          </div>
          <a href="#tickets" className="btn-primary !px-6">Get tickets</a>
        </div>
      )}
    </main>
  );
}
