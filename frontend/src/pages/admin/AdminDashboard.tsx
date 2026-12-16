import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFirestore, collection, query, where, getCountFromServer } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useEvents, eventRevenue, type EventRecord } from '../../contexts/EventsContext';
import EventDetailsModal from '../../components/EventDetailsModal';
import { PageHeader, StatCard } from '../../components/DashboardShell';
import { EventCover } from '../../components/EventCard';
import { app } from '../../config/firebase';
import { formatEventDate, money } from '../../utils/eventFormat';

/** Live counts for the "Needs attention" panel; null while loading or if the query isn't allowed. */
function useAttentionCounts() {
  const [counts, setCounts] = useState<{ unverified: number | null; messages: number | null; withdrawals: number | null; listings: number | null }>({ unverified: null, messages: null, withdrawals: null, listings: null });
  useEffect(() => {
    const db = getFirestore(app);
    const count = (q: ReturnType<typeof query>) => getCountFromServer(q).then((r) => r.data().count).catch(() => null);
    Promise.all([
      count(query(collection(db, 'users'), where('verificationStatus', '==', 'PENDING'))),
      count(query(collection(db, 'contactMessages'), where('status', '==', 'new'))),
      count(query(collection(db, 'withdrawalRequests'), where('status', '==', 'PENDING'))),
      count(query(collection(db, 'marketplace'), where('status', '==', 'pending_review'))),
    ]).then(([unverified, messages, withdrawals, listings]) => setCounts({ unverified, messages, withdrawals, listings }));
  }, []);
  return counts;
}

export default function AdminDashboard() {
  const { user } = useAuth();
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null);
  const { events, platformTotals, getPendingEvents, approveEvent, rejectEvent } = useEvents();
  const attention = useAttentionCounts();

  const totals = platformTotals();
  const pending = getPendingEvents();
  const published = events.filter((e) => e.status === 'published');
  const byRevenue = [...published].sort((a, b) => eventRevenue(b) - eventRevenue(a)).slice(0, 6);
  const maxRev = Math.max(1, ...byRevenue.map((e) => eventRevenue(e)));

  const attentionItems = [
    { label: 'Events awaiting approval', count: pending.length, to: '/admin/moderation', icon: 'gavel' },
    { label: 'Organizers awaiting verification', count: attention.unverified, to: '/admin/users', icon: 'verified_user' },
    { label: 'Vendor listings to review', count: attention.listings, to: '/admin/marketplace', icon: 'storefront' },
    { label: 'Payout requests', count: attention.withdrawals, to: '/settings/payout', icon: 'account_balance_wallet' },
    { label: 'Unread messages', count: attention.messages, to: '/admin/messages', icon: 'mail' },
  ];

  return (
    <main className="max-w-[1200px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader
        title="Platform overview"
        description={`Signed in as ${user?.name || 'admin'}.`}
        actions={
          <Link to="/explore" className="btn-outline">
            <span className="material-symbols-outlined !text-[18px]">open_in_new</span> View live site
          </Link>
        }
      />

      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-md mb-xl">
        <StatCard label="Gross sales" icon="payments" value={money(totals.revenue)} hint="Tickets and votes, all events" />
        <StatCard label="Tickets sold" icon="confirmation_number" tone="sky" value={totals.ticketsSold.toLocaleString()} />
        <StatCard label="Events" icon="event" tone="emerald" value={totals.totalEvents} hint={`${totals.activeEvents} live now`} />
        <StatCard label="Awaiting approval" icon="pending_actions" tone="amber" value={totals.pending} hint={totals.pending ? 'Review in moderation' : 'All caught up'} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-lg">
        <div className="lg:col-span-2 space-y-lg">
          <section className="bg-surface rounded-2xl border border-outline-variant overflow-hidden">
            <div className="px-lg py-md border-b border-outline-variant flex items-center justify-between">
              <h2 className="text-[17px] font-bold text-on-surface">Approval queue</h2>
              {pending.length > 0 && <Link to="/admin/moderation" className="text-[14px] font-semibold text-primary hover:underline">Open moderation</Link>}
            </div>
            {pending.length === 0 ? (
              <div className="px-lg py-xl text-center text-on-surface-variant">
                <span className="material-symbols-outlined text-emerald-600">task_alt</span>
                <p className="mt-1">No events waiting for review.</p>
              </div>
            ) : (
              <ul className="divide-y divide-outline-variant">
                {pending.map((e) => (
                  <li key={e.id} onClick={() => setSelectedEvent(e)} className="px-lg py-3 flex flex-col sm:flex-row sm:items-center gap-md hover:bg-surface-container-low cursor-pointer">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-surface-container shrink-0"><EventCover event={e} /></div>
                      <div className="min-w-0">
                        <p className="font-semibold text-on-surface truncate">{e.title}</p>
                        <p className="text-[13px] text-on-surface-variant truncate">{e.organizerName} · {e.category || 'Event'} · {formatEventDate(e.date, e.time)}</p>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0" onClick={(ev) => ev.stopPropagation()}>
                      <button onClick={() => rejectEvent(e.id)} className="h-9 px-3 rounded-lg text-[14px] font-semibold text-error hover:bg-error-container">Reject</button>
                      <button onClick={() => approveEvent(e.id)} className="btn-primary !min-h-9 !px-4">Approve</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-surface rounded-2xl border border-outline-variant p-lg">
            <h2 className="text-[17px] font-bold text-on-surface mb-md">Top events by revenue</h2>
            {byRevenue.length === 0 ? (
              <p className="text-on-surface-variant py-md">No published events yet.</p>
            ) : (
              <ol className="space-y-md">
                {byRevenue.map((e, i) => {
                  const rev = eventRevenue(e);
                  return (
                    <li key={e.id}>
                      <div className="flex justify-between gap-md text-[14px] mb-1">
                        <span className="text-on-surface truncate"><span className="text-on-surface-variant mr-2 tabular-nums">{i + 1}</span>{e.title}</span>
                        <span className="font-semibold text-on-surface tabular-nums shrink-0">{money(rev)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-surface-container overflow-hidden">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((rev / maxRev) * 100)}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>

        <aside className="bg-surface rounded-2xl border border-outline-variant p-lg h-fit">
          <h2 className="text-[17px] font-bold text-on-surface mb-md">Needs attention</h2>
          <ul className="space-y-1">
            {attentionItems.map((item) => (
              <li key={item.label}>
                <Link to={item.to} className="flex items-center gap-3 px-2 py-2.5 rounded-lg hover:bg-surface-container-low">
                  <span className="material-symbols-outlined !text-[20px] text-on-surface-variant">{item.icon}</span>
                  <span className="flex-1 text-[14px] text-on-surface">{item.label}</span>
                  {item.count === null ? (
                    <span className="skeleton w-6 h-5" />
                  ) : (
                    <span className={`min-w-6 h-6 px-1.5 rounded-full text-[12px] font-bold flex items-center justify-center ${item.count > 0 ? 'bg-error text-white' : 'bg-surface-container text-on-surface-variant'}`}>{item.count}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      <EventDetailsModal event={selectedEvent} isOpen={!!selectedEvent} onClose={() => setSelectedEvent(null)} onApprove={approveEvent} onReject={rejectEvent} />
    </main>
  );
}
