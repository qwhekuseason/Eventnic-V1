import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useEvents, eventSold, eventCapacity, eventSoldPct, type EventRecord } from '../contexts/EventsContext';
import EventDetailsModal from '../components/EventDetailsModal';
import DailyRevenueTracker from '../components/DailyRevenueTracker';
import OrganizerTeamManager from '../components/OrganizerTeamManager';
import { EventCover } from '../components/EventCard';
import { isEventPast } from '../utils/eventDates';
import { formatEventDate, money } from '../utils/eventFormat';

function StatusBadge({ event }: { event: EventRecord }) {
  const base = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap';
  if (event.status === 'pending') return <span className={`${base} bg-amber-500/12 text-amber-700 dark:text-amber-400`}>In review</span>;
  if (event.status === 'draft') return <span className={`${base} bg-surface-container text-on-surface-variant`}>Draft</span>;
  if (event.status === 'rejected') return <span className={`${base} bg-error-container text-on-error-container`}>Rejected</span>;
  if (isEventPast(event)) return <span className={`${base} bg-surface-container text-on-surface-variant`}>Ended</span>;
  if (eventSoldPct(event) >= 90) return <span className={`${base} bg-error-container text-on-error-container`}>Almost sold out</span>;
  return <span className={`${base} bg-emerald-500/12 text-emerald-700 dark:text-emerald-400`}><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Live</span>;
}

