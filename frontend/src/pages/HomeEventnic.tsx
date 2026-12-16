import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';
import { useEvents } from '../contexts/EventsContext';
import { isEventPast, byUpcomingDate } from '../utils/eventDates';
import EventCard, { EventCardSkeleton } from '../components/EventCard';

const FEATURES = [
  { icon: 'local_activity', title: 'Ticketing', body: 'Multiple ticket types, attendee names, and QR tickets delivered by email the moment someone pays.' },
  { icon: 'how_to_vote', title: 'Live voting', body: 'Paid or free voting online and by USSD, with results that update in real time.' },
  { icon: 'stars', title: 'Nominations', body: 'Collect nominations with a public form, review them, and publish nominees in one click.' },
  { icon: 'qr_code_scanner', title: 'Check-in scanner', body: 'Scan tickets at the door from any phone. Duplicates and fakes are flagged instantly.' },
  { icon: 'payments', title: 'Fast payouts', body: 'Card and Mobile Money through Paystack, with withdrawals straight to your MoMo or bank.' },
  { icon: 'monitoring', title: 'Live analytics', body: 'Daily revenue, tickets sold and votes cast — for every event, on one dashboard.' },
];

const STEPS = [
  { n: '1', title: 'Create your event', body: 'Add details, ticket types and voting categories. It takes about five minutes.' },
  { n: '2', title: 'Share your link', body: 'Guests buy tickets and vote with card or Mobile Money — no account needed.' },
  { n: '3', title: 'Get paid', body: 'Track sales live, check guests in with your phone, and withdraw your earnings.' },
];

