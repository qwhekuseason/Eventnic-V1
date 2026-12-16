import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import EventCard, { EventCardSkeleton } from '../components/EventCard';
import { motion, useReducedMotion } from 'framer-motion';
import { useEvents } from '../contexts/EventsContext';

import { eventTypeIcon } from '../utils/eventTypes';
import { isEventPast, byUpcomingDate } from '../utils/eventDates';

const FEATURED_CATEGORIES = ['Dinner', 'Wedding', 'Party', 'Concert', 'Conference', 'Awards Night', 'Workshop', 'Festival'];


export default function ExploreEventsEventnic() {
  const reduce = useReducedMotion();
  const { getPublishedEvents, eventsLoaded } = useEvents();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [category, setCategory] = useState(() => searchParams.get('category') || 'All'); // homepage tiles link here with ?category=
  const [showPast, setShowPast] = useState(false);

  const all = getPublishedEvents();
  const usedCategories = Array.from(new Set(all.map((e) => (e.category || '').trim()).filter(Boolean)));
  const CATEGORIES = ['All', ...FEATURED_CATEGORIES, ...usedCategories.filter((c) => !FEATURED_CATEGORIES.some((f) => f.toLowerCase() === c.toLowerCase()))];
  const matching = all.filter((e) => {
    const matchesCat = category === 'All' || (e.category || '').toLowerCase() === category.toLowerCase();
    const q = query.trim().toLowerCase();
    const matchesQuery = !q || [e.title, e.location, e.category].some((f) => (f || '').toLowerCase().includes(q));
    return matchesCat && matchesQuery;
  });
  const upcoming = matching.filter((e) => !isEventPast(e)).sort(byUpcomingDate);
  const past = matching.filter(isEventPast).sort((a, b) => byUpcomingDate(b, a));
  const filtered = showPast ? [...upcoming, ...past] : upcoming;

  return (
    <main className="bg-background min-h-screen">
      {/* Hero Banner */}
      <section className="relative pt-[160px] pb-[80px] overflow-hidden hero-section">
        <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 pointer-events-none">
          <div className="absolute -top-[20%] -right-[10%] w-[600px] h-[600px] rounded-full bg-tertiary/10 blur-[120px]" />
          <div className="absolute bottom-0 -left-[10%] w-[500px] h-[500px] rounded-full bg-primary/10 blur-[100px]" />
        </div>
        <div className="max-w-container-max mx-auto px-margin relative z-10 text-center">
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <h1 className="font-display text-[48px] md:text-[64px] leading-[1.1] text-on-surface tracking-tight mb-md">
              Explore <span className="text-primary">Events</span>
            </h1>
            <p className="font-body-lg text-[18px] text-on-surface-variant max-w-[640px] mx-auto mb-xl">
              Discover conferences, festivals, workshops and more happening around the world.
            </p>
            <div className="glass-panel-dark max-w-[640px] mx-auto rounded-full p-2 flex items-center shadow-lg transition-all focus-within:ring-2 focus-within:ring-primary/30">
              <span className="material-symbols-outlined text-on-surface-variant ml-md mr-sm">search</span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search events by name, location, or category..."
                className="flex-grow !bg-transparent border-none outline-none !text-on-surface placeholder-on-surface-variant font-body-md py-sm"
              />
              {query && (
                <button onClick={() => setQuery('')} className="text-on-surface-variant hover:text-on-surface mr-md flex items-center">
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              )}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Filters + Grid */}
      <section className="py-xxl">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="flex gap-sm mb-xl overflow-x-auto pb-xs -mx-margin px-margin md:mx-0 md:px-0 md:flex-wrap scrollbar-none">
            {CATEGORIES.map((cat) => {
              const iconKey = cat.toLowerCase();
              const isSelected = category === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`shrink-0 flex items-center gap-xs px-lg py-sm rounded-full font-label-md transition-all shadow-sm whitespace-nowrap ${
                    isSelected
                      ? 'bg-primary text-on-primary shadow-md scale-105'
                      : 'bg-surface-container-low text-secondary border border-outline-variant hover:bg-surface-container-high hover:text-on-surface hover:shadow'
                  }`}
                >
                  <span className={`material-symbols-outlined text-[18px] ${isSelected ? 'text-white' : 'text-primary'}`}>
                    {eventTypeIcon(iconKey)}
                  </span>
                  {cat}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between mb-xl pb-sm border-b border-outline-variant">
            <p className="text-secondary font-body-md">
              Showing <span className="text-on-surface font-bold">{filtered.length}</span> {showPast ? '' : 'upcoming '}event{filtered.length === 1 ? '' : 's'}
            </p>
            {past.length > 0 && (
              <button onClick={() => setShowPast((v) => !v)} className="text-primary font-label-md font-bold hover:underline">
                {showPast ? 'Hide past events' : `Show ${past.length} past event${past.length === 1 ? '' : 's'}`}
              </button>
            )}
          </div>

          {!eventsLoaded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {[0, 1, 2, 3, 4, 5].map((i) => <EventCardSkeleton key={i} />)}
            </div>
          ) : filtered.length === 0 ? (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }} 
              animate={{ opacity: 1, scale: 1 }} 
              className="text-center py-xxl text-secondary bg-surface rounded-3xl border border-outline-variant max-w-2xl mx-auto shadow-sm"
            >
              <div className="w-24 h-24 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-lg">
                <span className="material-symbols-outlined text-[48px] text-primary">event_busy</span>
              </div>
              <h2 className="font-display text-[32px] text-on-surface mb-sm">{matching.length ? 'No upcoming events' : 'No events found'}</h2>
              <p className="font-body-lg mb-lg max-w-[384px] mx-auto">We couldn't find any events matching your current filters. Try adjusting your search.</p>
              <button onClick={() => { setQuery(''); setCategory('All'); }} className="btn-outline w-fit mx-auto rounded-full">
                Clear Filters
              </button>
            </motion.div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {filtered.map((event, i) => (
                <motion.div key={event.id} initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: Math.min(i, 8) * 0.06, ease: 'easeOut' }}>
                  <EventCard event={event} />
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
