import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useEvents, uid } from '../contexts/EventsContext';
import WizardSteps from '../components/WizardSteps';

export default function CreateEventScheduleEventnic() {
  const navigate = useNavigate();
  const { draft, updateDraft } = useEvents();
  const [item, setItem] = useState({ title: '', start: '', end: '', description: '' });

  const agenda = draft.agenda;
  const addItem = () => {
    if (!item.title.trim()) {
      toast.error('Add a session title first.');
      return;
    }
    updateDraft({ agenda: [...agenda, { id: uid(), ...item }] });
    setItem({ title: '', start: '', end: '', description: '' });
  };
  const removeItem = (id: string) => updateDraft({ agenda: agenda.filter((a) => a.id !== id) });

  const handleBack = () => navigate('/create-event/tickets');
  const handleContinue = () => navigate('/create-event/review');

  return (
    <main className="flex-grow max-w-container-max mx-auto px-margin pt-lg md:pt-xl pb-xxl w-full">
      <WizardSteps current={2} />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-xxl">
        <div className="lg:col-span-7">
          <header className="mb-xl">
            <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface mb-xs">Schedule</h1>
            <p className="font-body-md text-body-md text-on-surface-variant">Optional. Add sessions so guests know what happens when.</p>
          </header>
          <div className="bg-surface p-lg rounded-3xl border border-outline-variant space-y-lg">
            <div className="space-y-sm">
              <label className="block font-label-md text-label-md text-on-surface-variant">Session title</label>
              <input value={item.title} onChange={(e) => setItem({ ...item, title: e.target.value })} className="w-full h-11 px-md rounded-lg border border-outline focus:ring-2 focus:ring-primary focus:outline-none transition-all" placeholder="Opening performance" type="text" />
            </div>
            <div className="grid grid-cols-2 gap-lg">
              <div className="space-y-sm">
                <label className="block font-label-md text-label-md text-on-surface-variant">Start time</label>
                <input value={item.start} onChange={(e) => setItem({ ...item, start: e.target.value })} className="w-full h-11 px-md rounded-lg border border-outline focus:ring-2 focus:ring-primary focus:outline-none transition-all" type="time" />
              </div>
              <div className="space-y-sm">
                <label className="block font-label-md text-label-md text-on-surface-variant">End time</label>
                <input value={item.end} onChange={(e) => setItem({ ...item, end: e.target.value })} className="w-full h-11 px-md rounded-lg border border-outline focus:ring-2 focus:ring-primary focus:outline-none transition-all" type="time" />
              </div>
            </div>
            <div className="space-y-sm">
              <label className="block font-label-md text-label-md text-on-surface-variant">Description</label>
              <textarea value={item.description} onChange={(e) => setItem({ ...item, description: e.target.value })} className="w-full p-md rounded-lg border border-outline focus:ring-2 focus:ring-primary focus:outline-none transition-all resize-none" placeholder="What happens in this session" rows={3}></textarea>
            </div>
            <button type="button" onClick={addItem} className="flex items-center justify-center gap-sm w-full py-md rounded-lg border-2 border-dashed border-primary text-primary font-bold hover:bg-primary-fixed transition-all group">
              <span className="material-symbols-outlined text-[20px]">add_circle</span>
              <span className="font-label-md text-label-md">Add session</span>
            </button>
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

        <div className="lg:col-span-5">
          <div className="sticky top-[100px]">
            <div className="bg-surface p-lg rounded-3xl border border-outline-variant">
              <h3 className="font-headline-sm text-headline-sm text-on-surface mb-lg flex items-center gap-sm">
                <span className="material-symbols-outlined text-primary">calendar_today</span>
                Preview
              </h3>
              <div className="space-y-md relative before:absolute before:left-[15px] before:top-2 before:bottom-2 before:w-[2px] before:bg-outline-variant">
                {agenda.length === 0 && (
                  <div className="relative pl-xl">
                    <div className="border-2 border-dashed border-outline-variant p-md rounded-lg flex items-center justify-center text-on-surface-variant italic font-body-sm">
                      Sessions you add appear here.
                    </div>
                  </div>
                )}
                {agenda.map((a) => (
                  <div key={a.id} className="relative pl-xl group">
                    <div className="absolute left-0 top-1 w-[32px] h-[32px] bg-surface border-2 border-primary rounded-full flex items-center justify-center z-10 shadow-sm">
                      <span className="w-2 h-2 bg-primary rounded-full"></span>
                    </div>
                    <div className="bg-surface p-md rounded-lg border border-outline-variant group-hover:border-primary transition-colors shadow-sm">
                      <div className="flex justify-between items-start mb-xs">
                        <h4 className="font-label-md text-label-md text-on-surface">{a.title}</h4>
                        <button onClick={() => removeItem(a.id)} className="text-on-surface-variant hover:text-error transition-colors">
                          <span className="material-symbols-outlined text-[18px]">delete</span>
                        </button>
                      </div>
                      {(a.start || a.end) && <p className="font-body-sm text-body-sm text-primary font-medium">{a.start}{a.end ? ` - ${a.end}` : ''}</p>}
                      {a.description && <p className="font-body-sm text-body-sm text-on-surface-variant mt-sm">{a.description}</p>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-lg pt-lg border-t border-outline-variant flex justify-between items-center">
                <span className="font-label-sm text-label-sm text-on-surface-variant">{agenda.length} Session{agenda.length === 1 ? '' : 's'} Added</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
