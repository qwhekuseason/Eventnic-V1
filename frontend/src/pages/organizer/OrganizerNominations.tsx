import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useEvents } from '../../contexts/EventsContext';
import NominationsManagerApi from '../../components/NominationsManagerApi';

export default function OrganizerNominations() {
  const { user } = useAuth();
  const { getEventsByOrganizer, eventsLoaded } = useEvents();
  const votingEvents = getEventsByOrganizer(user?.email || '').filter((e) => e.votingEnabled);
  const [picked, setPicked] = useState('');
  const selectedId = votingEvents.some((e) => e.id === picked) ? picked : votingEvents[0]?.id ?? '';

  return (
    <div className="pt-lg md:pt-xl pb-[80px] px-margin">
      <div className="max-w-container-max mx-auto">
        <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight mb-lg">Nominations</h1>
        {!eventsLoaded ? (
          <div className="h-40 rounded-2xl bg-surface-container animate-pulse" aria-busy="true" />
        ) : votingEvents.length === 0 ? (
          <div className="bg-surface border border-outline-variant rounded-2xl p-xl text-center">
            <span className="material-symbols-outlined text-[40px] text-outline mb-sm block">how_to_vote</span>
            <p className="text-on-surface-variant">None of your events has voting turned on. Turn on voting when you create an event to take nominations.</p>
          </div>
        ) : (
          <div className="space-y-lg">
            {votingEvents.length > 1 && (
              <div className="max-w-md">
                <label htmlFor="nominations-event" className="block text-[14px] font-medium text-on-surface mb-1.5">Event</label>
                <select id="nominations-event" value={selectedId} onChange={(e) => setPicked(e.target.value)} className="w-full h-11">
                  {votingEvents.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </select>
              </div>
            )}
            {selectedId && <NominationsManagerApi key={selectedId} eventId={selectedId} />}
          </div>
        )}
      </div>
    </div>
  );
}
