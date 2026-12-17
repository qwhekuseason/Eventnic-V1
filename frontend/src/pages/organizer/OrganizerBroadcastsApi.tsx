import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { useEvents } from '../../contexts/EventsContext';
import { errorMessage } from '../../lib/api';
import { siteApi } from '../../lib/platformApi';
import { confirmAction } from '../../utils/confirmAction';

type Audience = 'attendees' | 'voters' | 'all';
type Sent = Awaited<ReturnType<typeof siteApi.broadcasts>>[number];

const AUDIENCE: Record<Audience, string> = { attendees: 'Ticket holders', voters: 'Voters', all: 'Ticket holders and voters' };

/** Email updates to an event's ticket holders and voters (API mode). Each person gets their own copy. */
export default function OrganizerBroadcastsApi() {
  const { user } = useAuth();
  const { getEventsByOrganizer, eventsLoaded } = useEvents();
  const myEvents = getEventsByOrganizer(user?.email || '').filter((e) => e.status === 'published');
  const [picked, setPicked] = useState('');
  const eventId = myEvents.some((e) => e.id === picked) ? picked : myEvents[0]?.id ?? '';
  const event = myEvents.find((e) => e.id === eventId);

  const [audience, setAudience] = useState<Audience>('attendees');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<{ eventId: string; rows: Sent[] } | null>(null);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    siteApi.broadcasts(eventId)
      .then((rows) => { if (!cancelled) setHistory({ eventId, rows }); })
      .catch(() => { if (!cancelled) setHistory({ eventId, rows: [] }); });
    return () => { cancelled = true; };
  }, [eventId]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (subject.trim().length < 3) { setError('Add a subject.'); return; }
    if (message.trim().length < 10) { setError('Write at least 10 characters.'); return; }
    const ok = await confirmAction({
      title: `Email ${AUDIENCE[audience].toLowerCase()} of ${event?.title}?`,
      description: 'Everyone gets their own copy. You can send up to 5 messages per event a day.',
      confirmLabel: 'Send email',
    });
    if (!ok) return;
    setSending(true);
    try {
      const res = await siteApi.sendBroadcast(eventId, { subject: subject.trim(), message: message.trim(), audience });
      toast.success(`Sending to ${res.recipientCount} ${res.recipientCount === 1 ? 'person' : 'people'}.`);
      setSubject('');
      setMessage('');
      setHistory({ eventId, rows: await siteApi.broadcasts(eventId).catch(() => history?.rows ?? []) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const field = 'w-full px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const rows = history?.eventId === eventId ? history.rows : null;

  return (
    <main className="pt-lg md:pt-xl pb-xxl px-margin">
      <div className="max-w-container-max mx-auto">
        <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight">Messages</h1>
        <p className="text-secondary mt-1 mb-xl max-w-[60ch]">Email your ticket holders and voters about changes, reminders and results.</p>

        {!eventsLoaded ? (
          <div className="h-40 rounded-2xl bg-surface-container animate-pulse" aria-busy="true" />
        ) : myEvents.length === 0 ? (
          <div className="bg-surface border border-outline-variant rounded-2xl p-xl text-center text-on-surface-variant">
            You can message people once one of your events is published.
          </div>
        ) : (
          <div className="grid lg:grid-cols-[1.2fr_1fr] gap-xl items-start">
            <form onSubmit={send} className="bg-surface border border-outline-variant rounded-2xl p-lg space-y-md" noValidate>
              <div>
                <label htmlFor="bc-event" className="block text-sm font-semibold text-on-surface mb-xs">Event</label>
                <select id="bc-event" value={eventId} onChange={(e) => setPicked(e.target.value)} className={`${field} h-11`}>
                  {myEvents.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </select>
              </div>
              <fieldset>
                <legend className="block text-sm font-semibold text-on-surface mb-xs">Send to</legend>
                <div className="flex flex-wrap gap-sm">
                  {(Object.keys(AUDIENCE) as Audience[]).filter((a) => a === 'attendees' || event?.votingEnabled).map((a) => (
                    <label key={a} className={`px-md h-10 inline-flex items-center gap-xs rounded-xl border text-sm font-semibold cursor-pointer ${audience === a ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface'}`}>
                      <input type="radio" name="audience" value={a} checked={audience === a} onChange={() => setAudience(a)} className="sr-only" />
                      {AUDIENCE[a]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <label htmlFor="bc-subject" className="block text-sm font-semibold text-on-surface mb-xs">Subject</label>
                <input id="bc-subject" value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} placeholder="Doors open at 6pm" className={`${field} h-11`} />
              </div>
              <div>
                <label htmlFor="bc-message" className="block text-sm font-semibold text-on-surface mb-xs">Message</label>
                <textarea id="bc-message" value={message} maxLength={5000} rows={7} onChange={(e) => setMessage(e.target.value)}
                  placeholder="Hi everyone, a quick update about the event…" className={`${field} py-sm`} />
                <p className="text-xs text-secondary mt-xs">Plain text. It arrives from Eventnic with your event's name.</p>
              </div>
              {error && <p role="alert" className="text-sm text-error">{error}</p>}
              <button type="submit" disabled={sending} className="w-full h-11 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">
                {sending ? 'Sending…' : 'Send email'}
              </button>
            </form>

            <section className="bg-surface border border-outline-variant rounded-2xl p-lg">
              <h2 className="text-[16px] font-bold text-on-surface mb-md">Sent for this event</h2>
              {rows === null ? (
                <div className="h-24 rounded-xl bg-surface-container animate-pulse" aria-busy="true" />
              ) : rows.length === 0 ? (
                <p className="text-sm text-secondary">Nothing sent yet.</p>
              ) : (
                <ul className="divide-y divide-outline-variant">
                  {rows.map((b) => (
                    <li key={b.id} className="py-sm">
                      <p className="font-semibold text-on-surface text-sm">{b.subject}</p>
                      <p className="text-xs text-secondary">
                        {new Date(b.sentAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {b.recipientCount} {b.recipientCount === 1 ? 'person' : 'people'}{b.sentBy ? ` · by ${b.sentBy}` : ''}
                      </p>
                      <p className="text-sm text-on-surface-variant mt-1 line-clamp-2 whitespace-pre-line">{b.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
