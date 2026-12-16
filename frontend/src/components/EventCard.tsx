import { useNavigate } from 'react-router-dom';
import { eventSold, type EventRecord } from '../contexts/EventsContext';
import { eventTypeIcon } from '../utils/eventTypes';
import { isEventPast } from '../utils/eventDates';
import { priceLabel, formatEventDate } from '../utils/eventFormat';

/** Soft brand-adjacent gradients for events without a cover photo. Picked by title so it's stable. */
const COVER_GRADIENTS = [
  'from-violet-500 to-indigo-600',
  'from-fuchsia-500 to-violet-600',
  'from-sky-500 to-indigo-600',
  'from-emerald-500 to-teal-600',
  'from-amber-500 to-rose-500',
  'from-rose-500 to-fuchsia-600',
];

const pickGradient = (seed: string) => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COVER_GRADIENTS[h % COVER_GRADIENTS.length];
};

/** Cover image, or a designed placeholder (gradient + event-type icon) when there's no photo. */
export function EventCover({ event, className = '' }: { event: Pick<EventRecord, 'title' | 'coverImage' | 'category'>; className?: string }) {
  if (event.coverImage) {
    return <img src={event.coverImage} alt={event.title} loading="lazy" className={`w-full h-full object-cover ${className}`} />;
  }
  return (
    <div className={`w-full h-full bg-gradient-to-br ${pickGradient(event.title || '')} relative overflow-hidden ${className}`} aria-hidden>
      <div className="absolute inset-0 opacity-20 bg-[radial-gradient(circle_at_20%_20%,white_0,transparent_45%),radial-gradient(circle_at_80%_90%,white_0,transparent_40%)]" />
      <span className="material-symbols-outlined absolute -right-4 -bottom-6 text-white/25 !text-[140px] leading-none">
        {eventTypeIcon(event.category)}
      </span>
    </div>
  );
}

export default function EventCard({ event }: { event: EventRecord }) {
  const navigate = useNavigate();
  const ended = isEventPast(event);
  const sold = eventSold(event);

  return (
    <article
      onClick={() => navigate(`/event/${event.slug}`)}
      className={`group bg-surface rounded-2xl overflow-hidden border border-outline-variant cursor-pointer flex flex-col h-full card-hover ${ended ? 'opacity-75' : ''}`}
    >
      <div className="aspect-[16/9] relative overflow-hidden bg-surface-container">
        <EventCover event={event} className={`transition-transform duration-500 group-hover:scale-[1.03] ${ended ? 'grayscale' : ''}`} />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1 bg-surface/95 text-on-surface px-2.5 py-1 rounded-lg text-[12px] font-semibold shadow-sm">
          <span className="material-symbols-outlined !text-[14px] text-primary">{eventTypeIcon(event.category)}</span>
          {event.category || 'Event'}
        </span>
        {ended && (
          <span className="absolute top-3 right-3 bg-on-surface/80 text-surface px-2.5 py-1 rounded-lg text-[12px] font-semibold">Ended</span>
        )}
      </div>

      <div className="p-md flex flex-col flex-grow gap-1.5">
        <p className="text-[13px] font-semibold text-primary">{formatEventDate(event.date, event.time)}</p>
        <h3 className="text-[17px] leading-snug font-bold text-on-surface line-clamp-2 group-hover:text-primary transition-colors">{event.title}</h3>
        <p className="text-[14px] text-on-surface-variant flex items-center gap-1 min-w-0">
          <span className="material-symbols-outlined !text-[16px] shrink-0">{event.locationType === 'online' ? 'videocam' : 'location_on'}</span>
          <span className="truncate">{event.locationType === 'online' ? 'Online event' : event.location || 'Venue TBA'}</span>
        </p>

        <div className="mt-auto pt-3 flex items-center justify-between text-[13px]">
          <span className="font-semibold text-on-surface">{ended ? 'Sales ended' : priceLabel(event)}</span>
          {sold > 0 && (
            <span className="text-on-surface-variant flex items-center gap-1">
              <span className="material-symbols-outlined !text-[15px]">group</span>
              {sold.toLocaleString()} going
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

export function EventCardSkeleton() {
  return (
    <div className="bg-surface rounded-2xl overflow-hidden border border-outline-variant">
      <div className="skeleton !rounded-none aspect-[16/9]" />
      <div className="p-md space-y-2.5">
        <div className="skeleton h-3.5 w-24" />
        <div className="skeleton h-5 w-4/5" />
        <div className="skeleton h-3.5 w-1/2" />
        <div className="skeleton h-4 w-20 mt-4" />
      </div>
    </div>
  );
}