const fadeUp = (reduce: boolean | null, delay = 0) =>
  reduce ? {} : { initial: { opacity: 0, y: 16 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-40px' }, transition: { duration: 0.45, delay, ease: 'easeOut' as const } };

/** Illustrative product preview for the hero: a ticket, a live vote and a payout notification. */
function ProductPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[560px] h-[360px] sm:h-[400px]" aria-hidden>
      {/* Ticket */}
      <div className="absolute left-0 top-[110px] sm:top-[120px] z-10 w-[62%] bg-surface rounded-2xl border border-outline-variant shadow-xl overflow-hidden rotate-[-2deg]">
        <div className="h-20 bg-gradient-to-br from-violet-500 to-indigo-600 relative">
          <span className="material-symbols-outlined absolute right-3 bottom-1 text-white/30 !text-[64px]">music_note</span>
          <span className="absolute left-4 bottom-3 text-white text-[12px] font-semibold bg-white/20 px-2 py-0.5 rounded-md">Concert</span>
        </div>
        <div className="p-4 flex gap-3 items-center">
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-semibold text-primary">Sat, 13 Dec · 19:00</p>
            <p className="font-bold text-on-surface text-[15px] leading-tight truncate">Highlife Night Live</p>
            <p className="text-[12px] text-on-surface-variant mt-0.5">VIP · Admits 1</p>
          </div>
          <div className="w-14 h-14 rounded-lg bg-surface-container grid grid-cols-5 gap-[2px] p-1.5 shrink-0">
            {Array.from({ length: 25 }).map((_, i) => (
              <span key={i} className={`rounded-[1px] ${[0, 1, 3, 4, 5, 9, 12, 15, 19, 20, 21, 23, 24, 7, 17].includes(i) ? 'bg-on-surface' : 'bg-transparent'}`} />
            ))}
          </div>
        </div>
      </div>

      {/* Live vote */}
      <div className="absolute right-0 top-0 w-[54%] bg-surface rounded-2xl border border-outline-variant shadow-xl p-4 rotate-[2deg]">
        <div className="flex items-center justify-between mb-3">
          <p className="text-[13px] font-bold text-on-surface">Artiste of the Year</p>
          <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />Live</span>
        </div>
        {[['Ama K.', 64], ['Kofi B.', 48], ['Esi M.', 31]].map(([name, pct]) => (
          <div key={name as string} className="mb-2 last:mb-0">
            <div className="flex justify-between text-[12px] mb-1">
              <span className="text-on-surface font-medium">{name}</span>
              <span className="text-on-surface-variant">{pct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-surface-container">
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          </div>
        ))}
      </div>

      {/* Payout toast */}
      <div className="absolute right-2 bottom-0 z-20 w-[70%] sm:w-[58%] bg-surface rounded-2xl border border-outline-variant shadow-2xl p-3.5 flex items-center gap-3">
        <span className="w-10 h-10 rounded-full bg-emerald-500/12 text-emerald-600 flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined !text-[22px]">account_balance_wallet</span>
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-on-surface">Payout sent · GH₵ 4,250.00</p>
          <p className="text-[12px] text-on-surface-variant truncate">To MTN MoMo •••• 4821</p>
        </div>
      </div>
    </div>
  );
}

export default function HomeEventnic() {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const { getPublishedEvents, eventsLoaded } = useEvents();
  const [search, setSearch] = useState('');

  const upcoming = getPublishedEvents().filter((e) => !isEventPast(e)).sort(byUpcomingDate).slice(0, 6);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(search.trim() ? `/explore?q=${encodeURIComponent(search.trim())}` : '/explore');
  };

  return (
    <main className="bg-background">
      {/* Hero */}
      <section className="hero-section relative overflow-hidden pt-[112px] pb-xxl md:pt-[136px] md:pb-[72px]">
        <div className="max-w-container-max mx-auto px-margin grid lg:grid-cols-2 gap-xxl items-center">
          <div className="text-center lg:text-left">
            <span className="inline-flex items-center gap-2 rounded-full border border-outline-variant bg-surface px-3 py-1 text-[13px] font-medium text-on-surface-variant shadow-xs mb-lg">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
              Ticketing, voting and payouts — built for Ghana
            </span>
            <h1 className="text-[40px] sm:text-[52px] lg:text-[60px] leading-[1.05] font-extrabold text-on-surface tracking-tight">
              Sell tickets. Run awards.{' '}
              <span className="text-primary">Get paid fast.</span>
            </h1>
            <p className="mt-lg text-[17px] sm:text-[19px] leading-relaxed text-on-surface-variant max-w-[36rem] mx-auto lg:mx-0">
              Everything you need to run events and award shows — ticket sales, nominations, live voting and Mobile Money payouts, in one place.
            </p>

            <div className="mt-xl flex flex-col sm:flex-row gap-sm justify-center lg:justify-start">
              <Link to="/create-event/basic-info" className="btn-primary !px-6 !min-h-12 text-[16px]">
                Create your event — free
                <span className="material-symbols-outlined !text-[20px]">arrow_forward</span>
              </Link>
              <Link to="/explore" className="btn-outline !px-6 !min-h-12 text-[16px]">Explore events</Link>
            </div>

            <ul className="mt-lg flex flex-wrap gap-x-lg gap-y-2 justify-center lg:justify-start text-[14px] text-on-surface-variant">
              {['No setup fees', 'MoMo & card payments', 'QR check-in included'].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined !text-[18px] text-emerald-600">check_circle</span>
                  {t}
                </li>
              ))}
            </ul>
          </div>

          {/* Decorative preview: too cramped on phones, so it starts at tablet width */}
          <motion.div className="hidden sm:block" {...(reduce ? {} : { initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, ease: 'easeOut' } })}>
            <ProductPreview />
          </motion.div>
        </div>
      </section>

      {/* Upcoming events */}
      <section className="py-[72px] md:py-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-md mb-xl">
            <div>
              <h2 className="text-[28px] sm:text-[34px] font-bold text-on-surface">Upcoming events</h2>
              <p className="text-on-surface-variant mt-1">Get tickets and cast your votes before they're gone.</p>
            </div>
            <form onSubmit={submitSearch} className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72">
                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 !text-[20px] text-on-surface-variant">search</span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search events"
                  aria-label="Search events"
                  className="w-full h-11 !pl-10"
                />
              </div>
              <Link to="/explore" className="btn-ghost !px-3 shrink-0">
                View all <span className="material-symbols-outlined !text-[18px]">arrow_forward</span>
              </Link>
            </form>
          </div>

          {!eventsLoaded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {[0, 1, 2].map((i) => <EventCardSkeleton key={i} />)}
            </div>
          ) : upcoming.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-outline-variant bg-surface-container-low px-lg py-xxl text-center">
              <span className="w-12 h-12 rounded-full bg-primary/10 text-primary inline-flex items-center justify-center mb-md">
                <span className="material-symbols-outlined">event</span>
              </span>
              <h3 className="text-[18px] font-bold text-on-surface">No upcoming events right now</h3>
              <p className="text-on-surface-variant mt-1 mb-lg">Check back soon — or be the first to publish one.</p>
              <Link to="/create-event/basic-info" className="btn-primary inline-flex">Create an event</Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {upcoming.map((event, i) => (
                <motion.div key={event.id} {...fadeUp(reduce, i * 0.05)}>
                  <EventCard event={event} />
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Features */}
      <section className="py-[72px] md:py-[96px] bg-surface-container-low border-y border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="max-w-2xl mb-xxl">
            <p className="text-[14px] font-semibold text-primary mb-2">One platform</p>
            <h2 className="text-[28px] sm:text-[34px] font-bold text-on-surface">Everything your event needs, nothing it doesn't</h2>
            <p className="text-on-surface-variant mt-sm text-[17px]">Stop stitching together forms, spreadsheets and payment links. Eventnic handles it end to end.</p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-lg">
            {FEATURES.map((f, i) => (
              <motion.div key={f.title} {...fadeUp(reduce, i * 0.04)} className="bg-surface rounded-2xl border border-outline-variant p-lg">
                <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-md">
                  <span className="material-symbols-outlined !text-[22px]">{f.icon}</span>
                </span>
                <h3 className="text-[17px] font-bold text-on-surface">{f.title}</h3>
                <p className="text-on-surface-variant mt-1.5 text-[15px] leading-relaxed">{f.body}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-[72px] md:py-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="text-center max-w-2xl mx-auto mb-xxl">
            <p className="text-[14px] font-semibold text-primary mb-2">How it works</p>
            <h2 className="text-[28px] sm:text-[34px] font-bold text-on-surface">Live in minutes, paid in days</h2>
          </div>
          <div className="grid md:grid-cols-3 gap-xl">
            {STEPS.map((s, i) => (
              <motion.div key={s.n} {...fadeUp(reduce, i * 0.06)} className="text-center md:text-left">
                <span className="w-10 h-10 rounded-full bg-on-surface text-surface inline-flex items-center justify-center font-bold mb-md">{s.n}</span>
                <h3 className="text-[18px] font-bold text-on-surface">{s.title}</h3>
                <p className="text-on-surface-variant mt-1.5 leading-relaxed">{s.body}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-margin pb-[72px] md:pb-[96px]">
        <div className="max-w-container-max mx-auto rounded-3xl bg-gradient-premium text-white px-lg py-xxl md:px-xxl md:py-[72px] relative overflow-hidden">
          <div className="absolute -right-24 -top-24 w-72 h-72 rounded-full bg-white/10 blur-2xl" aria-hidden />
          <div className="relative grid md:grid-cols-[1fr_auto] gap-lg items-center">
            <div>
              <h2 className="text-[28px] sm:text-[36px] font-bold leading-tight">Ready to pack the house?</h2>
              <p className="text-white/80 mt-sm text-[17px] max-w-[36rem]">Create your event for free. You only pay a small fee when you sell.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-sm">
              <Link to="/create-event/basic-info" className="inline-flex items-center justify-center h-12 px-6 rounded-xl bg-white text-primary font-semibold hover:bg-white/90 shadow-sm">
                Get started free
              </Link>
              <Link to="/contact" className="inline-flex items-center justify-center h-12 px-6 rounded-xl border border-white/40 text-white font-semibold hover:bg-white/10">
                Talk to us
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
