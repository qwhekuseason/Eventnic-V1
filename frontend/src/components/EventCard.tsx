import { useNavigate } from 'react-router-dom';
import { eventSold, type EventRecord } from '../contexts/EventsContext';
import { eventTypeIcon, eventTypeBlock } from '../utils/eventTypes';
import { isEventPast } from '../utils/eventDates';
import { priceLabel, formatEventDate, dateBadge } from '../utils/eventFormat';

/** Soft brand-adjacent gradients for events without a cover photo. Picked by title so it's stable. */
const COVER_GRADIENTS = [
  'from-[#7a3cff] to-[#120b26]',
  'from-[#ff3d9a] to-[#5b3fd6]',
  'from-[#1fb89a] to-[#120b26]',
  'from-[#ff6b4a] to-[#ff3d9a]',
  'from-[#5b3fd6] to-[#3de8ff]',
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
  const badge = dateBadge(event.date);
  const block = eventTypeBlock(event.category);

  return (
    <article
      onClick={() => navigate(`/event/${event.slug}`)}
      className={`group bg-surface rounded-3xl overflow-hidden border border-outline-variant cursor-pointer flex flex-col h-full p-2 card-hover ${ended ? 'opacity-75' : ''}`}
    >
      <div className="aspect-[16/10] relative overflow-hidden rounded-[20px] bg-surface-container">
        <EventCover event={event} className={`transition-transform duration-500 group-hover:scale-[1.04] ${ended ? 'grayscale' : ''}`} />
        {badge && (
          <span className={`${block} absolute top-2.5 left-2.5 w-14 rounded-2xl py-1.5 flex flex-col items-center leading-none shadow-md`}>
            <span className="font-display text-[22px] font-bold">{badge.day}</span>
            <span className="text-[11px] font-bold mt-1 tracking-wide">{badge.month}</span>
          </span>
        )}
        <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 bg-night/70 backdrop-blur text-white px-2.5 py-1 rounded-full text-[12px] font-semibold">
          <span className="material-symbols-outlined !text-[14px]">{eventTypeIcon(event.category)}</span>
          {ended ? 'Ended' : event.category || 'Event'}
        </span>
      </div>

      <div className="px-2.5 pt-3 pb-2 flex flex-col flex-grow gap-1">
        <h3 className="text-[16px] leading-snug font-bold text-on-surface line-clamp-2 group-hover:text-primary transition-colors">{event.title}</h3>
        <p className="text-[13px] text-on-surface-variant">{formatEventDate(event.date, event.time)}</p>
        <p className="text-[13px] text-on-surface-variant flex items-center gap-1 min-w-0">
          <span className="material-symbols-outlined !text-[16px] shrink-0">{event.locationType === 'online' ? 'videocam' : 'location_on'}</span>
          <span className="truncate">{event.locationType === 'online' ? 'Online event' : event.location || 'Venue to be announced'}</span>
        </p>

        <div className="mt-auto pt-3 flex items-center justify-between gap-2">
          <span className="font-display text-[15px] font-bold text-on-surface">{ended ? 'Sales ended' : priceLabel(event)}</span>
          {sold > 0 && (
            <span className="text-[12px] text-on-surface-variant flex items-center gap-1">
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
    <div className="bg-surface rounded-3xl overflow-hidden border border-outline-variant p-2">
      <div className="skeleton !rounded-[20px] aspect-[16/10]" />
      <div className="p-md space-y-2.5">
        <div className="skeleton h-3.5 w-24" />
        <div className="skeleton h-5 w-4/5" />
        <div className="skeleton h-3.5 w-1/2" />
        <div className="skeleton h-4 w-20 mt-4" />
      </div>
    </div>
  );
}
