// @ts-nocheck
import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { useEvents, eventSold, eventCapacity } from '../contexts/EventsContext';
import { useEffect, useState } from 'react';
import { apiBaseUrl } from '../config/api';

const priceLabel = (e) => {
  if (!e.ticketTiers.length) return 'Free';
  const prices = e.ticketTiers.map((t) => Number(t.price)).filter((p) => p > 0);
  if (prices.length === 0) return 'Free';
  const min = Math.min(...prices);
  return e.ticketTiers.length > 1 ? `From GH₵ ${min.toLocaleString()}` : `GH₵ ${min.toLocaleString()}`;
};

export default function HomeEventnic() {
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  const { getPublishedEvents } = useEvents();
  const publishedEvents = getPublishedEvents();
  const trendingEvents = publishedEvents.slice(0, 3); // Get top 3 live events
  
  const taglines = ["events.", "ticket sales.", "live voting.", "guest RSVPs."];
  const [taglineIndex, setTaglineIndex] = useState(0);
  const [stats, setStats] = useState({ eventsHosted: null, votesCast: null, ticketsSold: null, globalReach: null });
  const [statsError, setStatsError] = useState<string | null>(null);

  useEffect(() => {
    const interval = setInterval(() => {
      setTaglineIndex((prev) => (prev + 1) % taglines.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [taglines.length]);

  useEffect(() => {
    let cancelled = false;
    const fetchStats = async () => {
      try {
        const url = `${apiBaseUrl}/api/stats`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch stats from ${url} (${res.status})`);
        const data = await res.json();
        if (!cancelled) setStats(data);
      } catch (err: any) {
        console.error('Error fetching stats', err);
        if (!cancelled) setStatsError(err.message || 'Error fetching statistics');
      }
    };
    fetchStats();
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="bg-background min-h-screen">
      {/* Hero Section */}
      <section className="relative pt-[120px] pb-[80px] md:pt-[160px] md:pb-[120px] overflow-hidden hero-section">
        {/* Clean Professional Background Elements */}
        <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 pointer-events-none">
          {/* Subtle grid or clean gradient rather than messy blobs */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/10 via-transparent to-transparent opacity-60"></div>
          <div className="absolute inset-0 bg-[url('/grid-pattern.svg')] bg-repeat opacity-5 mix-blend-overlay"></div>
        </div>

        <div className="max-w-container-max mx-auto px-margin relative z-10 text-center">
          <motion.div initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: "easeOut" }} className="max-w-4xl mx-auto">
            <Link to="/legal/affiliate-terms" className="inline-block border border-white/20 rounded-full px-4 py-1 text-sm mb-lg backdrop-blur-sm text-white bg-white/5 hover:bg-white/10 transition-colors">
              Share Eventnic with other organizers and earn rewards! 🚀
            </Link>
            
            <h1 className="font-display text-[36px] sm:text-[52px] md:text-[72px] leading-[1.1] text-white tracking-tight mb-md">
              Make Your Event Matter.
              <span className="block text-[26px] sm:text-[36px] md:text-[48px] mt-xs text-white/90">
                Run{' '}
                <span className="relative inline-block min-w-[6ch] text-left align-bottom">
                  <motion.span
                    key={taglineIndex}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ duration: 0.5 }}
                    className="inline-block text-primary"
                  >
                    {taglines[taglineIndex]}
                  </motion.span>
                </span>
              </span>
            </h1>
            <p className="font-body-lg text-[16px] sm:text-[18px] md:text-[20px] text-white/80 max-w-2xl mx-auto mb-xl">
              Ticketing, nominations, live voting and payouts — all in one place. Get paid before your event even ends.
            </p>
            
            {/* Search/Action Bar */}
            <div className="bg-white/10 border border-white/20 max-w-2xl mx-auto rounded-2xl sm:rounded-full p-2 flex flex-col sm:flex-row items-stretch sm:items-center shadow-2xl mb-xl backdrop-blur-md gap-2 sm:gap-0">
              <div className="flex items-center flex-1">
                <span className="material-symbols-outlined text-white/70 ml-md mr-sm">search</span>
                <input 
                  type="text" 
                  placeholder="Search live events near you..." 
                  className="flex-grow !bg-transparent border-none outline-none text-white placeholder-white/70 font-body-md"
                  onKeyDown={(e) => {
                    if(e.key === 'Enter') navigate('/explore');
                  }}
                />
              </div>
              <button 
                onClick={() => navigate('/create-event/basic-info')}
                className="bg-primary hover:bg-tertiary text-white px-xl py-sm rounded-full font-bold font-label-md shadow-lg hover:scale-105 active:scale-95 transition-all whitespace-nowrap w-full sm:w-auto text-center"
              >
                Create Your Event — Free
              </button>
            </div>
            
            <div className="flex flex-wrap items-center justify-center gap-lg text-white/60 font-body-sm">
              <div className="flex items-center gap-xs"><span className="material-symbols-outlined text-tertiary text-[20px]">check_circle</span> 0% Setup Fees</div>
              <div className="flex items-center gap-xs"><span className="material-symbols-outlined text-tertiary text-[20px]">check_circle</span> Next-Day Payouts</div>
              <div className="flex items-center gap-xs"><span className="material-symbols-outlined text-tertiary text-[20px]">check_circle</span> 24/7 Support</div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Statistics Section */}
      <section className="py-[80px] bg-surface border-b border-outline-variant relative z-20">
        <div className="max-w-container-max mx-auto px-margin">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-lg text-center">
            <motion.div initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.1 }}>
              <h3 className="text-[48px] md:text-[64px] font-display text-gradient-premium leading-none mb-sm">{stats.eventsHosted !== null ? stats.eventsHosted.toLocaleString() : '2,500+'}</h3>
              <p className="text-on-surface font-body-md font-medium">Events Hosted</p>
            </motion.div>
            <motion.div initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.2 }}>
              <h3 className="text-[48px] md:text-[64px] font-display text-gradient-premium leading-none mb-sm">{stats.votesCast !== null ? stats.votesCast.toLocaleString() : '500K+'}</h3>
              <p className="text-on-surface font-body-md font-medium">Votes Cast</p>
            </motion.div>
            <motion.div initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.3 }}>
              <h3 className="text-[48px] md:text-[64px] font-display text-gradient-premium leading-none mb-sm">{stats.ticketsSold !== null ? stats.ticketsSold.toLocaleString() : '100K+'}</h3>
              <p className="text-on-surface font-body-md font-medium">Tickets Sold</p>
            </motion.div>
            <motion.div initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.4 }}>
              <h3 className="text-[48px] md:text-[64px] font-display text-gradient-premium leading-none mb-sm">{stats.globalReach !== null ? (stats.globalReach > 0 ? `${stats.globalReach}+` : stats.globalReach) : '1M+'}</h3>
              <p className="text-on-surface font-body-md font-medium">Global Reach</p>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Advanced Features Section */}
      <section className="py-[120px] bg-surface border-b border-outline-variant relative z-20">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="text-center mb-xxl">
            <h2 className="font-display text-[28px] sm:text-[36px] md:text-[40px] text-on-surface leading-tight mb-md">Everything you need. <br className="hidden sm:block"/> <span className="text-gradient-premium">Nothing you don't.</span></h2>
            <p className="text-secondary font-body-lg max-w-2xl mx-auto">
              Eventnic comes packed with advanced features built specifically for modern event organizers. Automate the tedious parts and focus on the experience.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-xl">
            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_nominations_bg.png" alt="Nominations Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-primary group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">stars</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Nominations</h3>
                <p className="text-secondary font-body-md">Stop chasing entrants. Collect, review, and publish nominees automatically without the messy manual follow-up.</p>
              </div>
            </div>

            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_voting_bg.png" alt="Live Voting Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">how_to_vote</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Live Voting</h3>
                <p className="text-secondary font-body-md">Turn your audience into active participants. Run secure online and USSD voting with live results they can trust.</p>
              </div>
            </div>

            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_ticketing_bg.png" alt="Ticketing Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">local_activity</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Ticketing</h3>
                <p className="text-secondary font-body-md">Sell out faster with zero friction. Manage ticket types and keep registrations moving from launch to check-in.</p>
              </div>
            </div>

            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_rsvp_bg.png" alt="Guest RSVP Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-blue-500/10 text-blue-600 flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-blue-500 group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">rsvp</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Guest RSVP</h3>
                <p className="text-secondary font-body-md">Know exactly who's coming. Track confirmations and send automated reminders so you never have to chase attendees again.</p>
              </div>
            </div>

            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_marketplace_bg.png" alt="Marketplace Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-fuchsia-500/10 text-fuchsia-600 flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-fuchsia-500 group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">storefront</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Marketplace</h3>
                <p className="text-secondary font-body-md">Find the perfect partners instantly. Connect with top venues and vendors to speed up your event planning decisions.</p>
              </div>
            </div>

            <div className="p-xl rounded-[24px] bg-surface border border-outline-variant card-hover group relative overflow-hidden">
              <div className="absolute inset-0 z-0">
                <img src="/images/home_analytics_bg.png" alt="Analytics Background" className="w-full h-full object-cover opacity-[0.03] group-hover:opacity-[0.15] transition-opacity duration-500 mix-blend-luminosity" />
              </div>
              <div className="relative z-10">
                <div className="w-14 h-14 rounded-2xl bg-cyan-500/10 text-cyan-600 flex items-center justify-center mb-lg group-hover:scale-110 group-hover:bg-cyan-500 group-hover:text-white transition-all backdrop-blur-md">
                  <span className="material-symbols-outlined text-[28px]">monitoring</span>
                </div>
                <h3 className="font-headline-sm font-bold text-on-surface mb-sm">Deep Analytics</h3>
                <p className="text-secondary font-body-md">See what's actually working. Track page views, conversion rates, and revenue in real-time to maximize your ROI.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Featured Events Grid */}
      <section className="py-[120px] relative z-20 bg-background">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end mb-xl gap-md">
            <div>
              <h2 className="font-display text-[28px] sm:text-[36px] md:text-[40px] text-on-surface leading-tight">Trending Live Events</h2>
              <p className="text-secondary font-body-lg mt-xs">Discover what's happening around you.</p>
            </div>
            <Link to="/explore" className="flex items-center gap-xs text-primary font-bold hover:gap-sm transition-all shrink-0">
              View All <span className="material-symbols-outlined">arrow_forward</span>
            </Link>
          </div>

          {trendingEvents.length === 0 ? (
            <div className="text-center py-xxl text-secondary bg-surface rounded-2xl border border-outline-variant">
              <span className="material-symbols-outlined text-[48px] mb-sm block">event_busy</span>
              <p className="font-headline-sm">No live events yet.</p>
              <p className="font-body-md mt-xs">Be the first to create one!</p>
              <button onClick={() => navigate('/create-event/basic-info')} className="mt-md bg-primary text-white px-lg py-sm rounded-full font-bold">Create Event</button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-xl">
              {trendingEvents.map((event, i) => (
                <motion.div 
                  key={event.id}
                  initial={{ opacity: 0, y: 30 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.5, delay: i * 0.1 }}
                  onClick={() => navigate(`/event/${event.slug}`)}
                  className="card-hover group bg-surface rounded-[24px] overflow-hidden border border-outline-variant cursor-pointer"
                >
                  <div className="h-[240px] relative overflow-hidden bg-surface-variant">
                    {event.coverImage ? (
                      <img src={event.coverImage} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700" alt={event.title} />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-surface-container-high group-hover:scale-110 transition-transform duration-700">
                        <span className="material-symbols-outlined text-[48px] text-outline">image</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
                    
                    <div className="absolute top-4 left-4 bg-black/60 text-white px-sm py-xs rounded-lg font-bold text-sm backdrop-blur-md">
                      {event.date || 'TBA'}
                    </div>
                    <div className="absolute top-4 right-4 bg-surface text-on-surface px-sm py-xs rounded-full font-bold text-sm shadow-md">
                      {priceLabel(event)}
                    </div>
                  </div>
                  <div className="p-lg">
                    <div className="flex items-center gap-xs text-primary font-label-sm uppercase tracking-wider mb-sm">
                      <span className="material-symbols-outlined text-[16px]">category</span> {event.category || 'Event'}
                    </div>
                    <h3 className="font-headline-sm font-bold text-on-surface mb-xs group-hover:text-primary transition-colors">{event.title}</h3>
                    <p className="text-secondary font-body-sm flex items-center gap-xs">
                      <span className="material-symbols-outlined text-[16px]">location_on</span> {event.location || 'TBA'}
                    </p>
                    
                    {/* Event Stats row */}
                    <div className="mt-md pt-md border-t border-outline-variant flex items-center justify-between text-secondary">
                      <div className="flex items-center gap-xs text-xs font-medium">
                        <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold">
                          {event.organizerName ? event.organizerName.charAt(0).toUpperCase() : 'O'}
                        </span>
                        <span>{event.organizerName || 'Organizer'}</span>
                      </div>
                      {event.ticketTiers.length > 0 && (
                        <div className="text-xs font-medium flex items-center gap-xs">
                          <span className="material-symbols-outlined text-[14px]">group</span>
                          {eventSold(event).toLocaleString()} attending
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-[120px] px-margin bg-background">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="max-w-container-max mx-auto rounded-[40px] hero-section p-xl md:p-[100px] text-center relative overflow-hidden shadow-2xl border border-white/5"
        >
          {/* Subtle accent rather than loud blurry circles */}
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary via-tertiary to-primary"></div>
          
          <div className="relative z-10 max-w-3xl mx-auto">
            <p className="text-tertiary font-label-md uppercase tracking-widest mb-md">Fast. Secure. Seamless.</p>
            <h2 className="font-display text-[32px] sm:text-[40px] md:text-[48px] text-white mb-lg leading-tight">Ready to pack the house?</h2>
            <p className="text-white/80 font-body-lg mb-xl">
              Don't leave your event's success to chance. Upgrade to the platform built to help you sell out, stand out, and get paid faster.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-md">
              <button onClick={() => navigate('/create-event/basic-info')} className="bg-surface text-primary font-bold font-headline-sm px-[40px] py-[16px] rounded-full shadow-xl hover:scale-105 active:scale-95 transition-all w-full sm:w-auto glow-primary">
                Start Free
              </button>
              <button onClick={() => navigate('/contact')} className="bg-transparent text-white font-bold font-headline-sm px-[40px] py-[16px] rounded-full hover:bg-white/10 transition-all w-full sm:w-auto border border-white/30">
                Talk to Our Team
              </button>
            </div>
          </div>
        </motion.div>
      </section>
    </main>
  );
}
