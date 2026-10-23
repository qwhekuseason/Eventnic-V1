import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAuth } from 'firebase/auth';
import { getFirestore, collection, query, where, getDocs, orderBy, limit } from 'firebase/firestore';
import { useEvents } from '../../contexts/EventsContext';
import { useAuth } from '../../contexts/AuthContext';
import { apiBaseUrl } from '../../config/api';
import { app } from '../../config/firebase';

type Channel = 'whatsapp' | 'sms' | 'email' | 'all';

export default function OrganizerEmailBroadcasts() {
  const [channel, setChannel] = useState<Channel>('whatsapp');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [targetAudience, setTargetAudience] = useState('all_attendees');
  const [isSending, setIsSending] = useState(false);
  const [sentStatus, setSentStatus] = useState<null | { type: 'success' | 'error'; message: string; whatsappUrl?: string }>(null);
  const [recentBroadcasts, setRecentBroadcasts] = useState<any[]>([]);

  const { user } = useAuth();
  const { events } = useEvents();
  const [eventId, setEventId] = useState('');
  const db = getFirestore(app);

  const organizerEvents = events.filter(e => e.organizerEmail === user?.email);
  useEffect(() => {
    if (!eventId && organizerEvents.length > 0) {
      setEventId(organizerEvents[0].id);
    }
  }, [organizerEvents, eventId]);

  useEffect(() => {
    async function loadHistory() {
      if (!user) return;
      try {
        const q = query(
          collection(db, 'broadcasts'),
          where('organizerEmail', '==', user.email),
          orderBy('sentAt', 'desc'),
          limit(5)
        );
        const snap = await getDocs(q);
        setRecentBroadcasts(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (err) {
        console.error('Failed to load broadcast history', err);
      }
    }
    loadHistory();
  }, [user, db, sentStatus]);

  const selectedEvent = events.find(e => e.id === eventId);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventId) {
      alert("Please select an event");
      return;
    }
    
    setIsSending(true);
    setSentStatus(null);
    
    try {
      const auth = getAuth();
      const currentUser = auth.currentUser;
      const token = currentUser ? await currentUser.getIdToken() : '';
      
      const res = await fetch(`${apiBaseUrl}/api/broadcasts/send`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId,
          subject: subject || (channel === 'email' ? 'Event Update' : ''),
          message,
          targetAudience,
          channel,
        })
      });
      
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to send broadcast');
      }

      // If WhatsApp, generate pre-filled WhatsApp share link for the organizer to send directly to attendees or group
      let whatsappUrl: string | undefined;
      if (channel === 'whatsapp' || channel === 'all') {
        const textToShare = encodeURIComponent(
          `*${selectedEvent?.title || 'Event Update'}*\n\n${message}\n\n— Sent via Eventnic`
        );
        whatsappUrl = `https://wa.me/?text=${textToShare}`;
      }

      setSentStatus({
        type: 'success',
        message: `Broadcast sent via ${channel.toUpperCase()} to ${data.count || 0} recipient(s)!`,
        whatsappUrl,
      });

      setSubject('');
      setMessage('');
    } catch (err: any) {
      console.error(err);
      setSentStatus({
        type: 'error',
        message: err.message || 'Error sending broadcast. Check attendee list.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const smsChars = message.length;
  const smsSegments = Math.ceil(smsChars / 160) || 1;

  return (
    <div className="min-h-screen bg-surface-container-lowest pt-[100px] pb-xl px-margin">
      <div className="max-w-container-max mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-xl gap-md">
          <div>
            <div className="flex items-center gap-sm mb-xs">
              <Link to="/dashboard" className="text-secondary hover:text-primary transition-colors">
                <span className="material-symbols-outlined text-[20px]">arrow_back</span>
              </Link>
              <h1 className="font-display text-[36px] text-on-surface leading-tight">Attendee Broadcasts</h1>
            </div>
            <p className="text-secondary font-body-lg">
              Reach students and attendees instantly via WhatsApp, SMS, or Email.
            </p>
          </div>
        </div>

        {/* Channel Selection Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-md mb-xl">
          {[
            { id: 'whatsapp', label: 'WhatsApp', icon: 'chat', badge: 'Recommended for Students', color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/30' },
            { id: 'sms', label: 'SMS Text', icon: 'sms', badge: 'Highest Open Rate', color: 'text-blue-500 bg-blue-500/10 border-blue-500/30' },
            { id: 'email', label: 'Email', icon: 'mail', badge: 'Official Letter', color: 'text-amber-500 bg-amber-500/10 border-amber-500/30' },
            { id: 'all', label: 'Multi-Channel (All)', icon: 'campaign', badge: 'Max Reach', color: 'text-purple-500 bg-purple-500/10 border-purple-500/30' },
          ].map((c) => {
            const isSelected = channel === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setChannel(c.id as Channel)}
                className={`p-lg rounded-2xl border text-left transition-all ${
                  isSelected 
                    ? 'border-primary ring-2 ring-primary/20 bg-surface shadow-md' 
                    : 'border-outline-variant bg-surface-container hover:bg-surface'
                }`}
              >
                <div className="flex items-center justify-between mb-sm">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${c.color}`}>
                    <span className="material-symbols-outlined text-[22px]">{c.icon}</span>
                  </div>
                  {isSelected && <span className="material-symbols-outlined text-primary text-[20px]">check_circle</span>}
                </div>
                <div className="font-bold text-on-surface text-base">{c.label}</div>
                <span className="text-[11px] font-medium text-secondary">{c.badge}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-xl">
          <div className="lg:col-span-2">
            <div className="bg-surface rounded-3xl border border-outline-variant shadow-sm p-lg md:p-xl">
              {sentStatus?.type === 'success' && (
                <div className="mb-lg p-md bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 rounded-2xl border border-emerald-500/30 space-y-sm">
                  <div className="flex items-center gap-sm">
                    <span className="material-symbols-outlined text-emerald-600">check_circle</span>
                    <span className="font-bold">{sentStatus.message}</span>
                  </div>
                  {sentStatus.whatsappUrl && (
                    <div className="pt-xs flex items-center gap-sm">
                      <a
                        href={sentStatus.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-xs px-md py-sm bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors shadow-sm"
                      >
                        <span className="material-symbols-outlined text-[16px]">open_in_new</span>
                        Open WhatsApp to Share Message to Student Group
                      </a>
                    </div>
                  )}
                </div>
              )}

              {sentStatus?.type === 'error' && (
                <div className="mb-lg p-md bg-red-500/10 text-red-800 dark:text-red-300 rounded-2xl border border-red-500/30 flex items-center gap-sm">
                  <span className="material-symbols-outlined text-red-600">error</span>
                  <span className="font-bold">{sentStatus.message}</span>
                </div>
              )}

              <form onSubmit={handleSend} className="space-y-lg">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                  <div>
                    <label className="block text-on-surface font-bold font-label-md mb-xs">Select Event</label>
                    <select 
                      value={eventId} 
                      onChange={(e) => setEventId(e.target.value)}
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      <option value="" disabled>Select an event</option>
                      {organizerEvents.map(e => (
                        <option key={e.id} value={e.id}>{e.title}</option>
                      ))}
                    </select>
                  </div>
                  
                  <div>
                    <label className="block text-on-surface font-bold font-label-md mb-xs">Target Audience</label>
                    <select 
                      value={targetAudience} 
                      onChange={(e) => setTargetAudience(e.target.value)}
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      <option value="all_attendees">All Registered Attendees</option>
                      <option value="checked_in">Checked-In Attendees Only</option>
                      <option value="not_checked_in">Not Yet Checked-In</option>
                    </select>
                  </div>
                </div>

                {(channel === 'email' || channel === 'all') && (
                  <div>
                    <label className="block text-on-surface font-bold font-label-md mb-xs">Subject Line</label>
                    <input 
                      type="text" 
                      required={channel === 'email'}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="e.g., Important update about tomorrow's event!"
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                )}

                <div>
                  <div className="flex justify-between items-center mb-xs">
                    <label className="block text-on-surface font-bold font-label-md">
                      {channel === 'whatsapp' ? 'WhatsApp Message' : channel === 'sms' ? 'SMS Message' : 'Broadcast Message'}
                    </label>
                    {channel === 'sms' && (
                      <span className="text-xs text-secondary font-mono">
                        {smsChars} chars ({smsSegments} SMS segment{smsSegments > 1 ? 's' : ''})
                      </span>
                    )}
                  </div>
                  <textarea 
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={
                      channel === 'whatsapp' 
                        ? "Hi attendee! Here is an urgent announcement from the organizers: ..." 
                        : channel === 'sms'
                        ? "Event update: Doors open at 6:00 PM. Have your QR code ready!"
                        : "Type your announcement or reminder here..."
                    }
                    className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary min-h-[180px]"
                  ></textarea>
                </div>

                <div className="flex flex-col sm:flex-row justify-between items-center gap-md pt-sm border-t border-outline-variant">
                  <div className="text-xs text-secondary flex items-center gap-xs">
                    <span className="material-symbols-outlined text-[16px] text-primary">verified</span>
                    Broadcasting via <strong>{channel.toUpperCase()}</strong>
                  </div>
                  <button 
                    type="submit" 
                    disabled={isSending}
                    className="w-full sm:w-auto bg-primary text-white font-bold px-xl py-md rounded-full shadow-md hover:bg-primary-container hover:text-on-primary-container transition-colors flex items-center justify-center gap-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSending ? (
                      <>
                         <span className="material-symbols-outlined animate-spin">refresh</span>
                         Broadcasting...
                      </>
                    ) : (
                      <>
                        <span className="material-symbols-outlined">send</span>
                        Send Broadcast
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Sidebar Insights */}
          <div className="lg:col-span-1 space-y-lg">
            <div className="bg-gradient-premium text-white rounded-3xl p-lg shadow-md">
              <h3 className="font-bold text-lg mb-sm flex items-center gap-xs">
                <span className="material-symbols-outlined">chat</span> Why WhatsApp &amp; SMS?
              </h3>
              <p className="text-sm text-white/80 leading-relaxed mb-md">
                Students and young event attendees check WhatsApp and SMS within 3 minutes of receiving a notification, whereas emails can sit unread for days.
              </p>
              <div className="p-sm bg-white/10 rounded-xl backdrop-blur-sm text-xs space-y-1">
                <div className="flex items-center gap-xs"><span className="material-symbols-outlined text-[16px]">check</span> 98% open rate on WhatsApp & SMS</div>
                <div className="flex items-center gap-xs"><span className="material-symbols-outlined text-[16px]">check</span> Instant delivery before &amp; during events</div>
              </div>
            </div>

            <div className="bg-surface rounded-3xl border border-outline-variant shadow-sm p-lg">
              <h3 className="font-bold text-on-surface mb-md flex items-center gap-xs">
                <span className="material-symbols-outlined text-primary text-[20px]">history</span>
                Recent Broadcasts
              </h3>
              {recentBroadcasts.length === 0 ? (
                <p className="text-secondary text-sm italic">No broadcasts sent yet.</p>
              ) : (
                <div className="space-y-md">
                  {recentBroadcasts.map((b) => (
                    <div key={b.id} className="border-b border-outline-variant pb-md last:border-0 last:pb-0">
                      <div className="flex items-center justify-between text-xs font-bold uppercase mb-1">
                        <span className="text-primary">{b.channel || 'Email'}</span>
                        <span className="text-secondary">{new Date(b.sentAt).toLocaleDateString()}</span>
                      </div>
                      <div className="font-bold text-sm text-on-surface line-clamp-1">{b.subject || b.message}</div>
                      <div className="text-secondary text-xs mt-1">To: {b.recipientsCount || 0} recipient(s)</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
