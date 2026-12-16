import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion, useInView, animate, type Variants } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { useEvents } from '../contexts/EventsContext';
import { isEventPast, byUpcomingDate } from '../utils/eventDates';
import EventCard, { EventCardSkeleton } from '../components/EventCard';

const IMG = '/images/home';
const USSD_CODE = (import.meta.env.VITE_USSD_CODE as string | undefined) || '';

const STEPS = [
  { title: 'Create your event', body: 'Add details, ticket types and voting categories. It takes about five minutes.' },
  { title: 'Share your link', body: 'Guests buy tickets and vote with card or Mobile Money. No account needed.' },
  { title: 'Get paid', body: 'Track sales live, check guests in with your phone, and withdraw your earnings.' },
];

/** One kind of event per tile; `category` matches the Explore filter names. `tint` colours the photo overlay. */
const EVENT_KINDS = [
  { title: 'Concerts & shows', body: 'Tiered tickets and gate scanning.', img: 'category-concerts', category: 'Concert', tint: 'from-[#5b3fd6]/90' },
  { title: 'Awards & pageants', body: 'Nominations and paid voting, web and USSD.', img: 'category-awards', category: 'Awards Night', tint: 'from-[#b07f00]/90' },
  { title: 'Conferences', body: 'Registrations and badges at the door.', img: 'category-conferences', category: 'Conference', tint: 'from-[#0e8f5a]/90' },
  { title: 'Weddings', body: 'Guest lists, RSVPs and vendors.', img: 'category-weddings', category: 'Wedding', tint: 'from-[#c23a22]/90' },
  { title: 'Parties & nights out', body: 'Sell out, then party.', img: 'category-parties', category: 'Party', tint: 'from-[#140d33]/95' },
];

const fadeUp = (reduce: boolean | null, delay = 0) =>
  reduce ? {} : { initial: { opacity: 0, y: 16 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-40px' }, transition: { duration: 0.45, delay, ease: 'easeOut' as const } };

/** Ticket sales for the last 7 days, for the mini chart in the showcase (illustrative). */
const SALES = [32, 45, 38, 60, 52, 78, 96];

/** A small deterministic QR-like grid for the ticket mock-up (decorative, not scannable). */
function FakeQr() {
  const cells = Array.from({ length: 81 }, (_, i) => ((i * 37 + (i % 7) * 11) % 5) < 2);
  const finder = (i: number) => {
    const r = Math.floor(i / 9), c = i % 9;
    const inBox = (r0: number, c0: number) => r >= r0 && r < r0 + 3 && c >= c0 && c < c0 + 3;
    return inBox(0, 0) || inBox(0, 6) || inBox(6, 0);
  };
  return (
    <div className="grid grid-cols-9 gap-[2px] w-[92px] h-[92px] p-1.5 bg-white rounded-lg" aria-hidden>
      {cells.map((on, i) => <span key={i} className={finder(i) || on ? 'bg-night rounded-[1px]' : ''} />)}
    </div>
  );
}

function BentoCard({ className = '', delay = 0, children }: { className?: string; delay?: number; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={`relative overflow-hidden rounded-3xl p-lg sm:p-xl ${className}`}
      {...(reduce ? {} : {
        initial: { opacity: 0, y: 28, scale: 0.98 },
        whileInView: { opacity: 1, y: 0, scale: 1 },
        viewport: { once: true, margin: '-60px' },
        transition: { duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] },
      })}
      whileHover={reduce ? undefined : { y: -4 }}
    >
      {children}
    </motion.div>
  );
}

/** Counts up from 0 to `to` the first time it scrolls into view. */
function CountUp({ to, decimals = 0, prefix = '' }: { to: number; decimals?: number; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const reduce = useReducedMotion();
  const format = (v: number) => prefix + v.toLocaleString('en-GH', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  useEffect(() => {
    const el = ref.current;
    if (!el || !inView) return;
    if (reduce) { el.textContent = format(to); return; }
    const controls = animate(0, to, { duration: 1.6, ease: 'easeOut', onUpdate: (v) => { el.textContent = format(v); } });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView, reduce, to]);
  return <span ref={ref}>{format(reduce ? to : 0)}</span>;
}

/** Hero results card: votes keep arriving every couple of seconds, like a real live tally. */
const NOMINEES = [
  { name: 'Ama K.', bar: 'bg-primary', start: 640 },
  { name: 'Kofi B.', bar: 'bg-gold', start: 480 },
  { name: 'Efua M.', bar: 'bg-kente-green', start: 310 },
];
function LiveVotes() {
  const reduce = useReducedMotion();
  const [votes, setVotes] = useState(() => NOMINEES.map((n) => n.start));
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => {
      setVotes((v) => {
        const next = [...v];
        const who = Math.random() < 0.45 ? 0 : Math.random() < 0.6 ? 1 : 2;
        next[who] += 1 + Math.floor(Math.random() * 6);
        return next;
      });
    }, 1800);
    return () => window.clearInterval(id);
  }, [reduce]);
  const total = votes.reduce((a, b) => a + b, 0);
  return (
    <>
      {NOMINEES.map((n, i) => {
        const pct = Math.round((votes[i] / total) * 100);
        return (
          <div key={n.name} className="mb-2 last:mb-0">
            <div className="flex justify-between text-[12px] mb-1">
              <span className="font-medium">{n.name}</span>
              <span className="text-[#5f5c70] tabular-nums">{votes[i].toLocaleString()} votes · {pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#f3f2f7] overflow-hidden">
              <motion.div className={`h-full rounded-full ${n.bar}`}
                initial={reduce ? false : { width: 0 }}
                animate={{ width: `${Math.min(100, pct * 1.4)}%` }}
                transition={{ duration: reduce ? 0 : 0.8, ease: 'easeOut' }} />
            </div>
          </div>
        );
      })}
    </>
  );
}

const heroList: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.15 } } };
const heroItem: Variants = { hidden: { opacity: 0, y: 26 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } } };

