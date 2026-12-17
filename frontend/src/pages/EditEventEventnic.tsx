import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useEvents } from '../contexts/EventsContext';
import { useAuth } from '../contexts/AuthContext';
import LocationInput from '../components/LocationInput';
import toast from 'react-hot-toast';
import { errorMessage } from '../lib/api';
import { GoogleMap, Marker } from '@react-google-maps/api';

export default function EditEventEventnic() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { getEvent, updateEvent } = useEvents();

  const event = getEvent(slug || '');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [location, setLocation] = useState('');
  const [locationCoordinates, setLocationCoordinates] = useState<{ lat: number, lng: number } | null>(null);
  const [locationType, setLocationType] = useState('physical');
  const [votePrice, setVotePrice] = useState('');
  const [ussdCode, setUssdCode] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (event) {
      setTitle(event.title || '');
      setDescription(event.description || '');
      setDate(event.date || '');
      setTime(event.time || '');
      setLocation(event.location || '');
      setLocationCoordinates(event.locationCoordinates || null);
      setLocationType(event.locationType || 'physical');
      setVotePrice(event.votePrice ? String(event.votePrice) : '');
      setUssdCode(event.ussdCode || '');
    }
  }, [event]);

  if (!event) {
    return <div className="pt-lg md:pt-xl text-center">Event not found.</div>;
  }

  // Security check: Only the organizer or an admin can edit
  // (By id too, so phone-only organizers work; an empty email never counts as a match.)
  const ownerId = (event as { organizerId?: string }).organizerId;
  const email = user?.email.toLowerCase() ?? '';
  const canEdit = user?.role === 'ADMIN'
    || (!!user && ownerId === user.id)
    || (email !== '' && (event.organizerEmail.toLowerCase() === email || (event.coAdmins ?? []).some((a) => a.email.toLowerCase() === email && a.role === 'co_organizer')));
  if (!canEdit) {
    return <div className="pt-lg md:pt-xl text-center">You do not have permission to edit this event.</div>;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = Math.round(Number(votePrice) * 100) / 100;
    if (event.votingEnabled && !(price > 0)) {
      toast.error('Set a price per vote. Votes on Eventnic are always paid.');
      return;
    }
    if (ussdCode && !/^[A-Z0-9]{3,8}$/.test(ussdCode)) {
      toast.error('The USSD event code needs 3 to 8 letters or digits.');
      return;
    }
    setIsSaving(true);
    try {
      await updateEvent(event.id, {
        title,
        description,
        date,
        time,
        location,
        locationCoordinates,
        locationType,
        ...(event.votingEnabled ? { votePrice: price, ussdCode } : {}),
      });
      toast.success('Event updated successfully!');
      navigate(`/event-analytics`); // Can't easily navigate directly to the specific event's analytics since that page uses its own selector, but we'll take them to the dashboard
    } catch (err) {
      console.error(err);
      toast.error(errorMessage(err, 'Failed to update event.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="pt-lg md:pt-xl pb-[80px] px-margin">
      <div className="max-w-3xl mx-auto bg-surface border border-outline-variant rounded-2xl p-xl shadow-sm">
        <div className="flex items-center gap-md mb-xl">
          <Link to="/event-analytics" className="text-secondary hover:text-primary transition-colors flex items-center justify-center w-10 h-10 rounded-full bg-surface-variant">
            <span className="material-symbols-outlined">arrow_back</span>
          </Link>
          <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight">Edit Event</h1>
        </div>

        <form onSubmit={handleSave} className="flex flex-col gap-lg">
          <div>
            <label className="block font-label-md text-on-surface mb-xs">Event Title</label>
            <input 
              type="text" 
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
            />
          </div>

          <div>
            <label className="block font-label-md text-on-surface mb-xs">Description</label>
            <textarea 
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full h-32 bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all resize-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
            <div>
              <label className="block font-label-md text-on-surface mb-xs">Date</label>
              <input 
                type="date" 
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
              />
            </div>
            <div>
              <label className="block font-label-md text-on-surface mb-xs">Time</label>
              <input 
                type="time" 
                required
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-md items-start">
            <div>
              <label className="block font-label-md text-on-surface mb-xs">Location Type</label>
              <div className="relative">
                <select 
                  value={locationType}
                  onChange={(e) => setLocationType(e.target.value)}
                  className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all appearance-none"
                >
                  <option value="physical">Physical Venue</option>
                  <option value="online">Online / Virtual</option>
                  <option value="tba">To Be Announced (TBA)</option>
                </select>
                <span className="material-symbols-outlined absolute right-md top-1/2 -translate-y-1/2 text-secondary pointer-events-none">expand_more</span>
              </div>
            </div>
            {locationType !== 'tba' && (
              <div>
                <label className="block font-label-md text-on-surface mb-xs">
                  {locationType === 'online' ? 'Meeting Link' : 'Venue Address'}
                </label>
                {locationType === 'physical' ? (
                  <>
                    <LocationInput 
                      value={location}
                      onChange={setLocation}
                      onSelectCoordinates={setLocationCoordinates}
                      placeholder="Search for a venue or address..."
                    />
                    {locationCoordinates && (
                      <div className="mt-sm h-[200px] w-full rounded-lg overflow-hidden border border-outline-variant">
                        <GoogleMap
                          mapContainerStyle={{ width: '100%', height: '100%' }}
                          center={locationCoordinates}
                          zoom={15}
                          options={{ disableDefaultUI: true, zoomControl: true }}
                        >
                          <Marker position={locationCoordinates} />
                        </GoogleMap>
                      </div>
                    )}
                  </>
                ) : (
                  <input 
                    type="text" 
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    required={locationType !== 'tba'}
                    placeholder={locationType === 'online' ? 'https://zoom.us/...' : '123 Main St...'}
                    className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
                  />
                )}
              </div>
            )}
          </div>

          {event.votingEnabled && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
              <div>
                <label htmlFor="edit-vote-price" className="block font-label-md text-on-surface mb-xs">Price per vote (GH₵)</label>
                <input
                  id="edit-vote-price"
                  type="number"
                  inputMode="decimal"
                  min={0.1}
                  step={0.1}
                  required
                  value={votePrice}
                  onChange={(e) => setVotePrice(e.target.value)}
                  className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
                />
              </div>
              <div>
                <label htmlFor="edit-ussd" className="block font-label-md text-on-surface mb-xs">USSD event code <span className="text-secondary font-normal">(optional)</span></label>
                <input
                  id="edit-ussd"
                  value={ussdCode}
                  maxLength={8}
                  onChange={(e) => setUssdCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
                  placeholder="e.g. GCA24"
                  className="w-full bg-background border border-outline-variant rounded-xl px-md py-md text-on-surface font-mono uppercase placeholder:normal-case placeholder:font-sans focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end mt-lg border-t border-outline-variant pt-lg">
            <button 
              type="submit" 
              disabled={isSaving}
              className="bg-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-on-primary font-bold px-xl py-md rounded-xl shadow-sm transition-all"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
