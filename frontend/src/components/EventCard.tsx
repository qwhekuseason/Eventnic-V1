import { useNavigate } from 'react-router-dom';
import { eventSold, type EventRecord } from '../contexts/EventsContext';
import { eventTypeIcon } from '../utils/eventTypes';
import { isEventPast } from '../utils/eventDates';
import { priceLabel, formatEventDate } from '../utils/eventFormat';

/** Soft brand-adjacent gradients for events without a cover photo. Picked by title so it's stable. */
/** Flat editorial tones for events without a photo: espresso, violet, clay, moss. */
const COVER_TONES = ['bg-[#24201c] text-[#f7f2e9]/25', 'bg-[#5b3fd6] text-white/25', 'bg-[#b9ad9e] text-[#24201c]/20', 'bg-[#4f5a43] text-[#f7f2e9]/25'];

const pickGradient = (seed: string) => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COVER_TONES[h % COVER_TONES.length];
};

/** Cover image, or a designed placeholder (gradient + event-type icon) when there's no photo. */
export function EventCover({ event, className = '' }: { event: Pick<EventRecord, 'title' | 'coverImage' | 'category'>; className?: string }) {
  if (event.coverImage) {
    return <img src={event.coverImage} alt={event.title} loading="lazy" className={`w-full h-full object-cover ${className}`} />;
  }
  return (
    <div className={`w-full h-full ${pickGradient(event.title || '')} relative overflow-hidden ${className}`} aria-hidden>
      <span className="material-symbols-outlined absolute -right-4 -bottom-6 !text-[160px] leading-none">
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
      className={`group cursor-pointer flex flex-col h-full ${ended ? 'opacity-75' : ''}`}
    >
      <div className="aspect-[4/3] relative overflow-hidden bg-surface-container">
        <EventCover event={event} className={`transition-transform duration-700 group-hover:scale-[1.04] ${ended ? 'grayscale' : ''}`} />
        <span className="absolute top-3 left-3 bg-background text-on-surface px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em]">
          {event.category || 'Event'}
        </span>
        {ended && (
          <span className="absolute top-3 right-3 bg-on-surface text-background px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em]">Ended</span>
        )}
      </div>

      <div className="pt-3 pb-3 flex flex-col flex-grow border-b border-outline-variant">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">{formatEventDate(event.date, event.time)}</p>
        <div className="mt-1 flex items-start justify-between gap-3">
          <h3 className="text-[18px] leading-tight font-bold tracking-[-0.02em] text-on-surface line-clamp-2">{event.title}</h3>
          <span className="material-symbols-outlined !text-[18px] text-primary mt-0.5 transition-transform group-hover:translate-x-1" aria-hidden>arrow_forward</span>
        </div>
        <p className="mt-1.5 text-[13px] text-on-surface-variant truncate">
          {event.locationType === 'online' ? 'Online' : event.location || 'Venue TBA'}
          <span className="mx-1.5" aria-hidden>·</span>
          <span className="text-on-surface font-semibold">{ended ? 'Sales ended' : priceLabel(event)}</span>
          {sold > 0 && !ended && <span className="text-on-surface-variant"> · {sold.toLocaleString()} going</span>}
        </p>
      </div>
    </article>
  );
}

export function EventCardSkeleton() {
  return (
    <div>
      <div className="skeleton aspect-[4/3]" />
      <div className="pt-3 space-y-2">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton h-5 w-4/5" />
        <div className="skeleton h-3 w-1/2" />
      </div>
    </div>
  );
}
