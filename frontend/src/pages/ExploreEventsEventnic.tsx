import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import EventCard, { EventCardSkeleton } from '../components/EventCard';
import { motion, useReducedMotion } from 'framer-motion';
import { useEvents } from '../contexts/EventsContext';

import { eventTypeIcon, eventTypeBlock } from '../utils/eventTypes';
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
      <section className="relative pt-[128px] pb-[64px] md:pt-[150px] md:pb-[80px] overflow-hidden hero-section">
        <div className="max-w-container-max mx-auto px-margin relative z-10">
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <h1 className="font-display text-[32px] md:text-[52px] font-extrabold leading-[1.05] text-on-surface tracking-[-0.03em] mb-md max-w-[16ch]">
              Find your next night out
            </h1>
            <p className="text-[17px] text-on-surface-variant max-w-[36rem] mb-xl">
              Concerts, award nights, conferences and parties across Ghana. Buy tickets and vote with Mobile Money or card.
            </p>
            <div className="glass-panel-dark max-w-[640px] rounded-full p-2 flex items-center shadow-lg transition-all focus-within:ring-2 focus-within:ring-primary/30">
              <span className="material-symbols-outlined text-on-surface-variant ml-md mr-sm">search</span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by event, place or type"
                className="flex-grow !bg-transparent border-none outline-none !text-on-surface placeholder-on-surface-variant font-body-md py-sm"
              />
              {query && (
                <button onClick={() => setQuery('')} aria-label="Clear search" className="text-on-surface-variant hover:text-on-surface mr-md flex items-center">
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
                  aria-pressed={isSelected}
                  className={`shrink-0 flex items-center gap-xs px-4 min-h-10 rounded-full font-label-md whitespace-nowrap border ${
                    isSelected
                      ? `${cat === 'All' ? 'bg-night text-white' : eventTypeBlock(cat)} border-transparent`
                      : 'bg-surface text-on-surface-variant border-outline-variant hover:text-on-surface hover:border-outline'
                  }`}
                >
                  <span className={`material-symbols-outlined text-[18px] ${isSelected ? '' : 'text-primary'}`}>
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
              <h2 className="font-display text-[22px] font-bold text-on-surface mb-sm">{all.length === 0 ? 'No events published yet' : matching.length ? 'No upcoming events here' : 'Nothing matches that search'}</h2>
              <p className="font-body-lg mb-lg max-w-[384px] mx-auto">{all.length === 0 ? 'New events show up here as soon as organizers publish them.' : 'Try another type of event or a different search.'}</p>
              {all.length > 0 && (
                <button onClick={() => { setQuery(''); setCategory('All'); }} className="btn-outline w-fit mx-auto">
                  Clear filters
                </button>
              )}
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
