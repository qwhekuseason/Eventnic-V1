import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { PageHeader } from '../../components/DashboardShell';
import { errorMessage } from '../../lib/api';
import { adminApi, type AdminUser } from '../../lib/platformApi';
import { confirmAction, promptText } from '../../utils/confirmAction';

const FILTERS = [
  { id: 'review', label: 'Organizers to verify', q: { role: 'ORGANIZER', verification: 'PENDING' } },
  { id: 'all', label: 'Everyone', q: {} },
  { id: 'ORGANIZER', label: 'Organizers', q: { role: 'ORGANIZER' } },
  { id: 'VENDOR', label: 'Vendors', q: { role: 'VENDOR' } },
  { id: 'NOMINEE', label: 'Nominees', q: { role: 'NOMINEE' } },
  { id: 'VOTER', label: 'Voters', q: { role: 'VOTER' } },
  { id: 'suspended', label: 'Suspended', q: { status: 'suspended' } },
] as const;

const ROLE_LABEL: Record<AdminUser['role'], string> = { ADMIN: 'Admin', ORGANIZER: 'Organizer', NOMINEE: 'Nominee', VOTER: 'Voter', VENDOR: 'Vendor' };
const VERIFY: Record<AdminUser['verificationStatus'], { label: string; cls: string }> = {
  PENDING: { label: 'Waiting for review', cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  VERIFIED: { label: 'Verified', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  REJECTED: { label: 'Not verified', cls: 'bg-error/10 text-error' },
};

export default function AdminUsersApi() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('review');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (more: string | null) => {
    try {
      const f = FILTERS.find((x) => x.id === filter)!;
      const page = await adminApi.users({ ...f.q, q: q || undefined, cursor: more });
      setUsers((prev) => (more && prev ? [...prev, ...page.users] : page.users));
      setCursor(page.nextCursor);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'People could not be loaded.'));
    }
  }, [filter, q]);

  useEffect(() => {
    // Reloading from the API whenever the filter or search changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUsers(null);
    void load(null);
  }, [load]);

  const change = async (u: AdminUser, body: Parameters<typeof adminApi.updateUser>[1], done: string) => {
    setBusyId(u.id);
    try {
      const updated = await adminApi.updateUser(u.id, body);
      setUsers((prev) => prev?.map((x) => (x.id === u.id ? updated : x)) ?? null);
      toast.success(done);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const verify = (u: AdminUser) => change(u, { verificationStatus: 'VERIFIED' }, `${u.name} is verified. We emailed them.`);
  const decline = async (u: AdminUser) => {
    const note = await promptText({
      title: `Don't verify ${u.name}?`,
      description: 'They can update their details and ask again.',
      confirmLabel: 'Don’t verify',
      destructive: true,
      input: { label: 'Reason (sent to the organizer)', placeholder: 'e.g. The Ghana Card number does not match the name', required: true },
    });
    if (note !== null) await change(u, { verificationStatus: 'REJECTED', note }, 'Marked as not verified. We emailed them.');
  };
  const toggleSuspend = async (u: AdminUser) => {
    if (u.status === 'active') {
      const ok = await confirmAction({
        title: `Suspend ${u.name}?`,
        description: 'They are signed out everywhere at once and cannot sign in until you restore the account.',
        confirmLabel: 'Suspend',
        destructive: true,
      });
      if (!ok) return;
      await change(u, { status: 'suspended' }, `${u.name} is suspended.`);
    } else {
      await change(u, { status: 'active' }, `${u.name} can sign in again.`);
    }
  };

  return (
    <main className="max-w-[1200px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader back={{ to: '/admin', label: 'Admin' }} title="People" description="Verify organizers and suspend accounts." />

      <div className="flex flex-wrap gap-xs mb-md" role="tablist" aria-label="Filter">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}
            className={`px-md py-1.5 rounded-full text-sm font-semibold ${filter === f.id ? 'bg-primary text-white' : 'text-on-surface-variant hover:bg-surface-container'}`}>
            {f.label}
          </button>
        ))}
      </div>
      <form role="search" className="flex gap-sm mb-lg" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }}>
        <label htmlFor="people-search" className="sr-only">Search people</label>
        <input id="people-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or phone"
          className="flex-1 h-10 px-md rounded-xl border border-outline-variant bg-surface text-sm focus-visible:ring-2 focus-visible:ring-primary" />
        <button type="submit" className="btn-primary">Search</button>
      </form>

      {error ? (
        <p role="alert" className="text-error">{error}</p>
      ) : users === null ? (
        <div className="space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 !rounded-xl" />)}</div>
      ) : users.length === 0 ? (
        <p className="text-on-surface-variant py-xl text-center">{filter === 'review' && !q ? 'No organizers are waiting for verification.' : 'Nobody matches.'}</p>
      ) : (
        <ul className="bg-surface border border-outline-variant rounded-2xl divide-y divide-outline-variant">
          {users.map((u) => {
            const p = u.organizerProfile;
            return (
              <li key={u.id} className="p-md sm:px-lg flex flex-col md:flex-row md:items-center gap-md">
                <div className="flex items-center gap-md flex-1 min-w-0">
                  <span aria-hidden className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">{u.name.charAt(0).toUpperCase()}</span>
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface truncate">
                      {u.name} <span className="text-xs font-semibold text-on-surface-variant ml-1">{ROLE_LABEL[u.role]}</span>
                      {u.status === 'suspended' && <span className="ml-2 text-xs font-bold text-error">Suspended</span>}
                    </p>
                    <p className="text-sm text-on-surface-variant truncate">
                      {[u.email, u.phone].filter(Boolean).join(' · ')}
                      {u.email && !u.emailVerified ? ' (email not confirmed)' : ''}
                    </p>
                    {u.role === 'ORGANIZER' && (
                      <p className="text-xs text-on-surface-variant mt-0.5">
                        {p?.companyName || p?.ghanaCardNumber
                          ? [p.companyName, p.registrationNumber && `Reg. ${p.registrationNumber}`, p.ghanaCardNumber && `Ghana Card ${p.ghanaCardNumber}`].filter(Boolean).join(' · ')
                          : 'No business details added yet'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-sm flex-wrap md:justify-end">
                  {u.role === 'ORGANIZER' && <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${VERIFY[u.verificationStatus].cls}`}>{VERIFY[u.verificationStatus].label}</span>}
                  {u.role === 'ORGANIZER' && u.verificationStatus !== 'VERIFIED' && (
                    <button type="button" disabled={busyId === u.id} onClick={() => verify(u)} className="h-9 px-3 rounded-lg bg-primary text-white text-sm font-semibold disabled:opacity-50">Verify</button>
                  )}
                  {u.role === 'ORGANIZER' && u.verificationStatus === 'PENDING' && (
                    <button type="button" disabled={busyId === u.id} onClick={() => decline(u)} className="h-9 px-3 rounded-lg text-sm font-semibold text-error hover:bg-error/10 disabled:opacity-50">Don’t verify</button>
                  )}
                  {u.role !== 'ADMIN' && (
                    <button type="button" disabled={busyId === u.id} onClick={() => toggleSuspend(u)}
                      className={`h-9 px-3 rounded-lg text-sm font-semibold disabled:opacity-50 ${u.status === 'suspended' ? 'text-primary hover:bg-primary/10' : 'text-error hover:bg-error/10'}`}>
                      {u.status === 'suspended' ? 'Restore' : 'Suspend'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {cursor && users && (
        <div className="text-center mt-lg">
          <button type="button" onClick={() => load(cursor)} className="btn-outline">Load more</button>
        </div>
      )}
    </main>
  );
}