export default function OrganizerDashboardEventnic() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null);
  const { getEventsByOrganizer, organizerTotals } = useEvents();

  const email = user?.email || '';
  const events = getEventsByOrganizer(email);
  const totals = organizerTotals(email);
  const isPending = user?.verificationStatus === 'PENDING';
  const isSuspended = user?.status === 'suspended';
  const firstName = (user?.name || 'there').split(' ')[0];

  return (
    <main className="max-w-[1200px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      {isSuspended && (
        <div className="mb-lg p-md rounded-xl border border-error/30 bg-error-container flex gap-md">
          <span className="material-symbols-outlined text-error">block</span>
          <div>
            <p className="font-semibold text-on-error-container">Your account is suspended</p>
            <p className="text-[14px] text-on-error-container/90">Contact support to restore access.</p>
          </div>
        </div>
      )}
      {isPending && !isSuspended && (
        <div className="mb-lg p-md rounded-xl border border-amber-500/30 bg-amber-500/10 flex gap-md">
          <span className="material-symbols-outlined text-amber-600">pending_actions</span>
          <div>
            <p className="font-semibold text-on-surface">Your account is being verified</p>
            <p className="text-[14px] text-on-surface-variant">You can create events once an admin has approved your details. This usually takes under 24 hours.</p>
          </div>
        </div>
      )}

      {/* Scoreboard: revenue is the number organizers look for first */}
      <section className="band-night rounded-3xl p-lg sm:p-xl mb-xl text-white">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-md">
          <div>
            <h1 className="text-[20px] sm:text-[24px] font-bold tracking-[-0.025em]">Welcome back, {firstName}</h1>
            <p className="text-white/70 mt-1">Here's how your events are doing.</p>
          </div>
          <div className="flex flex-wrap gap-sm">
            <Link to="/organizer/scanner" className="inline-flex items-center gap-1.5 h-11 px-4 rounded-full border border-white/25 text-white font-semibold text-[15px] hover:bg-white/10">
              <span className="material-symbols-outlined !text-[18px]">qr_code_scanner</span> Check-in
            </Link>
            <button onClick={() => navigate('/create-event/basic-info')} disabled={isPending || isSuspended} className="btn-sun disabled:opacity-50 disabled:cursor-not-allowed">
              <span className="material-symbols-outlined !text-[18px]">add</span> Create event
            </button>
          </div>
        </div>

        <div className="mt-xl grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-lg items-end">
          <div>
            <p className="text-[14px] text-white/70">Total revenue</p>
            <p className="font-numeric text-[36px] sm:text-[46px] font-bold leading-[1.05] mt-1">{money(totals.revenue)}</p>
            <p className="text-[13px] text-white/65 mt-2">Tickets {money(totals.ticketRevenue)}, votes {money(totals.votingRevenue)}</p>
          </div>
          <dl className="grid grid-cols-3 gap-2 sm:gap-sm">
            {([
              ['Tickets sold', (totals.ticketsSold || 0).toLocaleString(), 'bg-coral'],
              ['Votes cast', (totals.totalVotes || 0).toLocaleString(), 'bg-sun'],
              ['Live events', `${totals.activeEvents}`, 'bg-teal'],
            ] as const).map(([label, value, dot]) => (
              <div key={label} className="rounded-2xl bg-white/8 border border-white/12 backdrop-blur px-3 py-3 sm:px-md">
                <dt className="flex items-center gap-1.5 text-[12px] sm:text-[13px] text-white/70"><span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden />{label}</dt>
                <dd className="font-numeric text-[20px] sm:text-[26px] font-bold mt-1">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-[12px] text-white/50 mt-md">{totals.totalEvents} event{totals.totalEvents === 1 ? '' : 's'} in total</p>
      </section>

      <section className="bg-surface rounded-3xl border border-outline-variant overflow-hidden">
        <div className="px-lg py-md border-b border-outline-variant flex items-center justify-between gap-md">
          <h2 className="text-[17px] font-bold tracking-[-0.02em] text-on-surface">Your events</h2>
          <span className="text-[13px] text-on-surface-variant">{events.length} total</span>
        </div>

        {events.length === 0 ? (
          <div className="px-lg py-xxl text-center">
            <span className="w-12 h-12 rounded-full bg-primary/10 text-primary inline-flex items-center justify-center mb-md">
              <span className="material-symbols-outlined">event</span>
            </span>
            <h3 className="text-[18px] font-bold text-on-surface">Create your first event</h3>
            <p className="text-on-surface-variant mt-1 mb-lg max-w-[28rem] mx-auto">Sell tickets, collect nominations and run paid voting. Your event page is ready in minutes.</p>
            <button onClick={() => navigate('/create-event/basic-info')} disabled={isPending || isSuspended} className="btn-sun !inline-flex disabled:opacity-50">Create event</button>
          </div>
        ) : (
          <>
          {/* Phones: one row per event, tap to open */}
          <ul className="md:hidden divide-y divide-outline-variant">
            {events.map((e) => {
              const pct = eventSoldPct(e);
              const cap = eventCapacity(e);
              return (
                <li key={e.id}>
                  <button onClick={() => setSelectedEvent(e)} className="w-full text-left px-md py-3 flex items-center gap-3 hover:bg-surface-container-low">
                    <span className="w-14 h-14 rounded-2xl overflow-hidden shrink-0 bg-surface-container"><EventCover event={e} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-on-surface truncate">{e.title}</span>
                      <span className="block text-[13px] text-on-surface-variant truncate">{formatEventDate(e.date, e.time)}</span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <StatusBadge event={e} />
                        {cap > 0 && <span className="text-[12px] text-on-surface-variant tabular-nums">{eventSold(e).toLocaleString()} of {cap.toLocaleString()} sold ({pct}%)</span>}
                      </span>
                    </span>
                    <span className="material-symbols-outlined text-outline">chevron_right</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-[13px] font-semibold text-on-surface-variant border-b border-outline-variant">
                  <th className="px-lg py-3 font-semibold">Event</th>
                  <th className="px-lg py-3 font-semibold">Date</th>
                  <th className="px-lg py-3 font-semibold">Sales</th>
                  <th className="px-lg py-3 font-semibold">Status</th>
                  <th className="px-lg py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {events.map((e) => {
                  const sold = eventSold(e);
                  const cap = eventCapacity(e);
                  const pct = eventSoldPct(e);
                  return (
                    <tr key={e.id} onClick={() => setSelectedEvent(e)} className="hover:bg-surface-container-low cursor-pointer">
                      <td className="px-lg py-3">
                        <div className="flex items-center gap-3 min-w-[240px]">
                          <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-surface-container">
                            <EventCover event={e} />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-on-surface truncate">{e.title}</p>
                            <p className="text-[13px] text-on-surface-variant truncate">
                              {e.location || 'Venue to be announced'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-lg py-3 text-[14px] text-on-surface whitespace-nowrap">{formatEventDate(e.date, e.time)}</td>
                      <td className="px-lg py-3">
                        {cap > 0 ? (
                          <div className="w-40">
                            <div className="flex justify-between text-[12px] mb-1">
                              <span className="text-on-surface-variant tabular-nums">{sold.toLocaleString()} / {cap.toLocaleString()}</span>
                              <span className="font-semibold text-on-surface tabular-nums">{pct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-surface-container overflow-hidden">
                              <div className={`h-full rounded-full ${pct >= 90 ? 'bg-error' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        ) : (
                          <span className="text-[13px] text-on-surface-variant">No tickets</span>
                        )}
                      </td>
                      <td className="px-lg py-3"><StatusBadge event={e} /></td>
                      <td className="px-lg py-3 text-right" onClick={(ev) => ev.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Link to={`/event-analytics?event=${e.id}`} className="h-9 px-3 rounded-full text-[13px] font-semibold text-primary hover:bg-primary/8 inline-flex items-center">Analytics</Link>
                          <Link to={`/event/${e.slug}/edit`} className="h-9 w-9 rounded-full text-on-surface-variant hover:bg-surface-container inline-flex items-center justify-center" aria-label="Edit event" title="Edit">
                            <span className="material-symbols-outlined !text-[18px]">edit</span>
                          </Link>
                          <Link to={`/event/${e.slug}`} className="h-9 w-9 rounded-full text-on-surface-variant hover:bg-surface-container inline-flex items-center justify-center" aria-label="View public page" title="View public page">
                            <span className="material-symbols-outlined !text-[18px]">open_in_new</span>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <section id="revenue-tracker" className="mt-xl scroll-mt-28">
        <DailyRevenueTracker events={events} organizerEmail={email} />
      </section>

      <section id="sub-admins" className="mt-xl scroll-mt-28">
        <OrganizerTeamManager />
      </section>

      <EventDetailsModal event={selectedEvent} isOpen={!!selectedEvent} onClose={() => setSelectedEvent(null)} />
    </main>
  );
}
