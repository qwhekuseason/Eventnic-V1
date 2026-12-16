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

const IMG = '/images/home';

/** One kind of event per tile; `category` matches the Explore filter names. */
const EVENT_KINDS = [
  { title: 'Concerts & shows', body: 'Sell tickets in tiers and scan guests in at the gate.', img: 'category-concerts', category: 'Concert' },
  { title: 'Awards & pageants', body: 'Nominations, paid voting online and by USSD, live results.', img: 'category-awards', category: 'Awards Night' },
  { title: 'Conferences', body: 'Registrations, schedules, speakers and badges at the door.', img: 'category-conferences', category: 'Conference' },
  { title: 'Weddings', body: 'Guest lists, RSVPs and the vendors to make the day perfect.', img: 'category-weddings', category: 'Wedding' },
  { title: 'Parties & nights out', body: 'From launches to all-nighters — sell out, then party.', img: 'category-parties', category: 'Party' },
];


/** One real photo, with a live-results card laid over its corner. */
function HeroPhoto() {
  return (
    <div className="relative">
      <img
        src={`${IMG}/hero-black-star-square.webp`}
        alt="A crowd gathered for an event at Black Star Square in Accra"
        width={1400} height={1050}
        fetchPriority="high"
        className="w-full aspect-[4/3] lg:aspect-[5/6] object-cover"
      />
      <div className="hidden sm:block absolute left-0 bottom-0 w-[250px] bg-background p-4 border-t-2 border-primary" aria-hidden>
        <div className="flex items-center justify-between mb-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-on-surface">Artiste of the Year</p>
          <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700"><span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />Live</span>
        </div>
        {[['Ama K.', 64], ['Kofi B.', 48], ['Efua M.', 31]].map(([name, pct]) => (
          <div key={name as string} className="mb-2 last:mb-0">
            <div className="flex justify-between text-[12px] mb-1"><span className="text-on-surface font-medium">{name}</span><span className="text-on-surface-variant tabular-nums">{pct}%</span></div>
            <div className="h-1 bg-surface-container-high"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
          </div>
        ))}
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
      <section className="pt-[96px] md:pt-[120px] pb-[64px] md:pb-[88px] border-b border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-xl lg:gap-xxl items-end">
          <div>
            <p className="eyebrow">Built for events in Ghana</p>
            <h1 className="display-xl text-on-surface mt-lg">
              Sell tickets.<br />Run awards.<br />Get paid fast.
            </h1>
            <p className="mt-lg text-[17px] sm:text-[19px] leading-relaxed text-on-surface-variant max-w-[34rem]">
              Ticket sales, nominations, live voting online and by USSD, and Mobile Money payouts. One place to run the whole event.
            </p>
            <div className="mt-xl flex flex-col sm:flex-row sm:items-center gap-md">
              <Link to="/create-event/basic-info" className="btn-primary !px-6 !min-h-12 text-[15px]">Create your event, free</Link>
              <Link to="/explore" className="link-arrow self-start sm:self-auto">
                Explore events <span className="material-symbols-outlined !text-[18px]" aria-hidden>arrow_forward</span>
              </Link>
            </div>
            <dl className="mt-xxl grid grid-cols-3 border-t border-outline-variant max-w-[34rem]">
              {[['Pay with', 'MoMo & card'], ['Vote by', 'Web & USSD'], ['Check in by', 'QR scan']].map(([k, v], i) => (
                <div key={k} className={`pt-md ${i > 0 ? 'pl-md border-l border-outline-variant' : ''}`}>
                  <dt className="text-[11px] uppercase tracking-[0.14em] text-on-surface-variant">{k}</dt>
                  <dd className="mt-1 text-[15px] font-bold text-on-surface">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <motion.div {...(reduce ? {} : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.7, ease: 'easeOut' } })}>
            <HeroPhoto />
          </motion.div>
        </div>
      </section>

      {/* Statement */}
      <section className="band-sand border-b border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin py-[56px] md:py-[80px]">
          <p className="max-w-[52rem] text-[26px] sm:text-[34px] lg:text-[40px] font-bold leading-[1.12] tracking-[-0.035em] text-on-surface">
            Stop stitching together forms, spreadsheets and payment links.{' '}
            <span className="text-on-surface-variant">Eventnic runs tickets, votes, check-in and payouts from one dashboard.</span>
          </p>
        </div>
      </section>

      {/* Upcoming events */}
      <section className="py-[72px] md:py-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-lg mb-xl">
            <div>
              <p className="eyebrow">On sale now</p>
              <h2 className="display-lg text-on-surface mt-md">Upcoming events</h2>
            </div>
            <form onSubmit={submitSearch} className="flex items-center gap-md w-full md:w-auto">
              <div className="relative flex-1 md:w-72">
                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 !text-[20px] text-on-surface-variant" aria-hidden>search</span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search events"
                  aria-label="Search events"
                  className="w-full h-11 !pl-10"
                />
              </div>
              <Link to="/explore" className="link-arrow shrink-0">
                View all <span className="material-symbols-outlined !text-[18px]" aria-hidden>arrow_forward</span>
              </Link>
            </form>
          </div>

          {!eventsLoaded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-lg gap-y-xl">
              {[0, 1, 2].map((i) => <EventCardSkeleton key={i} />)}
            </div>
          ) : upcoming.length === 0 ? (
            <div className="border-y border-outline-variant py-xxl text-center">
              <h3 className="text-[20px] font-bold text-on-surface">No upcoming events right now</h3>
              <p className="text-on-surface-variant mt-1 mb-lg">Check back soon, or be the first to publish one.</p>
              <Link to="/create-event/basic-info" className="btn-dark inline-flex">Create an event</Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-lg gap-y-xl">
              {upcoming.map((event, i) => (
                <motion.div key={event.id} {...fadeUp(reduce, i * 0.05)}>
                  <EventCard event={event} />
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Every kind of event */}
      <section className="pb-[72px] md:pb-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="grid md:grid-cols-2 gap-md md:gap-xl items-end mb-xl">
            <div>
              <p className="eyebrow">Made for</p>
              <h2 className="display-lg text-on-surface mt-md">Every kind of event</h2>
            </div>
            <p className="text-on-surface-variant text-[17px] max-w-[30rem] md:justify-self-end">
              From award nights in Accra to weddings in Kumasi. One platform for tickets, votes and guests.
            </p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-x-md gap-y-lg">
            {EVENT_KINDS.map((k, i) => (
              <Link
                key={k.title}
                to={`/explore?category=${encodeURIComponent(k.category)}`}
                className={`group block ${i === EVENT_KINDS.length - 1 ? 'col-span-2 lg:col-span-1' : ''}`}
              >
                <div className={`overflow-hidden bg-surface-container ${i === EVENT_KINDS.length - 1 ? 'aspect-[16/9] lg:aspect-[4/5]' : 'aspect-[4/5]'}`}>
                  <img src={`${IMG}/${k.img}.webp`} alt="" loading="lazy" decoding="async" width={720} height={900}
                    className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
                </div>
                <div className="mt-3 flex items-start justify-between gap-2">
                  <h3 className="text-[16px] font-bold leading-tight text-on-surface">{k.title}</h3>
                  <span className="material-symbols-outlined !text-[18px] text-primary transition-transform group-hover:translate-x-1" aria-hidden>arrow_forward</span>
                </div>
                <p className="hidden sm:block text-[13px] text-on-surface-variant mt-1 leading-snug">{k.body}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="band-espresso">
        <div className="max-w-container-max mx-auto px-margin py-[72px] md:py-[104px] grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-xl lg:gap-xxl">
          <div className="lg:sticky lg:top-24 self-start">
            <p className="eyebrow !text-on-espresso">One platform</p>
            <h2 className="display-lg mt-md">Everything your event needs. Nothing it doesn't.</h2>
            <img src={`${IMG}/feature-speaker-podium.webp`} alt="A speaker addressing an audience from a podium" loading="lazy" decoding="async" width={1000} height={1000}
              className="mt-xl w-full aspect-[4/3] object-cover" />
          </div>
          <ul className="border-t border-on-espresso/20">
            {FEATURES.map((f) => (
              <li key={f.title} className="grid sm:grid-cols-[200px_1fr] gap-1 sm:gap-lg py-lg border-b border-on-espresso/20">
                <h3 className="flex items-center gap-2.5 text-[18px] font-bold">
                  <span className="material-symbols-outlined !text-[20px] text-[#b6a6ff]" aria-hidden>{f.icon}</span>
                  {f.title}
                </h3>
                <p className="text-on-espresso-muted text-[15px] leading-relaxed">{f.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* How it works */}
      <section className="py-[72px] md:py-[104px]">
        <div className="max-w-container-max mx-auto px-margin">
          <p className="eyebrow">How it works</p>
          <h2 className="display-lg text-on-surface mt-md mb-xxl">Live in minutes, paid in days</h2>
          <ol className="grid md:grid-cols-3 border-t border-on-surface">
            {STEPS.map((s, i) => (
              <motion.li key={s.n} {...fadeUp(reduce, i * 0.06)} className={`pt-lg pb-md md:pr-lg ${i > 0 ? 'md:pl-lg md:border-l border-outline-variant border-t md:border-t-0' : ''}`}>
                <span className="text-[13px] font-bold text-primary tabular-nums">Step {s.n}</span>
                <h3 className="mt-2 text-[22px] font-bold tracking-[-0.02em] text-on-surface">{s.title}</h3>
                <p className="text-on-surface-variant mt-2 leading-relaxed">{s.body}</p>
              </motion.li>
            ))}
          </ol>
        </div>
      </section>

      {/* Vendor marketplace */}
      <section className="band-sand border-y border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin py-[72px] md:py-[96px] grid md:grid-cols-2 gap-xl items-center">
          <div className="grid grid-cols-2 gap-md order-last md:order-first">
            <img src={`${IMG}/vendor-photographer.webp`} alt="An event photographer at work" loading="lazy" decoding="async" width={900} height={675}
              className="w-full aspect-[3/4] object-cover" />
            <img src={`${IMG}/vendor-decor.webp`} alt="An outdoor event decorated with flowers and lights" loading="lazy" decoding="async" width={900} height={675}
              className="w-full aspect-[3/4] object-cover mt-xl" />
          </div>
          <div>
            <p className="eyebrow">Vendor marketplace</p>
            <h2 className="display-lg text-on-surface mt-md">Find the people who make events happen</h2>
            <p className="text-on-surface-variant mt-lg text-[17px] max-w-[32rem]">
              Photographers, caterers, decorators, venues, MCs and DJs, every one reviewed by our team. Message them on WhatsApp in one tap.
            </p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-md mt-xl">
              <Link to="/marketplace" className="btn-dark">Browse vendors</Link>
              <Link to="/signup?type=vendor" className="link-arrow self-start sm:self-auto">
                List your business <span className="material-symbols-outlined !text-[18px]" aria-hidden>arrow_forward</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-[80px] md:py-[120px]">
        <div className="max-w-container-max mx-auto px-margin">
          <h2 className="display-xl text-on-surface max-w-[14ch]">Ready to pack the house?</h2>
          <div className="mt-xl flex flex-col sm:flex-row sm:items-center gap-md">
            <Link to="/create-event/basic-info" className="btn-primary !px-6 !min-h-12 text-[15px]">Get started free</Link>
            <Link to="/contact" className="link-arrow self-start sm:self-auto">
              Talk to us <span className="material-symbols-outlined !text-[18px]" aria-hidden>arrow_forward</span>
            </Link>
          </div>
          <p className="mt-lg text-on-surface-variant">Create your event for free. You only pay a small fee when you sell.</p>
        </div>
      </section>
    </main>
  );
}
