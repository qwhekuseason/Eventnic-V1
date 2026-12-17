import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useEvents } from '../contexts/EventsContext';
import { createGoogleCalendarUrl, downloadICSFile } from '../utils/calendar';
import { EventCover } from '../components/EventCard';
import { formatEventDate, money } from '../utils/eventFormat';

interface SuccessState {
  eventId?: string;
  type?: 'ticket' | 'vote';
  ticketIds?: string[];
  orderNumber?: string;
  reference?: string;
  eventTitle?: string;
  tierName?: string;
  categoryName?: string;
  nomineeName?: string;
  quantity?: number;
  total?: number;
  eventDate?: string;
  eventLocation?: string;
}

export default function PaymentSuccessfulEventnic() {
  const { state } = useLocation() as { state: SuccessState | null };
  const { getEvent } = useEvents();
  const [calendarOpen, setCalendarOpen] = useState(false);

  const event = state?.eventId ? getEvent(state.eventId) : undefined;
  const isVote = state?.type === 'vote';
  const title = event?.title || state?.eventTitle || 'Your event';
  const qty = state?.quantity || 1;
  const ticketIds = state?.ticketIds || [];
  const calendarData = {
    title,
    date: event?.date || state?.eventDate,
    time: event?.time,
    location: event?.location || state?.eventLocation,
    description: `Your booking for ${title}. Reference: ${state?.orderNumber || state?.reference || ''}`,
  };

  // Opened directly (e.g. refresh) without order details
  if (!state) {
    return (
      <main className="pt-[140px] pb-xxl px-margin text-center min-h-[60vh]">
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Looking for your tickets?</h1>
        <p className="text-on-surface-variant mb-lg">Your tickets were emailed to you. You can also find them with your email or ticket ID.</p>
        <Link to="/ticket-lookup" className="btn-primary inline-flex">Find my tickets</Link>
      </main>
    );
  }

  return (
    <main className="pt-[104px] pb-xxl px-margin">
      <div className="max-w-[640px] mx-auto">
        <div className="text-center mb-xl">
          <span className="w-16 h-16 rounded-full bg-emerald-500/12 text-emerald-600 inline-flex items-center justify-center mb-md">
            <span className="material-symbols-outlined !text-[36px]" style={{ fontVariationSettings: '"FILL" 1' }}>check_circle</span>
          </span>
          <h1 className="text-[24px] sm:text-[28px] font-bold text-on-surface">
            {isVote ? 'Thanks for voting!' : "You're going!"}
          </h1>
          <p className="text-on-surface-variant mt-sm text-[16px]">
            {isVote
              ? `${qty} ${qty === 1 ? 'vote' : 'votes'} for ${state.nomineeName || 'your nominee'} ${qty === 1 ? 'has' : 'have'} been counted.`
              : `Your ${qty === 1 ? 'ticket is' : `${qty} tickets are`} confirmed and on the way to your inbox.`}
          </p>
        </div>

        <div className="bg-surface rounded-2xl border border-outline-variant shadow-lg overflow-hidden">
          <div className="flex gap-md p-lg border-b border-outline-variant">
            <div className="w-20 h-20 rounded-xl overflow-hidden bg-surface-container shrink-0">
              <EventCover event={{ title, coverImage: event?.coverImage || '', category: event?.category || '' }} />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-on-surface leading-snug line-clamp-2">{title}</p>
              <p className="text-[14px] text-on-surface-variant mt-1">{formatEventDate(calendarData.date, calendarData.time)}</p>
              {calendarData.location && <p className="text-[14px] text-on-surface-variant truncate">{calendarData.location}</p>}
            </div>
          </div>

          <dl className="p-lg space-y-2 text-[14px]">
            <div className="flex justify-between gap-md">
              <dt className="text-on-surface-variant">{isVote ? 'Category' : 'Ticket'}</dt>
              <dd className="text-on-surface font-medium text-right">{isVote ? state.categoryName : `${qty} × ${state.tierName || 'Ticket'}`}</dd>
            </div>
            {state.reference && (
              <div className="flex justify-between gap-md">
                <dt className="text-on-surface-variant">Reference</dt>
                <dd className="text-on-surface font-mono text-[13px] truncate">{state.orderNumber || state.reference}</dd>
              </div>
            )}
            <div className="flex justify-between gap-md pt-2 border-t border-outline-variant">
              <dt className="font-semibold text-on-surface">Total paid</dt>
              <dd className="font-bold text-on-surface">{money(state.total ?? 0)}</dd>
            </div>
          </dl>

          <div className="px-lg pb-lg flex flex-col sm:flex-row gap-sm">
            {!isVote && ticketIds.length > 0 && (
              <Link to={`/ticket-lookup?id=${ticketIds[0]}`} className="btn-primary flex-1">
                <span className="material-symbols-outlined !text-[20px]">qr_code_2</span>
                View {ticketIds.length > 1 ? 'tickets' : 'ticket'}
              </Link>
            )}
            {isVote && event && (
              <Link to={`/event/${event.slug}/vote`} className="btn-primary flex-1">Back to voting</Link>
            )}
            {!isVote && (
              <div className="relative flex-1">
                <button type="button" onClick={() => setCalendarOpen(!calendarOpen)} className="btn-outline w-full">
                  <span className="material-symbols-outlined !text-[20px]">calendar_add_on</span>
                  Add to calendar
                </button>
                {calendarOpen && (
                  <div className="absolute left-0 right-0 bottom-full mb-2 bg-surface rounded-xl shadow-xl border border-outline-variant p-1.5 z-30">
                    <button type="button" onClick={() => { window.open(createGoogleCalendarUrl(calendarData), '_blank'); setCalendarOpen(false); }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-surface-container text-[14px] text-on-surface">
                      Google Calendar
                    </button>
                    <button type="button" onClick={() => { downloadICSFile(calendarData); setCalendarOpen(false); }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-surface-container text-[14px] text-on-surface">
                      Apple / Outlook (.ics)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {!isVote && ticketIds.length > 1 && (
          <div className="mt-lg bg-surface rounded-2xl border border-outline-variant p-lg">
            <p className="font-semibold text-on-surface mb-sm">Your tickets</p>
            <ul className="divide-y divide-outline-variant">
              {ticketIds.map((id, i) => (
                <li key={id} className="py-2 flex items-center justify-between gap-md text-[14px]">
                  <span className="text-on-surface-variant">Ticket {i + 1} · <span className="font-mono text-[13px]">{id.slice(0, 10)}…</span></span>
                  <Link to={`/ticket-lookup?id=${id}`} className="text-primary font-semibold hover:underline">Open</Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-lg rounded-2xl bg-surface-container-low border border-outline-variant p-lg">
          <p className="font-semibold text-on-surface mb-sm">What happens next</p>
          <ul className="space-y-2 text-[14px] text-on-surface-variant">
            {isVote ? (
              <>
                <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px] text-primary">leaderboard</span>Results update live on the voting page.</li>
                <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px] text-primary">share</span>Share the voting link to rally more support.</li>
              </>
            ) : (
              <>
                <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px] text-primary">mail</span>Your tickets have been emailed to you — check your spam folder if you don't see them.</li>
                <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px] text-primary">qr_code_scanner</span>Show the QR code on your phone or a printout at the entrance.</li>
                <li className="flex gap-2"><span className="material-symbols-outlined !text-[18px] text-primary">search</span>Lost it? Use <Link to="/ticket-lookup" className="text-primary font-medium hover:underline">Find my tickets</Link> any time.</li>
              </>
            )}
          </ul>
        </div>

        <p className="text-center mt-xl">
          <Link to="/explore" className="text-[14px] font-medium text-on-surface-variant hover:text-on-surface">Discover more events →</Link>
        </p>
      </div>
    </main>
  );
}
