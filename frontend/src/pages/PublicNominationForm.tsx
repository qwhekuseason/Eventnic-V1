import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useEvents } from '../contexts/EventsContext';
import { isVotingClosed } from '../utils/eventDates';
import PageSkeleton from '../components/PageSkeleton';
import toast from 'react-hot-toast';
import { api, errorMessage } from '../lib/api';

export default function PublicNominationForm() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { getEvent, eventsLoaded } = useEvents();
  
  const event = getEvent(slug || '');
  
  const [categoryId, setCategoryId] = useState('');
  const [nomineeName, setNomineeName] = useState('');
  const [nomineeDescription, setNomineeDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  if (!event && !eventsLoaded) return <PageSkeleton />;

  if (!event) {
    return (
      <main className="pt-[140px] pb-xxl px-margin text-center min-h-[60vh]">
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Event not found</h1>
        <Link to="/explore" className="btn-primary inline-flex">Browse events</Link>
      </main>
    );
  }

  const formClosed = isVotingClosed(event) || !(event as { nominationsOpen?: boolean }).nominationsOpen;
  if (formClosed) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-md px-margin text-center">
        <span className="material-symbols-outlined text-[48px] text-outline">event_busy</span>
        <h1 className="font-headline-md text-on-surface">Nominations are closed</h1>
        <p className="text-secondary max-w-[28rem]">
          {isVotingClosed(event)
            ? `Voting for ${event.title} has ended, so new nominations are no longer accepted.`
            : `${event.title} isn't taking nominations right now.`}
        </p>
        <Link to={`/event/${event.slug}`} className="btn-outline rounded-full">Back to event</Link>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryId || !nomineeName) return;
    
    setIsSubmitting(true);
    try {
      await api(`/api/events/${event.id}/nominations`, {
        method: 'POST',
        body: {
          categoryId,
          nomineeName: nomineeName.trim(),
          nomineeEmail: email.trim(),
          nomineePhone: phone.trim(),
          reason: nomineeDescription.trim() || undefined,
        },
      });
      setSubmitted(true);
    } catch (err) {
      toast.error(errorMessage(err, 'We could not submit the nomination. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-background pt-[104px] pb-xxl px-margin">

        <div className="w-full max-w-[512px] mx-auto relative z-10">
          <div className="bg-surface border border-outline-variant rounded-2xl p-lg sm:p-xl shadow-sm text-center w-full">
            <span className="material-symbols-outlined text-[64px] text-emerald-500 mb-md block">task_alt</span>
            <h2 className="text-[26px] font-bold text-on-surface mb-sm">Nomination submitted</h2>
            <p className="font-body-md text-secondary mb-xl">
              Thank you for submitting your nomination. The organizers will review it shortly.
              {' If it’s accepted, the nominee can sign in with the email or phone you gave to follow their votes.'}
            </p>
            <button 
              onClick={() => navigate(`/event/${event.slug}`)}
              className="btn-primary w-full"
            >
              Back to Event
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background pt-[104px] pb-xxl px-margin">

      <div className="w-full max-w-2xl mx-auto relative z-10">
        <Link to={`/event/${event.slug}`} className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mb-lg">
          <span className="material-symbols-outlined !text-[18px]">arrow_back</span> Back to event
        </Link>
        
        <div className="bg-surface border border-outline-variant rounded-2xl p-lg sm:p-xl shadow-sm w-full">
          <div className="text-center mb-xl">
            <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-md">
              <span className="material-symbols-outlined text-[32px] text-primary">campaign</span>
            </div>
            <h1 className="text-[26px] font-bold text-on-surface mb-xs">Submit a nomination</h1>
            <p className="font-body-md text-secondary">Nominate outstanding individuals for <strong>{event.title}</strong></p>
          </div>
          
          <form onSubmit={handleSubmit} className="flex flex-col gap-xl">
            <div className="space-y-md">
              
              
              <div>
                <label className="block text-[14px] font-medium text-on-surface mb-1.5">Category <span className="text-error">*</span></label>
                <div className="relative">
                  <select 
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full h-11 appearance-none"
                  >
                    <option value="" disabled>Select the award category</option>
                    {event.votingCategories?.map(cat => (
                      <option key={cat.id} value={cat.id}>{cat.name}</option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined absolute right-md top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none">expand_more</span>
                </div>
              </div>
              
              <div>
                <label className="block text-[14px] font-medium text-on-surface mb-1.5">Nominee Full Name <span className="text-error">*</span></label>
                <input 
                  type="text" 
                  required
                  value={nomineeName}
                  onChange={(e) => setNomineeName(e.target.value)}
                  placeholder="e.g. Jane Doe"
                  className="w-full h-11"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                <div>
                  <label className="block text-[14px] font-medium text-on-surface mb-1.5">Nominee Email Address</label>
                  <input 
                    type="email" 
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nominee@example.com"
                    className="w-full h-11"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-on-surface mb-1.5">Nominee Phone</label>
                  <input 
                    type="tel" 
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="024 000 0000"
                    className="w-full h-11"
                  />
                </div>
              </div>

              <p className="text-[13px] text-on-surface-variant -mt-2">Give an email or a phone number. The nominee uses it to sign in and add their own photo.</p>

              
              <div>
                <label className="block text-[14px] font-medium text-on-surface mb-1.5">Why do they deserve to win? (Optional)</label>
                <textarea 
                  value={nomineeDescription}
                  onChange={(e) => setNomineeDescription(e.target.value)}
                  placeholder="Share a brief story of their impact and achievements..."
                  className="w-full h-[120px] resize-none"
                />
              </div>
            </div>
            
            <button 
              type="submit" 
              disabled={isSubmitting || !categoryId || !nomineeName || (!email.trim() && !phone.trim())}
              className="btn-primary w-full !min-h-12 text-[16px] mt-md"
            >
              {isSubmitting ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                  Submitting...
                </>
              ) : 'Submit Nomination'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
