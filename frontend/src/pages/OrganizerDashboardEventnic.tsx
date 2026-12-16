import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useEvents, eventSold, eventCapacity, eventSoldPct, type EventRecord } from '../contexts/EventsContext';
import { useNominations } from '../contexts/NominationsContext';
import EventDetailsModal from '../components/EventDetailsModal';
import DailyRevenueTracker from '../components/DailyRevenueTracker';
import OrganizerTeamManager from '../components/OrganizerTeamManager';
import { PageHeader, StatCard } from '../components/DashboardShell';
import { EventCover } from '../components/EventCard';
import { isEventPast } from '../utils/eventDates';
import { formatEventDate, money } from '../utils/eventFormat';

function StatusBadge({ event }: { event: EventRecord }) {
  const base = 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[12px] font-semibold whitespace-nowrap';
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
  const { nominations } = useNominations();

  const email = user?.email || '';
  const events = getEventsByOrganizer(email);
  const totals = organizerTotals(email);
  const isPending = user?.verificationStatus === 'PENDING';
  const isSuspended = user?.status === 'suspended';
  const pendingFor = (id: string) => nominations.filter((n) => n.eventId === id && n.status === 'pending').length;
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

      <PageHeader
        title={`Welcome back, ${firstName}`}
        description="Here's how your events are doing."
        actions={
          <>
            <Link to="/organizer/scanner" className="btn-outline">
              <span className="material-symbols-outlined !text-[18px]">qr_code_scanner</span> Check-in
            </Link>
            <button onClick={() => navigate('/create-event/basic-info')} disabled={isPending || isSuspended} className="btn-primary">
              <span className="material-symbols-outlined !text-[18px]">add</span> Create event
            </button>
          </>
        }
      />

      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-md mb-xl">
        <StatCard
          label="Total revenue"
          icon="payments"
          value={money(totals.revenue)}
          hint={<span>Tickets {money(totals.ticketRevenue)} · Votes {money(totals.votingRevenue)}</span>}
        />
        <StatCard label="Tickets sold" icon="confirmation_number" tone="sky" value={(totals.ticketsSold || 0).toLocaleString()} hint="Across all ticket types" />
        <StatCard label="Votes cast" icon="how_to_vote" tone="amber" value={(totals.totalVotes || 0).toLocaleString()} hint={totals.votingRevenue > 0 ? `${money(totals.votingRevenue)} earned` : 'Paid and free votes'} />
        <StatCard label="Live events" icon="event_available" tone="emerald" value={totals.activeEvents} hint={`${totals.totalEvents} events in total`} />
      </section>

      <section className="bg-surface rounded-2xl border border-outline-variant overflow-hidden">
        <div className="px-lg py-md border-b border-outline-variant flex items-center justify-between gap-md">
          <h2 className="text-[17px] font-bold text-on-surface">Your events</h2>
          <span className="text-[13px] text-on-surface-variant">{events.length} total</span>
        </div>

        {events.length === 0 ? (
          <div className="px-lg py-xxl text-center">
            <span className="w-12 h-12 rounded-full bg-primary/10 text-primary inline-flex items-center justify-center mb-md">
              <span className="material-symbols-outlined">event</span>
            </span>
            <h3 className="text-[18px] font-bold text-on-surface">Create your first event</h3>
            <p className="text-on-surface-variant mt-1 mb-lg max-w-[28rem] mx-auto">Sell tickets, collect nominations and run voting — your event page is ready in minutes.</p>
            <button onClick={() => navigate('/create-event/basic-info')} disabled={isPending || isSuspended} className="btn-primary inline-flex">Create event</button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-[12px] font-semibold uppercase tracking-wide text-on-surface-variant border-b border-outline-variant">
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
                  const pending = pendingFor(e.id);
                  return (
                    <tr key={e.id} onClick={() => setSelectedEvent(e)} className="hover:bg-surface-container-low cursor-pointer">
                      <td className="px-lg py-3">
                        <div className="flex items-center gap-3 min-w-[240px]">
                          <div className="w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-surface-container">
                            <EventCover event={e} />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-on-surface truncate">{e.title}</p>
                            <p className="text-[13px] text-on-surface-variant truncate">
                              {e.location || 'Venue TBA'}
                              {pending > 0 && <span className="ml-2 text-error font-semibold">· {pending} nomination{pending === 1 ? '' : 's'} to review</span>}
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
                          <Link to={`/event-analytics?event=${e.id}`} className="h-8 px-3 rounded-lg text-[13px] font-semibold text-primary hover:bg-primary/8 inline-flex items-center">Analytics</Link>
                          <Link to={`/event/${e.slug}/edit`} className="h-8 w-8 rounded-lg text-on-surface-variant hover:bg-surface-container inline-flex items-center justify-center" aria-label="Edit event" title="Edit">
                            <span className="material-symbols-outlined !text-[18px]">edit</span>
                          </Link>
                          <Link to={`/event/${e.slug}`} className="h-8 w-8 rounded-lg text-on-surface-variant hover:bg-surface-container inline-flex items-center justify-center" aria-label="View public page" title="View public page">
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
