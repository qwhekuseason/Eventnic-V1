import { useState, useEffect } from 'react';
import { getFirestore, doc, getDoc, updateDoc } from 'firebase/firestore';
import { app } from '../config/firebase';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';
import { useEvents } from '../contexts/EventsContext';
import { confirmAction } from '../utils/confirmAction';

export interface SubAdmin {
  id: string;
  name: string;
  email: string;
  role: 'co_organizer' | 'scanner' | 'finance' | 'door_staff';
  assignedEventId?: string; // 'all' or specific event id
  addedAt: number;
}

const ROLE_INFO: Record<string, { label: string; desc: string; badgeColor: string }> = {
  co_organizer: {
    label: 'Co-Organizer',
    desc: 'Can edit event details, manage categories, and send broadcasts',
    badgeColor: 'bg-primary/10 text-primary border-primary/20',
  },
  scanner: {
    label: 'Check-In Scanner',
    desc: 'Authorized to scan tickets and check in attendees at venue doors',
    badgeColor: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
  },
  finance: {
    label: 'Finance & Analytics',
    desc: 'Access to ticket sales, daily revenue reports, and transactions',
    badgeColor: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
  },
  door_staff: {
    label: 'Door Staff / Assistant',
    desc: 'Lookup attendee names and verify ticket validity',
    badgeColor: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
  },
};

