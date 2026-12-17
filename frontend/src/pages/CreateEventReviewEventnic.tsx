import { useState } from 'react';
import { ApiError } from '../lib/api';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';
import { useEvents } from '../contexts/EventsContext';

export default function CreateEventReviewEventnic() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { draft, createEvent, resetDraft } = useEvents();
  const [agreed, setAgreed] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);

  const handleBack = () => navigate('/create-event/schedule');

  const handlePublish = async () => {
    if (!draft.title.trim()) {
      toast.error('Your event needs a title. Go back to Basic Info to add one.');
      return;
    }
    if (draft.votingEnabled && !draft.votingEndDate) {
      toast.error('Please add a voting end date before submitting this event.');
      return;
    }
    if (draft.votingEnabled && !(Number(draft.votePrice) > 0)) {
      toast.error('Set a price per vote in Basic Info. Votes on Eventnic are always paid.');
      return;
    }
    if (draft.ussdCode && !/^[A-Z0-9]{3,8}$/.test(draft.ussdCode)) {
      toast.error('The USSD event code needs 3 to 8 letters or digits.');
      return;
    }
    if (!agreed) {
      toast.error('Please confirm the information is accurate before publishing.');
      return;
    }

    try {
      setIsPublishing(true);
      await createEvent(draft, 'pending', user?.email || 'unknown', user?.name || 'Organizer', Number(draft.votePrice) || user?.votePrice || 0);
      resetDraft();
      toast.success('Event submitted! It will go live once an admin approves it.');
      navigate('/dashboard');
    } catch (error) {
      console.error('Failed to submit event:', error);
      toast.error(error instanceof ApiError ? error.message : 'Unable to submit event. Please try again or check your network.');
    } finally {
      setIsPublishing(false);
    }
  };

  const steps = ['Basic Info', 'Tickets', 'Schedule', 'Review'];

  return (
    <main className="flex-grow pt-lg md:pt-xl pb-xxl">
      <section className="max-w-4xl mx-auto px-margin">
        <div className="flex items-center justify-between mb-xxl relative">
          <div className="absolute top-1/2 left-0 w-full h-[2px] bg-outline-variant -translate-y-1/2 z-0"></div>
          <div className="absolute top-1/2 left-0 w-full h-[2px] bg-primary -translate-y-1/2 z-0"></div>
          {steps.map((label, i) => (
            <div key={label} className="relative z-10 flex flex-col items-center gap-sm">
              <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold ${i === 3 ? 'bg-primary ring-4 ring-primary-fixed border-2 border-on-primary text-on-primary' : 'bg-primary text-on-primary'}`}>
                {i === 3 ? '4' : <span className="material-symbols-outlined !text-[20px]" style={{ fontVariationSettings: '"FILL" 1' }}>check</span>}
              </div>
              <span className={`font-label-sm ${i === 3 ? 'text-primary font-bold' : 'text-secondary'}`}>{label}</span>
            </div>
          ))}
        </div>

        <div className="mb-xl">
          <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface mb-sm">Review Your Event</h1>
          <p className="font-body-md text-body-md text-on-surface-variant">Check all details before submitting. Your event goes live once an admin approves it.</p>
        </div>

        <div className="space-y-lg mb-xxl">
          {/* Basic info */}
          <div className="bg-surface border border-outline-variant rounded-xl p-lg">
            <div className="flex justify-between items-start mb-md">
              <h2 className="font-headline-sm text-headline-sm flex items-center gap-sm"><span className="material-symbols-outlined text-primary">info</span> Basic Info</h2>
              <button onClick={() => navigate('/create-event/basic-info')} className="text-primary hover:bg-primary-fixed px-md py-sm rounded-lg transition-all flex items-center gap-xs font-label-md"><span className="material-symbols-outlined !text-[18px]">edit</span> Edit</button>
            </div>
            <div className="flex flex-col md:flex-row gap-lg">
              <div className="w-full md:w-1/3 aspect-video rounded-lg bg-surface-container-high overflow-hidden flex items-center justify-center">
                {draft.coverImage ? <img className="w-full h-full object-cover" src={draft.coverImage} alt="Cover" /> : <span className="material-symbols-outlined text-[40px] text-outline">image</span>}
              </div>
              <div className="flex-1 space-y-md">
                <div>
                  <label className="block font-label-sm text-on-surface-variant uppercase tracking-wider mb-xs">Event Title</label>
                  <p className="font-headline-sm text-headline-sm">{draft.title || <span className="text-error">Untitled (required)</span>}</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                  <div>
                    <label className="block font-label-sm text-on-surface-variant uppercase tracking-wider mb-xs">Category</label>
                    <span className="inline-flex items-center px-md py-xs bg-secondary-fixed text-on-secondary-fixed font-label-sm rounded-full capitalize">{draft.category || '—'}</span>
                  </div>
                  <div>
                    <label className="block font-label-sm text-on-surface-variant uppercase tracking-wider mb-xs">Date &amp; Location</label>
                    <p className="font-body-md text-body-md flex items-center gap-xs"><span className="material-symbols-outlined !text-[18px] text-primary">location_on</span>{[draft.date, draft.location].filter(Boolean).join(' • ') || '—'}</p>
                  </div>
                </div>
                {draft.description && (
                  <div>
                    <label className="block font-label-sm text-on-surface-variant uppercase tracking-wider mb-xs">Description</label>
                    <p className="font-body-sm text-body-sm text-on-surface-variant line-clamp-3">{draft.description}</p>
                  </div>
                )}
                {draft.speakers.length > 0 && (
                  <div>
                    <label className="block font-label-sm text-on-surface-variant uppercase tracking-wider mb-xs">Speakers</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
                      {draft.speakers.map((s) => (
                        <div key={s.id} className="flex items-center gap-md bg-surface-container rounded-xl p-md">
                          <div className="w-16 h-16 rounded-full overflow-hidden bg-surface-container-high flex items-center justify-center">
                            {s.imageUrl ? <img className="w-full h-full object-cover" src={s.imageUrl} alt={s.name || 'Speaker'} /> : <span className="material-symbols-outlined text-primary">person</span>}
                          </div>
                          <div>
                            <p className="font-body-md font-semibold text-on-surface">{s.name || 'Unnamed speaker'}</p>
                            <p className="text-secondary text-sm">{s.title || 'Title not set'}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Tickets */}
          <div className="bg-surface border border-outline-variant rounded-xl p-lg">
            <div className="flex justify-between items-start mb-md">
              <h2 className="font-headline-sm text-headline-sm flex items-center gap-sm"><span className="material-symbols-outlined text-primary">confirmation_number</span> Ticket Tiers</h2>
              <button onClick={() => navigate('/create-event/tickets')} className="text-primary hover:bg-primary-fixed px-md py-sm rounded-lg transition-all flex items-center gap-xs font-label-md"><span className="material-symbols-outlined !text-[18px]">edit</span> Edit</button>
            </div>
            {draft.ticketTiers.length === 0 ? (
              <p className="text-on-surface-variant font-body-sm">No paid tiers — free / RSVP-only event.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b border-outline-variant">
                      <th className="text-left font-label-md text-on-surface-variant py-md px-sm">Tier Name</th>
                      <th className="text-left font-label-md text-on-surface-variant py-md px-sm">Admits</th>
                      <th className="text-left font-label-md text-on-surface-variant py-md px-sm">Price</th>
                      <th className="text-left font-label-md text-on-surface-variant py-md px-sm">Quantity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant">
                    {draft.ticketTiers.map((t) => (
                      <tr key={t.id}>
                        <td className="py-md px-sm font-body-md">{t.name || '—'}</td>
                        <td className="py-md px-sm font-body-md">{t.admitsCount || 1} {(t.admitsCount || 1) === 1 ? 'Person' : 'People'}</td>
                        <td className="py-md px-sm font-body-md">GH₵ {Number(t.price).toFixed(2)}</td>
                        <td className="py-md px-sm font-body-md">{t.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {draft.ticketTiers.length > 0 && (
              <div className="mt-md pt-md border-t border-outline-variant/60 flex flex-wrap items-center justify-between gap-sm text-xs">
                <span className="text-secondary font-medium">Platform Fee Responsibility:</span>
                {draft.feeBearer === 'organizer' ? (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                    <span className="material-symbols-outlined text-[14px]">shield</span> Absorbed by Organizer (Attendee pays exact face value)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full font-bold bg-primary/10 text-primary border border-primary/20">
                    <span className="material-symbols-outlined text-[14px]">payments</span> Passed to Attendee (2.5% service fee added at checkout)
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Voting */}
          {draft.votingEnabled && draft.votingCategories.length > 0 && (
            <div className="bg-surface border border-outline-variant rounded-xl p-lg">
              <div className="flex justify-between items-start mb-md">
                <h2 className="font-headline-sm text-headline-sm flex items-center gap-sm"><span className="material-symbols-outlined text-primary">how_to_vote</span> Community Voting</h2>
                <button onClick={() => navigate('/create-event/basic-info')} className="text-primary hover:bg-primary-fixed px-md py-sm rounded-lg transition-all flex items-center gap-xs font-label-md"><span className="material-symbols-outlined !text-[18px]">edit</span> Edit</button>
              </div>
              <div className="space-y-sm">
                <div className="text-body-sm text-secondary mb-md">
                  Voting ends on: {draft.votingEndDate || 'Not set'} · {Number(draft.votePrice) > 0 ? `GH₵ ${Number(draft.votePrice).toFixed(2)} per vote` : 'No vote price yet'}
                  {draft.ussdCode ? ` · USSD code ${draft.ussdCode}` : ''}
                </div>
                {draft.votingCategories.map((c) => (
                  <div key={c.id} className="border-l-4 border-primary pl-md py-xs">
                    <h3 className="font-label-md text-primary">{c.name || 'Untitled category'}</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                      {c.nominees.map((n) => (
                        <div key={n.id} className="flex items-center gap-md bg-surface-container rounded-xl p-md">
                          <div className="w-12 h-12 rounded-full overflow-hidden bg-surface-container-high flex items-center justify-center">
                            {n.imageUrl ? <img className="w-full h-full object-cover" src={n.imageUrl} alt={n.name || 'Nominee'} /> : <span className="material-symbols-outlined text-primary">emoji_events</span>}
                          </div>
                          <div>
                            <p className="font-body-md font-semibold text-on-surface">{n.name || 'Unnamed nominee'}</p>
                            <p className="text-secondary text-sm">{n.description || 'No description'}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Schedule */}
          <div className="bg-surface border border-outline-variant rounded-xl p-lg">
            <div className="flex justify-between items-start mb-md">
              <h2 className="font-headline-sm text-headline-sm flex items-center gap-sm"><span className="material-symbols-outlined text-primary">calendar_month</span> Event Schedule</h2>
              <button onClick={() => navigate('/create-event/schedule')} className="text-primary hover:bg-primary-fixed px-md py-sm rounded-lg transition-all flex items-center gap-xs font-label-md"><span className="material-symbols-outlined !text-[18px]">edit</span> Edit</button>
            </div>
            {draft.agenda.length === 0 ? (
              <p className="text-on-surface-variant font-body-sm">No agenda items added.</p>
            ) : (
              <div className="space-y-sm">
                {draft.agenda.map((a) => (
                  <div key={a.id} className="flex items-center gap-md bg-surface-container rounded-lg p-md">
                    <span className="font-label-md w-24">{a.start || '—'}</span>
                    <div className="flex-grow">
                      <p className="font-body-md font-bold">{a.title}</p>
                      {a.description && <p className="font-body-sm text-on-surface-variant">{a.description}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Confirm + publish */}
          <div className="bg-surface-container-high rounded-xl p-lg border border-outline-variant">
            <div className="flex items-start gap-md mb-lg">
              <div className="flex items-center h-6">
                <input checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="h-5 w-5 rounded border-outline text-primary focus:ring-primary" id="terms" type="checkbox" />
              </div>
              <div className="text-body-sm">
                <label className="font-medium text-on-surface" htmlFor="terms">I confirm that all information provided is accurate.</label>
                <p className="text-on-surface-variant">By submitting, you agree to Eventnic's <Link className="text-primary underline" to="/terms-of-service">Terms of Service</Link> and <Link className="text-primary underline" to="/privacy-policy">Privacy Policy</Link>.</p>
              </div>
            </div>
            <div className="mt-xl flex flex-col sm:flex-row items-center justify-end gap-md">
              <button type="button" onClick={handleBack} className="btn-outline w-full sm:w-auto">
                <span className="material-symbols-outlined text-[20px]">arrow_back</span> Back to Schedule
              </button>
              <button type="button" onClick={handlePublish} className="btn-primary w-full sm:w-auto px-xxl" disabled={isPublishing}>
                {isPublishing ? 'Publishing...' : 'Publish Event'}
                <span className="material-symbols-outlined text-[20px]">rocket_launch</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
