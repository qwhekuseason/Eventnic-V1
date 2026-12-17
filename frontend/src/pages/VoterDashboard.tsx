import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { api, errorMessage } from '../lib/api';
import { money } from '../utils/eventFormat';

interface ApiTicketRow { code: string; tierName: string; checkedIn: boolean; event: { title: string; date?: string } }
interface ApiVoteRow { reference: string; eventSlug: string; eventTitle: string; categoryId: string; category: string; nomineeId: string; nominee: string; votes: number; total: number; paidAt: number }

export default function VoterDashboard() {
  const { user, refresh } = useAuth();
  const [tickets, setTickets] = useState<ApiTicketRow[] | null>(null);
  const [votes, setVotes] = useState<ApiVoteRow[] | null>(null);
  const [error, setError] = useState('');
  const [nominated, setNominated] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api<{ tickets: ApiTicketRow[] }>('/api/me/tickets'),
      api<{ votes: ApiVoteRow[] }>('/api/me/votes'),
    ]).then(([t, v]) => {
      if (!alive) return;
      setTickets(t.tickets);
      setVotes(v.votes);
    }).catch((err) => alive && setError(errorMessage(err, 'Your activity could not be loaded.')));
    // An organizer may have added this person as a nominee since they signed in.
    api<{ nominees: unknown[] }>('/api/me/nominees/claim', { method: 'POST' })
      .then(({ nominees }) => { if (alive && nominees.length) { setNominated(true); void refresh(); } })
      .catch(() => {});
    return () => { alive = false; };
  }, [refresh]);

  const loading = tickets === null && !error;

  return (
    <div className="pt-lg md:pt-xl pb-[80px] px-margin">
      <div className="max-w-container-max mx-auto">
        <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight mb-xs">Welcome back, {user?.name}</h1>
        <p className="text-on-surface-variant mb-xl">Your tickets and votes across Eventnic.</p>

        {nominated && (
          <div className="mb-xl rounded-2xl border border-primary/30 bg-primary/5 p-lg flex flex-col sm:flex-row sm:items-center gap-md">
            <span className="material-symbols-outlined text-primary">emoji_events</span>
            <p className="flex-1 text-on-surface">You've been nominated! Follow your votes and edit your campaign card on your nominee dashboard.</p>
            <Link to="/nominee" className="btn-primary shrink-0">Open dashboard</Link>
          </div>
        )}

        {error && <p className="mb-lg rounded-2xl border border-error/30 bg-error/5 p-lg text-on-surface">{error}</p>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-xl">
          <section className="bg-surface border border-outline-variant rounded-2xl p-lg">
            <div className="flex items-center justify-between mb-md">
              <h2 className="text-[18px] font-bold text-on-surface">My tickets</h2>
              <Link to="/my-tickets" className="text-[14px] font-semibold text-primary hover:underline">See all</Link>
            </div>
            {loading ? (
              <div className="space-y-sm" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-16 rounded-xl bg-surface-container animate-pulse" />)}</div>
            ) : !tickets?.length ? (
              <p className="text-on-surface-variant py-lg text-center">No tickets yet. <Link to="/explore" className="text-primary font-semibold hover:underline">Find an event</Link></p>
            ) : (
              <ul className="space-y-sm">
                {tickets.slice(0, 6).map((t) => (
                  <li key={t.code} className="rounded-xl border border-outline-variant p-md flex items-center justify-between gap-md">
                    <div className="min-w-0">
                      <p className="font-semibold text-on-surface truncate">{t.event.title}</p>
                      <p className="text-[13px] text-on-surface-variant">{t.tierName} · <span className="font-mono">{t.code}</span></p>
                    </div>
                    <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${t.checkedIn ? 'bg-surface-container text-on-surface-variant' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'}`}>
                      {t.checkedIn ? 'Used' : 'Valid'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-surface border border-outline-variant rounded-2xl p-lg">
            <h2 className="text-[18px] font-bold text-on-surface mb-md">My votes</h2>
            {loading ? (
              <div className="space-y-sm" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-16 rounded-xl bg-surface-container animate-pulse" />)}</div>
            ) : !votes?.length ? (
              <p className="text-on-surface-variant py-lg text-center">No votes yet. Votes you pay for while signed in show up here.</p>
            ) : (
              <ul className="space-y-sm">
                {votes.map((v) => (
                  <li key={v.reference}>
                    <Link to={`/event/${v.eventSlug}/vote/${v.categoryId}/${v.nomineeId}`} className="block rounded-xl border border-outline-variant p-md hover:border-outline">
                      <div className="flex justify-between gap-md">
                        <p className="font-semibold text-on-surface truncate">{v.nominee}</p>
                        <p className="text-on-surface tabular-nums shrink-0">{v.votes.toLocaleString()} {v.votes === 1 ? 'vote' : 'votes'}</p>
                      </div>
                      <p className="text-[13px] text-on-surface-variant truncate">
                        {v.category} · {v.eventTitle} · {money(v.total)} on {new Date(v.paidAt).toLocaleDateString()}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