export default function OrganizerTeamManager() {
  const { user } = useAuth();
  const { events } = useEvents();
  const [subAdmins, setSubAdmins] = useState<SubAdmin[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');

  // Form states
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminRole, setAdminRole] = useState<'co_organizer' | 'scanner' | 'finance' | 'door_staff'>('co_organizer');
  const [assignedEventId, setAssignedEventId] = useState('all');

  const db = getFirestore(app);
  const myEvents = events.filter(e => e.organizerEmail?.toLowerCase() === user?.email?.toLowerCase());

  useEffect(() => {
    let cancelled = false;
    async function loadTeam() {
      if (!user) return;
      try {
        const userRef = doc(db, 'users', user.id);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const data = userSnap.data();
          if (!cancelled) {
            setSubAdmins(data.subAdmins || []);
          }
        }
      } catch (err) {
        console.error('Failed to load sub-admins:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadTeam();
    return () => { cancelled = true; };
  }, [user, db]);

  const handleAddSubAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminEmail.trim()) {
      toast.error('Email is required');
      return;
    }

    setSaving(true);
    setFeedback('');

    try {
      const newAdmin: SubAdmin = {
        id: 'admin_' + Math.random().toString(36).substring(2, 9),
        name: adminName.trim() || adminEmail.split('@')[0],
        email: adminEmail.trim().toLowerCase(),
        role: adminRole,
        assignedEventId,
        addedAt: Date.now(),
      };

      const updated = [...subAdmins, newAdmin];

      // Update Organizer's profile document
      const userRef = doc(db, 'users', user!.id);
      await updateDoc(userRef, { subAdmins: updated });

      // Sync to Firestore events for this organizer so that rules & context pick up coAdmins immediately
      for (const ev of myEvents) {
        if (assignedEventId === 'all' || assignedEventId === ev.id) {
          try {
            const evRef = doc(db, 'events', ev.id);
            const currentCoAdmins = ev.coAdmins || [];
            if (!currentCoAdmins.some(a => a.email.toLowerCase() === newAdmin.email)) {
              await updateDoc(evRef, {
                coAdmins: [...currentCoAdmins, { id: newAdmin.id, email: newAdmin.email, name: newAdmin.name, role: newAdmin.role, addedAt: newAdmin.addedAt }]
              });
            }
          } catch (evErr) {
            console.warn('Failed to sync sub-admin to event:', evErr);
          }
        }
      }

      setSubAdmins(updated);
      setAdminName('');
      setAdminEmail('');
      setAdminRole('co_organizer');
      setShowAddModal(false);
      setFeedback('Sub-admin added successfully!');
      setTimeout(() => setFeedback(''), 4000);
    } catch (err: any) {
      console.error('Error adding sub-admin:', err);
      toast.error(err.message || 'Failed to add sub-admin');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (adminId: string) => {
    const adminToRemove = subAdmins.find(a => a.id === adminId);
    if (!(await confirmAction({
      title: `Remove ${adminToRemove?.name || adminToRemove?.email || 'this team member'}?`,
      description: 'They lose access to your events immediately. You can add them again later.',
      confirmLabel: 'Remove',
      destructive: true,
    }))) return;
    try {
      const updated = subAdmins.filter(a => a.id !== adminId);
      const userRef = doc(db, 'users', user!.id);
      await updateDoc(userRef, { subAdmins: updated });

      // Clean up from events
      if (adminToRemove) {
        for (const ev of myEvents) {
          try {
            const evRef = doc(db, 'events', ev.id);
            const currentCoAdmins = ev.coAdmins || [];
            const filtered = currentCoAdmins.filter(a => a.email.toLowerCase() !== adminToRemove.email.toLowerCase());
            await updateDoc(evRef, { coAdmins: filtered });
          } catch (err) {
            // The team list is already updated; a stale co-admin entry on one event is non-fatal.
            console.warn('Could not remove sub-admin from event', ev.id, err);
          }
        }
      }

      setSubAdmins(updated);
    } catch (err) {
      console.error('Error removing sub-admin:', err);
      toast.error('Failed to remove sub-admin');
    }
  };

  return (
    <div className="bg-surface rounded-2xl border border-outline-variant shadow-sm overflow-hidden p-xl">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-md mb-xl pb-lg border-b border-outline-variant">
        <div>
          <div className="flex items-center gap-xs">
            <span className="material-symbols-outlined text-primary text-[24px]">manage_accounts</span>
            <h2 className="text-[18px] font-bold text-on-surface">Team &amp; Sub-Admins</h2>
          </div>
          <p className="text-secondary font-body-sm mt-0.5">
            Add smaller admins under your account to help scan tickets, manage events, or view financial reports.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="flex items-center gap-xs bg-primary text-white px-lg py-sm rounded-full font-bold shadow-md hover:brightness-110 active:scale-95 transition-all text-sm shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">person_add</span>
          Add Sub-Admin
        </button>
      </div>

      {feedback && (
        <div className="mb-lg p-md bg-emerald-500/10 border border-emerald-500/30 rounded-2xl text-emerald-700 text-sm font-bold flex items-center gap-xs">
          <span className="material-symbols-outlined text-[18px]">check_circle</span>
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="text-center py-xl text-secondary text-sm">Loading team...</div>
      ) : subAdmins.length === 0 ? (
        <div className="text-center py-xl bg-surface border border-dashed border-outline-variant rounded-2xl p-lg">
          <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center text-primary mx-auto mb-sm">
            <span className="material-symbols-outlined text-[28px]">group_add</span>
          </div>
          <h3 className="font-bold text-on-surface text-base mb-xs">No Sub-Admins Added Yet</h3>
          <p className="text-secondary text-sm max-w-[28rem] mx-auto mb-md">
            Assign team members like ticket scanners at the entrance, assistant co-organizers, or finance managers under you.
          </p>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="text-primary font-bold text-sm hover:underline inline-flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[16px]">add</span> Add your first team member
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-md">
          {subAdmins.map((admin) => {
            const roleMeta = ROLE_INFO[admin.role] || ROLE_INFO.co_organizer;
            const assignedEv = events.find(e => e.id === admin.assignedEventId);
            return (
              <div
                key={admin.id}
                className="bg-surface border border-outline-variant rounded-2xl p-lg flex flex-col justify-between hover:border-primary/40 transition-colors shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-sm mb-sm">
                    <div className="flex items-center gap-sm">
                      <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-base">
                        {admin.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h4 className="font-bold text-on-surface text-base leading-tight">{admin.name}</h4>
                        <span className="text-secondary text-xs">{admin.email}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove(admin.id)}
                      title="Remove sub-admin"
                      className="text-secondary hover:text-error transition-colors p-1"
                    >
                      <span className="material-symbols-outlined text-[18px]">delete</span>
                    </button>
                  </div>

                  <div className="mb-sm">
                    <span className={`inline-block px-sm py-0.5 rounded-full text-xs font-bold border ${roleMeta.badgeColor}`}>
                      {roleMeta.label}
                    </span>
                  </div>
                  <p className="text-secondary text-xs leading-relaxed mb-sm">
                    {roleMeta.desc}
                  </p>
                </div>

                <div className="pt-sm border-t border-outline-variant flex items-center justify-between text-[11px] text-secondary">
                  <span>Scope: {admin.assignedEventId === 'all' ? 'All Events' : (assignedEv?.title || 'Specific Event')}</span>
                  <span>Added {new Date(admin.addedAt).toLocaleDateString()}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Sub-Admin Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm p-margin">
          <div className="bg-surface rounded-2xl border border-outline-variant shadow-2xl max-w-[32rem] w-full p-xl relative">
            <div className="flex justify-between items-center mb-lg pb-sm border-b border-outline-variant">
              <div className="flex items-center gap-sm">
                <span className="material-symbols-outlined text-primary text-[24px]">person_add</span>
                <h3 className="text-[18px] font-bold text-on-surface">Add Sub-Admin</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-secondary hover:text-on-surface p-1"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleAddSubAdmin} className="space-y-md">
              <div>
                <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">Sub-Admin Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Kwame Mensah"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full bg-surface border border-outline-variant rounded-xl p-md text-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="admin@example.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full bg-surface border border-outline-variant rounded-xl p-md text-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">Role &amp; Permissions</label>
                <select
                  value={adminRole}
                  onChange={(e) => setAdminRole(e.target.value as any)}
                  className="w-full bg-surface border border-outline-variant rounded-xl p-md text-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                >
                  <option value="co_organizer">Co-Organizer (Full event edit &amp; broadcasts)</option>
                  <option value="scanner">Check-In Scanner (Door QR verification)</option>
                  <option value="finance">Finance &amp; Analytics (Sales &amp; payouts viewer)</option>
                  <option value="door_staff">Door Staff / Assistant (Attendee list)</option>
                </select>
                <p className="text-[11px] text-secondary mt-1">{ROLE_INFO[adminRole]?.desc}</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">Assign to Event</label>
                <select
                  value={assignedEventId}
                  onChange={(e) => setAssignedEventId(e.target.value)}
                  className="w-full bg-surface border border-outline-variant rounded-xl p-md text-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                >
                  <option value="all">All My Events</option>
                  {myEvents.map((e) => (
                    <option key={e.id} value={e.id}>{e.title}</option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-sm pt-md border-t border-outline-variant mt-lg">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-lg py-sm rounded-full border border-outline-variant text-secondary text-sm font-bold hover:bg-surface-container"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-xl py-sm rounded-full bg-primary text-white text-sm font-bold shadow-md hover:brightness-110 disabled:opacity-50 flex items-center gap-xs"
                >
                  {saving ? 'Adding...' : 'Add Sub-Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
