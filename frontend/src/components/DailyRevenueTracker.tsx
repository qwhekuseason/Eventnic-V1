import { useState, useMemo, useEffect } from 'react';
import type { EventRecord } from '../contexts/EventsContext';
import { payoutApi } from '../lib/platformApi';

interface DailyRevenueTrackerProps {
  events: EventRecord[];
  organizerEmail?: string;
}

interface DayStat {
  dateKey: string;
  displayDate: string;
  ticketRevenue: number;
  votingRevenue: number;
  totalRevenue: number;
  ticketCount: number;
  voteCount: number;
}

const money = (n: number) => 'GH₵ ' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function DailyRevenueTracker({ events }: DailyRevenueTrackerProps) {
  const [selectedEventId, setSelectedEventId] = useState<string>('all');
  const [rangeDays, setRangeDays] = useState<number>(7);
  const [loading, setLoading] = useState<boolean>(true);
  // Paid orders grouped by day on the server.
  const [apiDays, setApiDays] = useState<Awaited<ReturnType<typeof payoutApi.revenue>> | null>(null);

  useEffect(() => {
    let cancelled = false;
    payoutApi.revenue(rangeDays, selectedEventId === 'all' ? undefined : selectedEventId)
      .then((d) => { if (!cancelled) setApiDays(d); })
      .catch((err) => { console.error('Revenue could not be loaded', err); if (!cancelled) setApiDays([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [rangeDays, selectedEventId]);

  // Aggregate by day
  const dailyStats = useMemo<DayStat[]>(() => {
    return (apiDays ?? []).map((d) => ({
      dateKey: d.date,
      displayDate: new Date(`${d.date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
      ticketRevenue: d.ticketRevenue,
      votingRevenue: d.votingRevenue,
      totalRevenue: d.ticketRevenue + d.votingRevenue,
      ticketCount: d.ticketCount,
      voteCount: d.voteCount,
    }));
  }, [apiDays]);

  const maxDailyRevenue = useMemo(() => {
    const max = Math.max(1, ...dailyStats.map(s => s.totalRevenue));
    return max;
  }, [dailyStats]);

  const totalPeriodRevenue = useMemo(() => {
    return dailyStats.reduce((acc, s) => acc + s.totalRevenue, 0);
  }, [dailyStats]);

  const totalPeriodTickets = useMemo(() => {
    return dailyStats.reduce((acc, s) => acc + s.ticketRevenue, 0);
  }, [dailyStats]);

  const totalPeriodVotes = useMemo(() => {
    return dailyStats.reduce((acc, s) => acc + s.votingRevenue, 0);
  }, [dailyStats]);

  return (
    <div className="bg-surface rounded-2xl border border-outline-variant shadow-sm overflow-hidden p-xl">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-md mb-xl pb-lg border-b border-outline-variant">
        <div>
          <div className="flex items-center gap-xs">
            <span className="material-symbols-outlined text-primary text-[24px]">trending_up</span>
            <h2 className="text-[18px] font-bold text-on-surface">Daily Revenue Tracker</h2>
            {loading && <span className="inline-block w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin ml-1.5" title="Syncing transactions..."></span>}
          </div>
          <p className="text-secondary font-body-sm mt-0.5">
            Monitor revenue generated on each calendar day with tickets &amp; votes breakdown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          {/* Event Filter */}
          <select
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="bg-surface border border-outline-variant rounded-xl px-md py-sm text-sm font-medium text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="all">All Events ({events.length})</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>{e.title}</option>
            ))}
          </select>

          {/* Range Selector */}
          <div className="flex rounded-xl bg-surface border border-outline-variant p-1">
            {[7, 14, 30].map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`px-md py-xs rounded-lg text-xs font-bold transition-all ${
                  rangeDays === days ? 'bg-primary text-white shadow-sm' : 'text-secondary hover:text-on-surface'
                }`}
              >
                {days}D
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Highlights for this selected period */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-md mb-xl">
        <div className="bg-surface border border-outline-variant rounded-2xl p-md">
          <span className="text-secondary text-xs uppercase tracking-wider font-label-sm block mb-1">Period Total</span>
          <div className="text-[26px] font-bold tabular-nums text-on-surface">{money(totalPeriodRevenue)}</div>
          <div className="text-xs text-secondary mt-1">Total across past {rangeDays} days</div>
        </div>
        <div className="bg-surface border border-outline-variant rounded-2xl p-md">
          <span className="text-secondary text-xs uppercase tracking-wider font-label-sm block mb-1">Ticket Revenue</span>
          <div className="text-[26px] font-bold tabular-nums text-primary">{money(totalPeriodTickets)}</div>
          <div className="text-xs text-secondary mt-1">From ticket sales</div>
        </div>
        <div className="bg-surface border border-outline-variant rounded-2xl p-md">
          <span className="text-secondary text-xs uppercase tracking-wider font-label-sm block mb-1">Voting Revenue</span>
          <div className="text-[26px] font-bold tabular-nums text-emerald-600">{money(totalPeriodVotes)}</div>
          <div className="text-xs text-secondary mt-1">From live voting &amp; awards</div>
        </div>
      </div>

      {/* Interactive Bar Chart Visualization */}
      <div className="bg-surface border border-outline-variant rounded-2xl p-lg mb-xl">
        <div className="flex justify-between items-center mb-md text-xs text-secondary">
          <span>Daily Revenue Trend (Tickets vs Votes)</span>
          <div className="flex items-center gap-md">
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-primary inline-block"></span> Tickets</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span> Votes</span>
          </div>
        </div>

        <div className="h-48 flex items-end gap-2 pt-6 pb-2 border-b border-outline-variant overflow-x-auto">
          {dailyStats.map((stat) => {
            const ticketHeight = Math.round((stat.ticketRevenue / maxDailyRevenue) * 100);
            const voteHeight = Math.round((stat.votingRevenue / maxDailyRevenue) * 100);
            const totalHeight = Math.max(8, Math.min(100, ticketHeight + voteHeight));

            return (
              <div key={stat.dateKey} className="flex-1 min-w-[32px] flex flex-col items-center h-full justify-end group relative">
                {/* Tooltip on hover */}
                <div className="absolute -top-12 opacity-0 group-hover:opacity-100 transition-opacity bg-neutral-900 text-white text-[11px] py-1 px-2 rounded-lg pointer-events-none whitespace-nowrap shadow-xl z-20">
                  <div className="font-bold">{stat.displayDate}</div>
                  <div>Total: {money(stat.totalRevenue)}</div>
                  <div className="text-emerald-400">Votes: {money(stat.votingRevenue)}</div>
                </div>

                <div className="w-full max-w-[28px] flex flex-col justify-end rounded-t-lg overflow-hidden bg-surface-container-highest transition-all group-hover:scale-105" style={{ height: `${totalHeight}%` }}>
                  <div className="w-full bg-emerald-500 transition-all" style={{ height: `${voteHeight}%` }}></div>
                  <div className="w-full bg-primary transition-all" style={{ height: `${ticketHeight}%` }}></div>
                </div>

                <span className="text-[10px] text-secondary mt-2 truncate w-full text-center group-hover:text-primary">
                  {stat.dateKey.split('-').slice(1).join('/')}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Day-by-Day Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-outline-variant bg-surface-container-lowest text-secondary text-xs uppercase tracking-wider font-label-sm">
              <th className="py-md px-lg">Day</th>
              <th className="py-md px-lg">Ticket Revenue</th>
              <th className="py-md px-lg">Voting Revenue</th>
              <th className="py-md px-lg">Total Daily Revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant text-sm">
            {dailyStats.slice().reverse().map((stat) => (
              <tr key={stat.dateKey} className="hover:bg-surface-container-lowest transition-colors">
                <td className="py-md px-lg font-bold text-on-surface">
                  {stat.displayDate}
                </td>
                <td className="py-md px-lg text-primary font-medium">
                  {money(stat.ticketRevenue)}
                </td>
                <td className="py-md px-lg text-emerald-600 font-medium">
                  {money(stat.votingRevenue)}
                </td>
                <td className="py-md px-lg font-bold text-on-surface">
                  {money(stat.totalRevenue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
