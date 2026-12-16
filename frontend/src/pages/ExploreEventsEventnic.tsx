import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import EventCard, { EventCardSkeleton } from '../components/EventCard';
import { motion } from 'framer-motion';
import { useEvents } from '../contexts/EventsContext';

import { eventTypeIcon } from '../utils/eventTypes';
import { isEventPast, byUpcomingDate } from '../utils/eventDates';

const FEATURED_CATEGORIES = ['Dinner', 'Wedding', 'Party', 'Concert', 'Conference', 'Awards Night', 'Workshop', 'Festival'];


export default function ExploreEventsEventnic() {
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
      <section className="relative pt-[120px] md:pt-[140px] pb-[56px] overflow-hidden hero-section">
        <div className="max-w-container-max mx-auto px-margin relative z-10">
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <p className="eyebrow mb-lg">Events in Ghana</p>
            <h1 className="display-lg text-on-surface mb-md">
              Explore Events
            </h1>
            <p className="font-body-lg text-[18px] text-on-surface-variant max-w-[640px] mb-xl">
              Discover conferences, festivals, workshops and more happening around the world.
            </p>
            <div className="max-w-[640px] bg-surface border border-on-surface/25 p-1.5 flex items-center transition-colors focus-within:border-on-surface">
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
                  aria-pressed={isSelected}
                  className={`shrink-0 flex items-center gap-xs px-md h-10 text-[13px] font-semibold border transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-on-surface text-background border-on-surface'
                      : 'bg-transparent text-on-surface border-outline-variant hover:border-on-surface'
                  }`}
                >
                  <span className={`material-symbols-outlined !text-[18px] ${isSelected ? 'text-background' : 'text-primary'}`} aria-hidden>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-lg gap-y-xl">
              {[0, 1, 2, 3, 4, 5].map((i) => <EventCardSkeleton key={i} />)}
            </div>
          ) : filtered.length === 0 ? (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }} 
              animate={{ opacity: 1, scale: 1 }} 
              className="text-center py-xxl text-secondary border-y border-outline-variant"
            >
                            <h2 className="text-[24px] font-bold tracking-[-0.02em] text-on-surface mb-sm">{matching.length ? 'No upcoming events' : 'No events found'}</h2>
              <p className="font-body-lg mb-lg max-w-[384px] mx-auto">We couldn't find any events matching your current filters. Try adjusting your search.</p>
              <button onClick={() => { setQuery(''); setCategory('All'); }} className="btn-outline w-fit mx-auto">
                Clear Filters
              </button>
            </motion.div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-lg gap-y-xl">
              {filtered.map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
