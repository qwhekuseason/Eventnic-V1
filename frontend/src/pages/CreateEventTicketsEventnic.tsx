import { useNavigate } from 'react-router-dom';
import { useEvents, uid } from '../contexts/EventsContext';
import WizardSteps from '../components/WizardSteps';

export default function CreateEventTicketsEventnic() {
  const navigate = useNavigate();
  const { draft, updateDraft } = useEvents();

  const tiers = draft.ticketTiers;
  const addTier = () => updateDraft({ ticketTiers: [...tiers, { id: uid(), name: '', price: 0, quantity: 0, sold: 0, admitsCount: 1 }] });
  const updateTier = (id: string, field: 'name' | 'price' | 'quantity' | 'admitsCount', value: string | number) =>
    updateDraft({ ticketTiers: tiers.map((t) => (t.id === id ? { ...t, [field]: field === 'name' ? value : Math.max(0, Number(value)) } : t)) });
  const removeTier = (id: string) => updateDraft({ ticketTiers: tiers.filter((t) => t.id !== id) });

  const handleBack = () => navigate('/create-event/basic-info');
  const handleContinue = () => navigate('/create-event/schedule');

  return (
    <main className="flex-grow max-w-4xl mx-auto w-full px-margin pt-lg md:pt-xl pb-xxl">
      <WizardSteps current={1} />

      <div className="mb-xl text-center md:text-left">
        <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface mb-xs">Tickets and prices</h1>
        <p className="font-body-md text-body-md text-secondary">Define how attendees can join your event. Add multiple tiers and specify how many people each ticket accommodates (e.g. Single, Double, VIP Group).</p>
      </div>

      <div className="space-y-md">
        <div className="space-y-md">
          {tiers.length === 0 && (
            <div className="text-center py-xl bg-surface border border-dashed border-outline-variant rounded-xl text-secondary font-body-md">
              No ticket tiers yet. Add your first one below. (Leave empty for a free RSVP-only event.)
            </div>
          )}
          {tiers.map((t) => (
            <div key={t.id} className="bg-surface border border-outline-variant rounded-3xl p-lg shadow-sm hover:border-primary transition-all group">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-md items-end">
                <div className="md:col-span-4">
                  <label className="block font-label-md text-label-md text-on-surface-variant mb-base">Ticket name</label>
                  <input value={t.name} onChange={(e) => updateTier(t.id, 'name', e.target.value)} className="w-full h-11 px-md rounded-lg border border-outline-variant focus:ring-2 focus:ring-primary focus:border-primary outline-none transition-all font-body-md" placeholder="Regular, VIP or Table for 4" type="text" />
                </div>
                <div className="md:col-span-3">
                  <label className="block font-label-md text-label-md text-on-surface-variant mb-base">Admits (people)</label>
                  <input value={t.admitsCount ?? 1} onChange={(e) => updateTier(t.id, 'admitsCount', e.target.value)} className="w-full h-11 px-md rounded-lg border border-outline-variant focus:ring-2 focus:ring-primary focus:border-primary outline-none transition-all font-body-md" placeholder="1 (Single), 2 (Double)" type="number" min="1" />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-label-md text-label-md text-on-surface-variant mb-base">Price (GH₵)</label>
                  <div className="relative">
                    <span className="absolute left-md top-1/2 -translate-y-1/2 text-secondary font-body-md">₵</span>
                    <input value={t.price} onChange={(e) => updateTier(t.id, 'price', e.target.value)} className="w-full h-11 pl-xl pr-md rounded-lg border border-outline-variant focus:ring-2 focus:ring-primary focus:border-primary outline-none transition-all font-body-md" placeholder="0.00" type="number" min="0" />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-label-md text-label-md text-on-surface-variant mb-base">Quantity</label>
                  <input value={t.quantity} onChange={(e) => updateTier(t.id, 'quantity', e.target.value)} className="w-full h-11 px-md rounded-lg border border-outline-variant focus:ring-2 focus:ring-primary focus:border-primary outline-none transition-all font-body-md" placeholder="100" type="number" min="0" />
                </div>
                <div className="md:col-span-1 flex justify-end">
                  <button onClick={() => removeTier(t.id)} className="w-11 h-11 flex items-center justify-center rounded-lg text-secondary hover:text-error hover:bg-error-container transition-all">
                    <span className="material-symbols-outlined">delete</span>
                  </button>
                </div>
              </div>
            </div>
          ))}

          <button type="button" onClick={addTier} className="w-full py-xl border-2 border-dashed border-outline-variant rounded-xl flex flex-col items-center justify-center gap-base text-secondary hover:text-primary hover:border-primary hover:bg-primary-fixed transition-all group">
            <div className="w-10 h-10 rounded-full bg-surface-container flex items-center justify-center group-hover:bg-primary group-hover:text-on-primary transition-all">
              <span className="material-symbols-outlined">add</span>
            </div>
            <span className="font-label-md text-label-md">Add Ticket Tier</span>
          </button>
        </div>

        {/* Platform Fee Responsibility Option */}
        <div className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm mt-xl">
          <div className="flex items-start gap-md">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-1">
              <span className="material-symbols-outlined">payments</span>
            </div>
            <div className="flex-1">
              <h3 className="font-headline-sm font-bold text-on-surface mb-xs">Platform service fee (2.5%)</h3>
              <p className="text-secondary font-body-sm mb-md">
                Choose who covers the 2.5% ticketing platform fee.
              </p>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
                <label className={`p-md rounded-xl border-2 cursor-pointer transition-all flex flex-col ${
                  (draft.feeBearer || 'customer') === 'customer'
                    ? 'border-primary bg-primary/5'
                    : 'border-outline-variant bg-surface hover:border-primary/50'
                }`}>
                  <div className="flex items-center justify-between mb-xs">
                    <span className="font-bold text-on-surface text-sm">Pass fee to attendee</span>
                    <input 
                      type="radio" 
                      name="feeBearer" 
                      value="customer" 
                      checked={(draft.feeBearer || 'customer') === 'customer'} 
                      onChange={() => updateDraft({ feeBearer: 'customer' })}
                      className="text-primary"
                    />
                  </div>
                  <span className="text-xs text-secondary">
                    The 2.5% fee is added on top at checkout. You receive the full ticket price.
                  </span>
                </label>

                <label className={`p-md rounded-xl border-2 cursor-pointer transition-all flex flex-col ${
                  draft.feeBearer === 'organizer'
                    ? 'border-primary bg-primary/5'
                    : 'border-outline-variant bg-surface hover:border-primary/50'
                }`}>
                  <div className="flex items-center justify-between mb-xs">
                    <span className="font-bold text-on-surface text-sm">I will absorb the fee</span>
                    <input 
                      type="radio" 
                      name="feeBearer" 
                      value="organizer" 
                      checked={draft.feeBearer === 'organizer'} 
                      onChange={() => updateDraft({ feeBearer: 'organizer' })}
                      className="text-primary"
                    />
                  </div>
                  <span className="text-xs text-secondary">
                    Attendees pay exact ticket face value (no extra fee). The 2.5% fee is deducted from your payout.
                  </span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div className="flex justify-between items-center pt-xl border-t border-outline-variant mt-xl">
          <button onClick={handleBack} className="btn-outline">
            <span className="material-symbols-outlined text-[20px]">arrow_back</span> Back
          </button>
          <button onClick={handleContinue} className="btn-primary">
            Continue <span className="material-symbols-outlined text-[20px]">arrow_forward</span>
          </button>
        </div>
      </div>
    </main>
  );
}