export default function HomeEventnic() {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const { getPublishedEvents, eventsLoaded } = useEvents();
  const [search, setSearch] = useState('');

  const upcoming = getPublishedEvents().filter((e) => !isEventPast(e)).sort(byUpcomingDate).slice(0, 6);
  const maxSale = Math.max(...SALES);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(search.trim() ? `/explore?q=${encodeURIComponent(search.trim())}` : '/explore');
  };

  return (
    <main className="bg-background">
      {/* Hero: full-bleed photo under a night-violet wash */}
      <section className="relative isolate overflow-hidden bg-night text-white">
        <motion.img
          src={`${IMG}/hero-black-star-square.webp`}
          alt=""
          width={1400} height={1050}
          fetchPriority="high"
          className="absolute inset-0 -z-10 w-full h-full object-cover"
          {...(reduce ? {} : { initial: { scale: 1.12 }, animate: { scale: 1 }, transition: { duration: 2.6, ease: [0.22, 1, 0.36, 1] } })}
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-night via-night/85 to-night/30" aria-hidden />
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_80%_at_0%_100%,rgb(124_92_255/0.45),transparent_70%)]" aria-hidden />

        <div className="max-w-container-max mx-auto px-margin pt-[112px] pb-[88px] md:pt-[150px] md:pb-[120px] grid lg:grid-cols-[minmax(0,1fr)_340px] gap-xxl items-center">
          <motion.div className="min-w-0" variants={heroList} initial={reduce ? false : 'hidden'} animate="show">
            <motion.span variants={heroItem} className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/15 backdrop-blur px-3 py-1 text-[13px] font-medium text-white/90 mb-lg">
              <span className="w-2 h-2 rounded-full bg-gold" />
              Ticketing, voting and payouts, built for Ghana
            </motion.span>
            <h1 className="text-[42px] sm:text-[58px] lg:text-[72px] leading-[1.02] font-extrabold tracking-[-0.035em] max-w-[13ch]">
              {['Sell tickets.', 'Run awards.', 'Get paid fast.'].map((line) => (
                <motion.span key={line} variants={heroItem} className="block">{line}</motion.span>
              ))}
            </h1>
            <motion.p variants={heroItem} className="mt-lg text-[17px] sm:text-[19px] leading-relaxed text-white/80 max-w-[36rem]">
              Ticket sales, nominations, live voting online and by USSD, and Mobile Money payouts. Everything your event needs, in one place.
            </motion.p>

            <motion.form variants={heroItem} onSubmit={submitSearch} className="mt-xl flex items-center bg-white rounded-2xl p-1.5 shadow-2xl max-w-[34rem]">
              <span className="material-symbols-outlined !text-[22px] text-on-surface-variant ml-3" aria-hidden>search</span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find an event, award or concert"
                aria-label="Search events"
                className="flex-1 min-w-0 !border-0 !shadow-none !ring-0 !bg-transparent !text-[#16141f] h-11"
              />
              <button type="submit" className="btn-primary !min-h-11 !px-5 shrink-0">Search</button>
            </motion.form>

            <motion.div variants={heroItem} className="mt-lg flex flex-wrap items-center gap-x-lg gap-y-sm">
              <Link to="/create-event/basic-info" className="inline-flex items-center gap-1.5 font-semibold text-gold hover:text-white">
                Create your event, free <span className="material-symbols-outlined !text-[20px]" aria-hidden>arrow_forward</span>
              </Link>
              <ul className="flex flex-wrap gap-x-md gap-y-1 text-[14px] text-white/75">
                {['MoMo & card', 'USSD voting', 'QR check-in'].map((t) => (
                  <li key={t} className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined !text-[18px] text-[#3ddc97]" aria-hidden>check_circle</span>{t}
                  </li>
                ))}
              </ul>
            </motion.div>
          </motion.div>

          {/* Floating product cards */}
          <motion.div className="hidden lg:flex flex-col gap-md" aria-hidden
            {...(reduce ? {} : { initial: { opacity: 0, x: 40 }, animate: { opacity: 1, x: 0 }, transition: { duration: 0.8, delay: 0.5, ease: [0.22, 1, 0.36, 1] } })}>
            <motion.div className="bg-white/95 backdrop-blur text-[#16141f] rounded-2xl shadow-2xl p-md rotate-[-2deg]"
              {...(reduce ? {} : { animate: { y: [0, -10, 0] }, transition: { duration: 6, repeat: Infinity, ease: 'easeInOut' } })}>
              <div className="flex items-center justify-between mb-3">
                <p className="text-[13px] font-bold">Artiste of the Year</p>
                <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />Live</span>
              </div>
              <LiveVotes />
            </motion.div>
            <motion.div className="ml-10 bg-white text-[#16141f] rounded-2xl shadow-2xl p-3 flex items-center gap-3 rotate-[1.5deg]"
              {...(reduce ? {} : { initial: { opacity: 0, scale: 0.85, y: 20 }, animate: { opacity: 1, scale: 1, y: [0, 8, 0] }, transition: { opacity: { delay: 1.4, duration: 0.4 }, scale: { delay: 1.4, type: 'spring', stiffness: 260, damping: 18 }, y: { delay: 1.8, duration: 7, repeat: Infinity, ease: 'easeInOut' } } })}>
              <span className="w-10 h-10 rounded-full bg-kente-green/12 text-kente-green flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined !text-[22px]">account_balance_wallet</span>
              </span>
              <div>
                <p className="text-[13px] font-bold">Payout sent · GH₵ 4,250.00</p>
                <p className="text-[12px] text-[#5f5c70]">To MTN MoMo •••• 4821</p>
              </div>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Every kind of event */}
      <section className="py-[64px] md:py-[88px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-md mb-xl">
            <div>
              <h2 className="text-[30px] sm:text-[38px] font-extrabold tracking-[-0.03em] text-on-surface">For every kind of event</h2>
              <p className="text-on-surface-variant mt-1 text-[17px]">From award nights in Accra to weddings in Kumasi.</p>
            </div>
            <Link to="/explore" className="btn-outline !min-h-10 self-start sm:self-auto">Browse all events</Link>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-md">
            {EVENT_KINDS.map((k, i) => (
              <motion.div key={k.title} {...fadeUp(reduce, i * 0.08)} className={i === EVENT_KINDS.length - 1 ? 'col-span-2 lg:col-span-1' : ''}>
              <Link
                to={`/explore?category=${encodeURIComponent(k.category)}`}
                className={`group relative block rounded-3xl overflow-hidden bg-surface-container ${i === EVENT_KINDS.length - 1 ? 'aspect-[16/9] lg:aspect-[3/4]' : 'aspect-[3/4]'}`}
              >
                <img src={`${IMG}/${k.img}.webp`} alt="" loading="lazy" decoding="async" width={720} height={900}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" />
                <div className={`absolute inset-0 bg-gradient-to-t ${k.tint} via-transparent to-transparent`} />
                <div className="absolute inset-x-0 bottom-0 p-md text-white">
                  <h3 className="text-[17px] sm:text-[19px] font-bold leading-tight">{k.title}</h3>
                  <p className="hidden sm:block text-[13px] text-white/85 mt-1 leading-snug">{k.body}</p>
                </div>
                <span className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 text-[#16141f] flex items-center justify-center opacity-0 -translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition" aria-hidden>
                  <span className="material-symbols-outlined !text-[20px]">arrow_outward</span>
                </span>
              </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Upcoming events */}
      <section className="pb-[72px] md:pb-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex items-end justify-between gap-md mb-xl">
            <div>
              <h2 className="text-[30px] sm:text-[38px] font-extrabold tracking-[-0.03em] text-on-surface">Upcoming events</h2>
              <p className="text-on-surface-variant mt-1">Get tickets and cast your votes before they're gone.</p>
            </div>
            <Link to="/explore" className="btn-ghost !px-3 shrink-0">
              View all <span className="material-symbols-outlined !text-[18px]" aria-hidden>arrow_forward</span>
            </Link>
          </div>

          {!eventsLoaded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {[0, 1, 2].map((i) => <EventCardSkeleton key={i} />)}
            </div>
          ) : upcoming.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-outline-variant bg-surface-container-low px-lg py-xxl text-center">
              <span className="w-12 h-12 rounded-full bg-primary/10 text-primary inline-flex items-center justify-center mb-md">
                <span className="material-symbols-outlined">event</span>
              </span>
              <h3 className="text-[18px] font-bold text-on-surface">No upcoming events right now</h3>
              <p className="text-on-surface-variant mt-1 mb-lg">Check back soon, or be the first to publish one.</p>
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

      {/* Product showcase (bento) */}
      <section className="py-[72px] md:py-[104px] bg-surface-container-low border-y border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="max-w-[44rem] mb-xxl">
            <h2 className="text-[30px] sm:text-[42px] font-extrabold tracking-[-0.03em] leading-[1.08] text-on-surface">Everything your event needs, on one dashboard</h2>
            <p className="text-on-surface-variant mt-md text-[17px]">Stop stitching together forms, spreadsheets and payment links. Here's what you get the moment you publish.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-6 gap-md">
            {/* Live voting */}
            <BentoCard className="md:col-span-4 bg-[#5b3fd6] text-white" delay={0}>
              <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-white/10" aria-hidden />
              <div className="relative grid sm:grid-cols-2 gap-lg items-center">
                <div>
                  <span className="material-symbols-outlined !text-[28px] text-gold" aria-hidden>how_to_vote</span>
                  <h3 className="mt-sm text-[24px] font-extrabold tracking-[-0.02em]">Live voting, paid or free</h3>
                  <p className="mt-sm text-white/80">Fans vote online or by USSD with Mobile Money. Results update in real time, and every vote is paid for before it counts.</p>
                </div>
                <div className="bg-white text-[#16141f] rounded-2xl p-md shadow-xl" aria-hidden>
                  <p className="text-[12px] font-bold uppercase tracking-wide text-[#5f5c70] mb-3">Best Newcomer · results</p>
                  {([['Abena', 1240, 'bg-primary'], ['Kwesi', 980, 'bg-gold'], ['Yaa', 655, 'bg-kente-green'], ['Kojo', 410, 'bg-clay']] as const).map(([n, v, c]) => (
                    <div key={n} className="flex items-center gap-2 mb-2 last:mb-0">
                      <span className="w-14 text-[13px] font-medium">{n}</span>
                      <div className="flex-1 h-2.5 rounded-full bg-[#f3f2f7]"><motion.div className={`h-full rounded-full ${c}`} initial={reduce ? false : { width: 0 }} whileInView={{ width: `${(v / 1240) * 100}%` }} viewport={{ once: true }} transition={{ duration: 1, delay: 0.3, ease: 'easeOut' }} /></div>
                      <span className="w-12 text-right text-[12px] tabular-nums text-[#5f5c70]"><CountUp to={v} /></span>
                    </div>
                  ))}
                </div>
              </div>
            </BentoCard>

            {/* Payouts */}
            <BentoCard className="md:col-span-2 bg-kente-green text-white" delay={0.08}>
              <span className="material-symbols-outlined !text-[28px] text-gold" aria-hidden>payments</span>
              <h3 className="mt-sm text-[22px] font-extrabold tracking-[-0.02em]">Fast payouts</h3>
              <p className="mt-sm text-white/85">Card and Mobile Money through Paystack. Withdraw to MoMo or your bank.</p>
              <div className="mt-lg bg-white/12 border border-white/20 rounded-2xl p-3" aria-hidden>
                <p className="text-[12px] text-white/75">Available balance</p>
                <p className="text-[26px] font-extrabold tabular-nums"><CountUp to={12480} decimals={2} prefix="GH₵ " /></p>
              </div>
            </BentoCard>

            {/* Ticket */}
            <BentoCard className="md:col-span-2 bg-surface border border-outline-variant" delay={0}>
              <span className="material-symbols-outlined !text-[28px] text-primary" aria-hidden>local_activity</span>
              <h3 className="mt-sm text-[20px] font-extrabold tracking-[-0.02em] text-on-surface">QR tickets by email</h3>
              <p className="mt-sm text-on-surface-variant text-[15px]">Tiers, attendee names and a QR code delivered the moment someone pays.</p>
              <div className="mt-lg flex items-stretch rounded-2xl overflow-hidden bg-night text-white" aria-hidden>
                <div className="flex-1 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-white/60">VIP · Admit 1</p>
                  <p className="text-[15px] font-bold leading-tight mt-1">Accra Music Night</p>
                  <p className="text-[12px] text-white/70 mt-1">Sat 14 Mar · 7:00 PM</p>
                </div>
                <div className="border-l-2 border-dashed border-white/25 p-2 flex items-center"><FakeQr /></div>
              </div>
            </BentoCard>

            {/* Sales chart */}
            <BentoCard className="md:col-span-2 bg-surface border border-outline-variant" delay={0.08}>
              <span className="material-symbols-outlined !text-[28px] text-clay" aria-hidden>monitoring</span>
              <h3 className="mt-sm text-[20px] font-extrabold tracking-[-0.02em] text-on-surface">Live analytics</h3>
              <p className="mt-sm text-on-surface-variant text-[15px]">Revenue, tickets sold and votes cast, every day.</p>
              <div className="mt-lg flex items-end gap-2 h-[96px]" aria-hidden>
                {SALES.map((v, i) => (
                  <div key={i} className="flex-1 flex flex-col items-center gap-1">
                    <motion.div className={`w-full rounded-t-lg ${i === SALES.length - 1 ? 'bg-primary' : 'bg-primary/25'}`}
                      initial={reduce ? false : { height: 0 }} whileInView={{ height: (v / maxSale) * 80 }} viewport={{ once: true }}
                      transition={{ duration: 0.6, delay: 0.2 + i * 0.07, ease: 'easeOut' }} />
                    <span className="text-[10px] text-on-surface-variant">{'MTWTFSS'[i]}</span>
                  </div>
                ))}
              </div>
            </BentoCard>

            {/* USSD */}
            <BentoCard className="md:col-span-2 bg-night text-white" delay={0.16}>
              <span className="material-symbols-outlined !text-[28px] text-gold" aria-hidden>dialpad</span>
              <h3 className="mt-sm text-[20px] font-extrabold tracking-[-0.02em]">Vote by USSD</h3>
              <p className="mt-sm text-white/75 text-[15px]">No smartphone or data needed. Fans dial, pick a nominee and approve with MoMo.</p>
              <div className="mt-lg mx-auto w-[180px] rounded-[22px] border-4 border-white/15 bg-[#0b0820] p-3 font-mono text-[12px] leading-relaxed text-[#9ef0c4]" aria-hidden>
                {[USSD_CODE || 'Dial the USSD code', '1. Vote for a nominee', '2. Enter nominee code', '3. Number of votes', 'Approve on MoMo'].map((line, i, all) => (
                  <motion.p key={line}
                    className={i === 0 ? 'text-white/60' : i === all.length - 1 ? 'mt-1 text-gold' : i === 1 ? 'mt-1' : ''}
                    initial={reduce ? false : { opacity: 0, x: -6 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                    transition={{ duration: 0.3, delay: 0.4 + i * 0.35 }}>
                    {line}
                  </motion.p>
                ))}
              </div>
            </BentoCard>

            {/* Check-in with photo */}
            <BentoCard className="md:col-span-3 !p-0 min-h-[260px] bg-night text-white">
              <img src={`${IMG}/feature-speaker-podium.webp`} alt="A speaker addressing an audience from a podium" loading="lazy" decoding="async" width={1000} height={1000}
                className="absolute inset-0 w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-night via-night/50 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-lg sm:p-xl">
                <span className="material-symbols-outlined !text-[28px] text-gold" aria-hidden>qr_code_scanner</span>
                <h3 className="mt-sm text-[22px] font-extrabold tracking-[-0.02em]">Check guests in from any phone</h3>
                <p className="mt-1 text-white/80">Duplicates and fake tickets are flagged instantly.</p>
              </div>
            </BentoCard>

            {/* Nominations */}
            <BentoCard className="md:col-span-3 bg-gold text-[#1a1208]" delay={0.08}>
              <span className="material-symbols-outlined !text-[28px]" aria-hidden>stars</span>
              <h3 className="mt-sm text-[22px] font-extrabold tracking-[-0.02em]">Nominations, handled</h3>
              <p className="mt-sm text-[#1a1208]/80">Open a public nomination form, review entries, and publish nominees in one click. Each nominee gets a page to share with fans.</p>
              <div className="mt-lg flex -space-x-2" aria-hidden>
                {['#5b3fd6', '#0e8f5a', '#e0482f', '#140d33', '#ffffff'].map((c, i) => (
                  <span key={c} className="w-10 h-10 rounded-full border-2 border-gold flex items-center justify-center text-[13px] font-bold" style={{ background: c, color: i === 4 ? '#140d33' : '#fff' }}>
                    {'AKYEM'[i]}
                  </span>
                ))}
              </div>
            </BentoCard>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-[72px] md:py-[104px]">
        <div className="max-w-container-max mx-auto px-margin grid lg:grid-cols-2 gap-xxl items-center">
          <div className="relative">
            <img src={`${IMG}/hero-kente-dancer.webp`} alt="A dancer in kente performing at a festival" loading="lazy" decoding="async" width={700} height={875}
              className="w-full max-w-[460px] aspect-[4/5] object-cover rounded-3xl" />
            <img src={`${IMG}/hero-concert-singer.webp`} alt="A singer performing on stage" loading="lazy" decoding="async" width={700} height={700}
              className="hidden sm:block absolute right-0 lg:right-4 bottom-[-24px] w-[44%] aspect-square object-cover rounded-3xl border-[6px] border-background shadow-xl" />
          </div>
          <div>
            <h2 className="text-[30px] sm:text-[42px] font-extrabold tracking-[-0.03em] leading-[1.08] text-on-surface">Live in minutes, paid in days</h2>
            <ol className="mt-xl space-y-lg">
              {STEPS.map((s, i) => (
                <motion.li key={s.title} {...fadeUp(reduce, i * 0.06)} className="flex gap-md">
                  <span className={`w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center font-extrabold text-[18px] ${['bg-primary text-white', 'bg-gold text-[#1a1208]', 'bg-kente-green text-white'][i]}`}>{i + 1}</span>
                  <div>
                    <h3 className="text-[19px] font-bold text-on-surface">{s.title}</h3>
                    <p className="text-on-surface-variant mt-1 leading-relaxed">{s.body}</p>
                  </div>
                </motion.li>
              ))}
            </ol>
            <Link to="/create-event/basic-info" className="btn-primary inline-flex mt-xl !px-6 !min-h-12">
              Create your event, free <span className="material-symbols-outlined !text-[20px]" aria-hidden>arrow_forward</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Vendor marketplace */}
      <section className="pb-[72px] md:pb-[96px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="grid md:grid-cols-2 gap-lg items-center rounded-[28px] bg-gold/12 border border-gold/35 p-md sm:p-lg md:p-xl">
            <div className="grid grid-cols-2 gap-3 order-last md:order-first">
              <img src={`${IMG}/vendor-photographer.webp`} alt="An event photographer at work" loading="lazy" decoding="async" width={900} height={675}
                className="w-full aspect-[3/4] object-cover rounded-2xl" />
              <img src={`${IMG}/vendor-decor.webp`} alt="An outdoor event decorated with flowers and lights" loading="lazy" decoding="async" width={900} height={675}
                className="w-full aspect-[3/4] object-cover rounded-2xl mt-8" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gold text-[#1a1208] px-3 py-1 text-[13px] font-bold mb-md">
                <span className="material-symbols-outlined !text-[16px]" aria-hidden>storefront</span> Vendor marketplace
              </span>
              <h2 className="text-[28px] sm:text-[36px] font-extrabold tracking-[-0.03em] text-on-surface leading-tight">Find the people who make events happen</h2>
              <p className="text-on-surface-variant mt-sm text-[17px]">
                Photographers, caterers, decorators, venues, MCs and DJs, every vendor reviewed by our team. Message them on WhatsApp in one tap.
              </p>
              <div className="flex flex-col sm:flex-row gap-sm mt-lg">
                <Link to="/marketplace" className="btn-primary">Browse vendors</Link>
                <Link to="/signup?type=vendor" className="btn-outline">List your business</Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-margin pb-[72px] md:pb-[96px]">
        <div className="max-w-container-max mx-auto rounded-[28px] bg-[#5b3fd6] text-white overflow-hidden relative bg-[radial-gradient(ellipse_50%_90%_at_100%_0%,rgb(245_179_1/0.28),transparent_65%)]">
          <div className="grid md:grid-cols-[1fr_auto] gap-lg items-center px-lg py-xxl md:px-xxl md:py-[72px]">
            <div>
              <h2 className="text-[30px] sm:text-[44px] font-extrabold tracking-[-0.03em] leading-[1.05]">Ready to pack the house?</h2>
              <p className="text-white/85 mt-sm text-[17px] max-w-[36rem]">Create your event for free. You only pay a small fee when you sell.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-sm">
              <Link to="/create-event/basic-info" className="inline-flex items-center justify-center h-12 px-6 rounded-xl bg-gold text-[#1a1208] font-bold hover:bg-[#ffc42e]">
                Get started free
              </Link>
              <Link to="/contact" className="inline-flex items-center justify-center h-12 px-6 rounded-xl border border-white/30 text-white font-semibold hover:bg-white/10">
                Talk to us
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
