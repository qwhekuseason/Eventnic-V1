import { useState, useEffect, useMemo } from 'react';
import { getFirestore, collection, query, getDocs, where } from 'firebase/firestore';
import { app } from '../config/firebase';
import { useEvents } from '../contexts/EventsContext';
import { useAuth } from '../contexts/AuthContext';
import { motion } from 'framer-motion';

export default function AttendeeListOrdersEventnic() {
  const [attendees, setAttendees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEventId, setSelectedEventId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'checked_in' | 'pending'>('all');
  const db = getFirestore(app);
  const { user } = useAuth();
  const { getEventsByOrganizer, getEvent } = useEvents();

  const myEvents = useMemo(() => {
    if (!user?.email) return [];
    return getEventsByOrganizer(user.email);
  }, [user, getEventsByOrganizer]);

  useEffect(() => {
    async function fetchAttendees() {
      if (!user) {
        setLoading(false);
        return;
      }
      try {
        const eventIds = myEvents.map((e) => e.id);

        if (eventIds.length === 0) {
          setAttendees([]);
          setLoading(false);
          return;
        }

        const chunks = [];
        for (let i = 0; i < eventIds.length; i += 10) {
          chunks.push(eventIds.slice(i, i + 10));
        }

        let allData: any[] = [];
        for (const chunk of chunks) {
          const q = query(collection(db, 'tickets'), where('eventId', 'in', chunk));
          const snap = await getDocs(q);
          allData = allData.concat(snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
        }

        allData.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setAttendees(allData);
      } catch (err) {
        console.error('Failed to fetch attendees:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchAttendees();
  }, [user, myEvents, db]);

  // Filtered attendees
  const filteredAttendees = useMemo(() => {
    return attendees.filter((t) => {
      // Event filter
      if (selectedEventId !== 'all' && t.eventId !== selectedEventId) {
        return false;
      }
      // Status filter
      if (statusFilter === 'checked_in' && t.status !== 'checked_in') {
        return false;
      }
      if (statusFilter === 'pending' && t.status === 'checked_in') {
        return false;
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (t.attendeeName || t.customerName || t.userId || '').toLowerCase();
        const email = (t.attendeeEmail || t.customerEmail || '').toLowerCase();
        const phone = (t.attendeePhone || t.phone || '').toLowerCase();
        const ticketId = (t.id || '').toLowerCase();
        const tier = (t.tierName || '').toLowerCase();
        return name.includes(q) || email.includes(q) || phone.includes(q) || ticketId.includes(q) || tier.includes(q);
      }
      return true;
    });
  }, [attendees, selectedEventId, statusFilter, searchQuery]);

  // Stats
  const totalCount = attendees.length;
  const checkedInCount = attendees.filter((t) => t.status === 'checked_in').length;
  const pendingCount = totalCount - checkedInCount;
  const checkInRate = totalCount > 0 ? Math.round((checkedInCount / totalCount) * 100) : 0;

  // Export CSV
  const handleExportCSV = () => {
    if (filteredAttendees.length === 0) {
      alert('No attendee records to export.');
      return;
    }
    const headers = ['Ticket ID', 'Attendee Name', 'Email', 'Phone', 'Event', 'Tier', 'Status', 'Order Date'];
    const rows = filteredAttendees.map((t) => {
      const evt = getEvent(t.eventId);
      return [
        t.id,
        `"${(t.attendeeName || t.customerName || 'Guest').replace(/"/g, '""')}"`,
        t.attendeeEmail || t.customerEmail || '—',
        t.attendeePhone || t.phone || '—',
        `"${(evt?.title || 'Unknown').replace(/"/g, '""')}"`,
        `"${(t.tierName || 'Standard').replace(/"/g, '""')}"`,
        t.status === 'checked_in' ? 'Checked In' : 'Valid / Pending',
        t.createdAt ? new Date(t.createdAt).toLocaleString() : '—',
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Eventnic_Attendees_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <main className="min-h-screen bg-background pt-[120px] pb-xxl">
      <div className="max-w-container-max mx-auto px-margin">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-md mb-xl">
          <div>
            <div className="flex items-center gap-xs">
              <span className="material-symbols-outlined text-primary text-[28px]">group</span>
              <h1 className="font-display text-[32px] md:text-[40px] text-on-surface leading-tight">Attendee Management</h1>
            </div>
            <p className="font-body-md text-secondary mt-1 max-w-xl">
              Track real-time registrations, check-in statuses, and export your guest lists.
            </p>
          </div>
          <div className="flex items-center gap-sm">
            <button
              onClick={handleExportCSV}
              disabled={filteredAttendees.length === 0}
              className="inline-flex items-center gap-xs bg-surface-container-high hover:bg-surface-container border border-outline-variant text-on-surface px-lg py-sm rounded-xl font-bold font-label-md transition-all shadow-sm hover:shadow disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[20px]">download</span>
              Export CSV
            </button>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-md mb-xl">
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="flex items-center justify-between text-secondary mb-xs">
              <span className="text-xs uppercase tracking-wider font-semibold font-label-sm">Total Attendees</span>
              <span className="material-symbols-outlined text-primary text-[22px]">confirmation_number</span>
            </div>
            <div className="text-[32px] font-display font-bold text-on-surface">{totalCount.toLocaleString()}</div>
            <div className="text-xs text-secondary mt-1">Across {myEvents.length} event{myEvents.length === 1 ? '' : 's'}</div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="flex items-center justify-between text-secondary mb-xs">
              <span className="text-xs uppercase tracking-wider font-semibold font-label-sm">Checked In</span>
              <span className="material-symbols-outlined text-emerald-500 text-[22px]">how_to_reg</span>
            </div>
            <div className="text-[32px] font-display font-bold text-emerald-600 dark:text-emerald-400">{checkedInCount.toLocaleString()}</div>
            <div className="text-xs text-secondary mt-1">Verified at venue gates</div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.1 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="flex items-center justify-between text-secondary mb-xs">
              <span className="text-xs uppercase tracking-wider font-semibold font-label-sm">Not Checked In</span>
              <span className="material-symbols-outlined text-amber-500 text-[22px]">pending</span>
            </div>
            <div className="text-[32px] font-display font-bold text-amber-600 dark:text-amber-400">{pendingCount.toLocaleString()}</div>
            <div className="text-xs text-secondary mt-1">Awaiting arrival</div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.15 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="flex items-center justify-between text-secondary mb-xs">
              <span className="text-xs uppercase tracking-wider font-semibold font-label-sm">Check-In Rate</span>
              <span className="material-symbols-outlined text-purple-500 text-[22px]">donut_large</span>
            </div>
            <div className="text-[32px] font-display font-bold text-purple-600 dark:text-purple-400">{checkInRate}%</div>
            <div className="w-full bg-surface-container-high h-1.5 rounded-full overflow-hidden mt-2">
              <div className="bg-purple-500 h-full rounded-full transition-all duration-500" style={{ width: `${checkInRate}%` }}></div>
            </div>
          </motion.div>
        </div>

        {/* Filters and Controls */}
        <div className="bg-surface border border-outline-variant rounded-2xl p-md mb-lg shadow-sm flex flex-col md:flex-row gap-md items-center justify-between">
          <div className="flex flex-col sm:flex-row gap-sm w-full md:w-auto flex-grow">
            {/* Search Input */}
            <div className="relative flex-grow max-w-md">
              <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary text-[20px]">search</span>
              <input
                type="text"
                placeholder="Search by name, email, phone, ticket ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl pl-10 pr-md py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary hover:text-on-surface">
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            {/* Event Selector */}
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="bg-surface-container-lowest border border-outline-variant rounded-xl px-md py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium"
            >
              <option value="all">All Events ({myEvents.length})</option>
              {myEvents.map((e) => (
                <option key={e.id} value={e.id}>{e.title}</option>
              ))}
            </select>
          </div>

          {/* Status Tabs */}
          <div className="flex rounded-xl bg-surface-container-lowest border border-outline-variant p-1 w-full sm:w-auto shrink-0">
            <button
              onClick={() => setStatusFilter('all')}
              className={`flex-1 sm:flex-none px-md py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'all' ? 'bg-primary text-white shadow-sm' : 'text-secondary hover:text-on-surface'
              }`}
            >
              All ({totalCount})
            </button>
            <button
              onClick={() => setStatusFilter('checked_in')}
              className={`flex-1 sm:flex-none px-md py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'checked_in' ? 'bg-emerald-600 text-white shadow-sm' : 'text-secondary hover:text-on-surface'
              }`}
            >
              Checked In ({checkedInCount})
            </button>
            <button
              onClick={() => setStatusFilter('pending')}
              className={`flex-1 sm:flex-none px-md py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'pending' ? 'bg-amber-600 text-white shadow-sm' : 'text-secondary hover:text-on-surface'
              }`}
            >
              Pending ({pendingCount})
            </button>
          </div>
        </div>

        {/* Attendee Roster Table */}
        <div className="bg-surface border border-outline-variant rounded-2xl shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center text-secondary">
              <span className="inline-block w-8 h-8 border-3 border-primary border-t-transparent rounded-full animate-spin mb-sm"></span>
              <p className="font-medium text-sm">Loading attendee records...</p>
            </div>
          ) : filteredAttendees.length === 0 ? (
            <div className="py-20 px-xl text-center">
              <div className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center mx-auto mb-md text-secondary">
                <span className="material-symbols-outlined text-[32px]">person_off</span>
              </div>
              <h3 className="font-display text-lg text-on-surface mb-1">No attendees found</h3>
              <p className="text-secondary text-sm max-w-md mx-auto">
                {searchQuery ? 'No attendee matches your search filter. Try clearing the search box.' : 'No attendees have registered for your events yet.'}
              </p>
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="mt-md text-primary font-bold text-sm hover:underline">
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-container-lowest text-secondary uppercase font-label-sm tracking-wider text-xs border-b border-outline-variant">
                    <th className="px-lg py-md font-bold">Attendee</th>
                    <th className="px-lg py-md font-bold">Event</th>
                    <th className="px-lg py-md font-bold">Ticket Tier</th>
                    <th className="px-lg py-md font-bold">Registration Date</th>
                    <th className="px-lg py-md font-bold">Check-In Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {filteredAttendees.map((ticket) => {
                    const evt = getEvent(ticket.eventId);
                    const name = ticket.attendeeName || ticket.customerName || ticket.userId || 'Guest Attendee';
                    const email = ticket.attendeeEmail || ticket.customerEmail;
                    const phone = ticket.attendeePhone || ticket.phone;
                    const tier = ticket.tierName || 'Standard Ticket';
                    const isCheckedIn = ticket.status === 'checked_in';

                    return (
                      <tr key={ticket.id} className="hover:bg-surface-container-lowest/60 transition-colors group">
                        <td className="px-lg py-md">
                          <div className="flex items-center gap-md">
                            <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm shrink-0 border border-primary/20">
                              {name.slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <div className="font-bold text-on-surface text-sm">{name}</div>
                              <div className="text-xs text-secondary flex items-center gap-2 mt-0.5">
                                {email && <span>{email}</span>}
                                {phone && <span>• {phone}</span>}
                              </div>
                              <div className="text-[11px] font-mono text-outline mt-0.5">ID: {ticket.id}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-lg py-md">
                          <span className="font-medium text-sm text-on-surface line-clamp-1 max-w-[200px]" title={evt?.title || 'Unknown Event'}>
                            {evt?.title || 'Unknown Event'}
                          </span>
                          <span className="text-xs text-secondary block mt-0.5">{evt?.date || '—'}</span>
                        </td>
                        <td className="px-lg py-md">
                          <span className="inline-flex items-center gap-1 bg-surface-container px-2.5 py-1 rounded-full text-xs font-semibold text-on-surface border border-outline-variant">
                            <span className="material-symbols-outlined text-[13px] text-primary">confirmation_number</span>
                            {tier}
                          </span>
                        </td>
                        <td className="px-lg py-md text-sm text-secondary">
                          {ticket.createdAt ? new Date(ticket.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                          <span className="block text-xs text-outline">
                            {ticket.createdAt ? new Date(ticket.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </td>
                        <td className="px-lg py-md">
                          {isCheckedIn ? (
                            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                              Checked In
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-surface-container text-secondary border border-outline-variant">
                              <span className="w-2 h-2 rounded-full bg-outline"></span>
                              Valid / Not Arrived
                            </div>
                          )}
                          {ticket.checkedInAt && (
                            <div className="text-[11px] text-emerald-600 mt-1">
                              at {new Date(ticket.checkedInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
