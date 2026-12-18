import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useEvents, type Nominee } from '../contexts/EventsContext';
import PageSkeleton from '../components/PageSkeleton';
import { isVotingClosed } from '../utils/eventDates';
import { money, nomineeCode } from '../utils/eventFormat';
import { useLiveVotes } from '../lib/liveResults';

/** Base USSD string from config, e.g. "*347*88". Hidden entirely when not configured. */
const USSD_BASE = (import.meta.env.VITE_USSD_CODE as string | undefined)?.replace(/#$/, '');

/** "7" finds nominee "07", like the USSD menu. */
const sameCode = (code: string, typed: string) => code.toLowerCase().replace(/^0+(?=.)/, '') === typed.replace(/^0+(?=.)/, '');

function NomineeCard({ nominee, rank, share, closed, onVote }: { nominee: Nominee; rank: number; share: number; closed: boolean; onVote: () => void }) {
  const leader = rank === 1 && (nominee.votes || 0) > 0;
  return (
    <article
      onClick={onVote}
      className={`group bg-surface rounded-3xl border p-md flex gap-md items-center cursor-pointer card-hover ${leader ? 'border-sun ring-2 ring-sun/40' : 'border-outline-variant'}`}
    >
      <div className="relative shrink-0">
        <div className="w-16 h-16 rounded-2xl overflow-hidden bg-primary/10 text-primary flex items-center justify-center text-[22px] font-bold">
          {nominee.imageUrl ? <img src={nominee.imageUrl} alt={nominee.name} className="w-full h-full object-cover" loading="lazy" /> : nominee.name.charAt(0)}
        </div>
        <span className={`absolute -top-1.5 -left-1.5 min-w-6 h-6 px-1 rounded-full text-[12px] font-bold flex items-center justify-center ring-2 ring-surface font-display ${leader ? 'block-sun' : 'bg-surface-container-high text-on-surface'}`}>
          {rank}
        </span>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-on-surface truncate group-hover:text-primary">{nominee.name}</h3>
          {leader && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full block-sun shrink-0">Leading</span>}
        </div>
        <p className="text-[12px] text-on-surface-variant">Code <span className="font-mono font-semibold text-on-surface">{nomineeCode(nominee)}</span></p>
        <div className="mt-2 flex items-center gap-2">
          <div className="flex-1 h-1.5 rounded-full bg-surface-container overflow-hidden">
            <div className={`h-full rounded-full transition-[width] duration-500 ${leader ? 'bg-sun' : 'bg-primary'}`} style={{ width: `${Math.max(share, (nominee.votes || 0) > 0 ? 3 : 0)}%` }} />
          </div>
          <span className="text-[12px] text-on-surface-variant tabular-nums w-[96px] text-right"><span className="font-numeric font-bold text-[14px] text-on-surface">{(nominee.votes || 0).toLocaleString()}</span> {share}%</span>
        </div>
      </div>

      <button
        onClick={(e) => { e.stopPropagation(); onVote(); }}
        className={`shrink-0 h-10 px-4 rounded-full text-[14px] font-semibold ${closed ? 'border border-outline-variant text-on-surface hover:bg-surface-container-low' : 'bg-primary text-on-primary hover:bg-primary-container'}`}
      >
        {closed ? 'View' : 'Vote'}
      </button>
    </article>
  );
}

export default function PublicVotingPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { getEvent, eventsLoaded } = useEvents();
  const [tab, setTab] = useState<string>('all');
  const [search, setSearch] = useState('');

  const event = getEvent(slug || '');
  const live = useLiveVotes(event?.slug);
  // Live counts (API mode) replace the counts loaded with the event.
  const categories = useMemo(
    () => (event?.votingCategories || []).map((c) => (live
      ? { ...c, nominees: c.nominees.map((n) => ({ ...n, votes: live.get(n.id) ?? n.votes })) }
      : c)),
    [event, live],
  );

  if (!event && !eventsLoaded) return <PageSkeleton />;

  if (!event || !event.votingEnabled || categories.length === 0) {
    return (
      <main className="pt-[140px] pb-xxl max-w-container-max mx-auto px-margin text-center min-h-[60vh]">
        <span className="w-14 h-14 rounded-full bg-surface-container inline-flex items-center justify-center mb-md">
          <span className="material-symbols-outlined text-on-surface-variant">how_to_vote</span>
        </span>
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Voting isn't available</h1>
        <p className="text-on-surface-variant mb-lg">This event doesn't have public voting.</p>
        <Link to={event ? `/event/${event.slug}` : '/explore'} className="btn-primary inline-flex">{event ? 'Back to event' : 'Browse events'}</Link>
      </main>
    );
  }

  const closed = isVotingClosed(event);
  const votePrice = Number(event.votePrice) || 0;
  const q = search.trim().toLowerCase();
  const visible = (tab === 'all' ? categories : categories.filter((c) => c.id === tab))
    .map((c) => ({ ...c, nominees: q ? c.nominees.filter((n) => n.name.toLowerCase().includes(q) || sameCode(nomineeCode(n), q)) : c.nominees }))
    .filter((c) => c.nominees.length > 0 || !q);
  const totalVotes = categories.reduce((n, c) => n + c.nominees.reduce((m, x) => m + (x.votes || 0), 0), 0);
  // Dial the platform code, then enter the organizer's event code.
  const ussd = USSD_BASE && event.ussdCode ? `${USSD_BASE}#` : null;

  return (
    <main className="pt-[64px] pb-xxl">
      {/* Header */}
      <section className="hero-section">
        <div className="max-w-container-max mx-auto px-margin pt-xl pb-xl">
          <Link to={`/event/${event.slug}`} className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mb-md">
            <span className="material-symbols-outlined !text-[18px]">arrow_back</span> Event details
          </Link>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-lg">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                {closed ? (
                  <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-white/10 text-white/80">Voting closed, final results</span>
                ) : (
                  <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-teal/20 text-[#8af3dc] inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal animate-pulse" /> Voting open
                  </span>
                )}
                {live && !closed && (
                  <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-pink/20 text-[#ffb8d9]" title="Counts update by themselves">Live</span>
                )}
                <span className="text-[12px] font-bold px-2.5 py-1 rounded-full block-sun">
                  {votePrice > 0 ? `${money(votePrice)} per vote` : 'Voting opens soon'}
                </span>
              </div>
              <h1 className="text-[24px] sm:text-[32px] font-extrabold tracking-[-0.03em] text-on-surface leading-tight">{event.title}</h1>
              <p className="text-on-surface-variant mt-1">
                {categories.length} {categories.length === 1 ? 'category' : 'categories'}, {totalVotes.toLocaleString()} votes cast
              </p>
            </div>

            {ussd && !closed && (
              <a href={`tel:${encodeURIComponent(ussd)}`} className="flex items-center gap-md rounded-3xl border border-white/15 bg-white/8 backdrop-blur px-md py-3 hover:bg-white/12 shrink-0 text-white">
                <span className="w-10 h-10 rounded-2xl block-sun flex items-center justify-center">
                  <span className="material-symbols-outlined !text-[22px]">dialpad</span>
                </span>
                <span>
                  <span className="block text-[12px] text-white/70">No internet? Dial to vote</span>
                  <span className="block font-display text-[18px] font-bold">{ussd}</span>
                  {event.ussdCode && (
                    <span className="block text-[12px] text-white/70">Event code <span className="font-semibold text-white">{event.ussdCode}</span></span>
                  )}
                </span>
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Filters */}
      <div className="sticky top-16 z-30 bg-surface/90 backdrop-blur border-b border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin py-3 flex flex-col md:flex-row gap-3 md:items-center">
          {categories.length > 1 && (
            <div className="flex gap-2 overflow-x-auto -mx-margin px-margin md:mx-0 md:px-0 flex-1 [scrollbar-width:none]">
              {[{ id: 'all', name: 'All categories' }, ...categories].map((c) => (
                <button
                  key={c.id}
                  onClick={() => setTab(c.id)}
                  aria-pressed={tab === c.id}
                  className={`shrink-0 h-10 px-4 rounded-full text-[14px] font-medium whitespace-nowrap ${tab === c.id ? 'bg-night text-white' : 'text-on-surface-variant hover:bg-surface-container'}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <div className="relative md:w-72 md:ml-auto">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 !text-[20px] text-on-surface-variant">search</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search nominee or code" aria-label="Search nominees" className="w-full h-10 !pl-10" />
          </div>
        </div>
      </div>

      {/* Categories */}
      <div className="max-w-container-max mx-auto px-margin mt-xl space-y-xxl">
        {visible.length === 0 && (
          <p className="text-center text-on-surface-variant py-xxl">No nominee matches "{search}". Try their name or their code.</p>
        )}
        {visible.map((cat) => {
          const full = categories.find((c) => c.id === cat.id)!;
          const ranked = [...full.nominees].sort((a, b) => (b.votes || 0) - (a.votes || 0));
          const catTotal = ranked.reduce((n, x) => n + (x.votes || 0), 0);
          const shown = [...cat.nominees].sort((a, b) => (b.votes || 0) - (a.votes || 0));
          return (
            <section key={cat.id}>
              <div className="flex items-baseline justify-between gap-md mb-md">
                <h2 className="text-[20px] sm:text-[22px] font-bold text-on-surface">{cat.name}</h2>
                <span className="text-[13px] text-on-surface-variant shrink-0">{full.nominees.length} nominees, {catTotal.toLocaleString()} votes</span>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-md">
                {shown.map((nom) => (
                  <NomineeCard
                    key={nom.id}
                    nominee={nom}
                    rank={ranked.findIndex((n) => n.id === nom.id) + 1}
                    share={catTotal > 0 ? Math.round(((nom.votes || 0) / catTotal) * 100) : 0}
                    closed={closed}
                    onVote={() => navigate(`/event/${event.slug}/vote/${cat.id}/${nom.id}`)}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
