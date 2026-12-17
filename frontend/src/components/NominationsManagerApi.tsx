/**
 * Nominations for one event on the Postgres API: open or close the public form, accept or
 * reject entries, and see which nominees have linked their profile by signing in.
 *
 * Nominees never get generated passwords: they sign in with the email or phone the organizer
 * entered (or the nomination carried), and the server links their profile at sign-in.
 */
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { api, errorMessage } from '../lib/api';
import { useEvents, type EventRecord } from '../contexts/EventsContext';
import { nomineeCode } from '../utils/eventFormat';

interface Nomination {
  id: string;
  categoryId: string;
  categoryName: string;
  nomineeName: string;
  nomineeEmail: string | null;
  nomineePhone: string | null;
  reason: string | null;
  submittedByName: string | null;
  submittedByEmail: string | null;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
}

type Tab = 'pending' | 'accepted' | 'rejected' | 'all';
const TABS: Array<[Tab, string]> = [['pending', 'Pending'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['all', 'All']];

const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export default function NominationsManagerApi({ eventId }: { eventId: string }) {
  const { getEvent, updateEvent, reloadEvents } = useEvents();
  const event = getEvent(eventId) as (EventRecord & { nominationsOpen?: boolean }) | undefined;
  const [items, setItems] = useState<Nomination[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('pending');
  const [busy, setBusy] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [editing, setEditing] = useState<{ id: string; email: string; phone: string } | null>(null);
  const [savingContact, setSavingContact] = useState(false);

  const load = useCallback(async () => {
    try {
      const { nominations } = await api<{ nominations: Nomination[] }>(`/api/events/${eventId}/nominations`);
      setItems(nominations);
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err, 'Nominations could not be loaded.'));
    }
  }, [eventId]);

  // Callers key this component by event, so a new event starts from the loading state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the request resolves
    void load();
  }, [load]);

  if (!event) return null;

  const open = Boolean(event.nominationsOpen);
  const link = `${window.location.origin}/event/${event.slug}/nominate`;
  const counts = { pending: 0, accepted: 0, rejected: 0, all: items?.length ?? 0 };
  for (const n of items ?? []) counts[n.status]++;
  const shown = (items ?? []).filter((n) => tab === 'all' || n.status === tab);
  const ballot = event.votingCategories.flatMap((c) => c.nominees.map((n) => ({ ...n, category: c.name })));

  const toggleOpen = async () => {
    setToggling(true);
    try {
      await updateEvent(event.id, { nominationsOpen: !open } as Partial<EventRecord>);
      toast.success(open ? 'Nominations closed' : 'Nominations are open');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not change nominations.'));
    } finally {
      setToggling(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Nomination link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  const decide = async (n: Nomination, decision: 'accept' | 'reject') => {
    setBusy(n.id);
    try {
      await api(`/api/events/${event.id}/nominations/${n.id}/${decision}`, { method: 'POST' });
      if (decision === 'accept') {
        await reloadEvents();
        toast.success(
          n.nomineeEmail || n.nomineePhone
            ? `${n.nomineeName} is on the ballot. They can sign in with ${n.nomineeEmail || n.nomineePhone} to follow their votes.`
            : `${n.nomineeName} is on the ballot.`,
          { duration: 6000 },
        );
      } else {
        toast.success('Nomination rejected');
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err, 'That didn’t work. Please try again.'));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const saveContact = async () => {
    if (!editing) return;
    const email = editing.email.trim().toLowerCase();
    const phone = editing.phone.trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.error('Enter a valid email address.');
      return;
    }
    setSavingContact(true);
    try {
      const votingCategories = event.votingCategories.map((c) => ({
        ...c,
        nominees: c.nominees.map((n) => (n.id === editing.id ? { ...n, email, phone } : n)),
      }));
      await updateEvent(event.id, { votingCategories });
      setEditing(null);
      toast.success('Contact saved. The nominee can sign in with it now.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save the contact.'));
    } finally {
      setSavingContact(false);
    }
  };

  return (
    <div className="space-y-xl">
      {/* Form status */}
      <section className="bg-surface border border-outline-variant rounded-2xl p-lg flex flex-col md:flex-row md:items-center gap-md">
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-on-surface flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${open ? 'bg-emerald-500' : 'bg-outline'}`} />
            {open ? 'Nominations are open' : 'Nominations are closed'}
          </p>
          <p className="text-[14px] text-on-surface-variant mt-1">
            {open ? 'Anyone with the link can nominate someone. You decide who goes on the ballot.' : 'Open the form to let the public suggest nominees.'}
          </p>
          {open && (
            <div className="mt-md flex items-center gap-2">
              <input readOnly value={link} aria-label="Nomination link" className="flex-1 min-w-0 h-10 text-[13px] font-mono" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" onClick={copyLink} className="h-10 px-3 rounded-xl border border-outline-variant text-[14px] font-semibold text-on-surface hover:bg-surface-container-low shrink-0">Copy</button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={toggleOpen}
          disabled={toggling || event.status !== 'published'}
          title={event.status !== 'published' ? 'Nominations open once the event is published' : undefined}
          className={`h-10 px-4 rounded-full text-[14px] font-semibold shrink-0 disabled:opacity-50 ${open ? 'border border-outline-variant text-on-surface hover:bg-surface-container-low' : 'bg-primary text-on-primary hover:bg-primary-container'}`}
        >
          {toggling ? 'Saving…' : open ? 'Close nominations' : 'Open nominations'}
        </button>
      </section>

      {/* Submissions */}
      <section>
        <div className="flex gap-2 overflow-x-auto mb-md [scrollbar-width:none]" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`shrink-0 h-9 px-3.5 rounded-lg text-[14px] font-medium ${tab === id ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:bg-surface-container'}`}
            >
              {label} <span className="tabular-nums opacity-70">{counts[id]}</span>
            </button>
          ))}
        </div>

        {loadError ? (
          <div className="rounded-2xl border border-error/30 bg-error/5 p-lg text-center">
            <p className="text-on-surface">{loadError}</p>
            <button type="button" onClick={() => void load()} className="mt-sm text-primary font-semibold">Try again</button>
          </div>
        ) : items === null ? (
          <div className="space-y-sm" aria-busy="true">
            {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-2xl bg-surface-container animate-pulse" />)}
          </div>
        ) : shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-outline-variant p-xl text-center text-on-surface-variant">
            {tab === 'pending' ? 'No nominations waiting for review.' : tab === 'all' ? 'No nominations yet.' : `No ${tab} nominations.`}
          </p>
        ) : (
          <ul className="space-y-sm">
            {shown.map((n) => (
              <li key={n.id} className="bg-surface border border-outline-variant rounded-2xl p-lg flex flex-col sm:flex-row gap-md">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-on-surface">{n.nomineeName}</h3>
                    <span className="text-[12px] font-medium px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant">{n.categoryName}</span>
                    {n.status !== 'pending' && (
                      <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-md ${n.status === 'accepted' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-error/10 text-error'}`}>
                        {n.status === 'accepted' ? 'On the ballot' : 'Rejected'}
                      </span>
                    )}
                  </div>
                  {n.reason && <p className="text-[14px] text-on-surface-variant mt-1 whitespace-pre-line break-words">{n.reason}</p>}
                  <p className="text-[13px] text-on-surface-variant mt-2 break-words">
                    {[n.nomineeEmail, n.nomineePhone].filter(Boolean).join(', ') || 'No contact given'}
                    {' · '}Sent {when(n.createdAt)}{n.submittedByName ? ` by ${n.submittedByName}` : ''}
                  </p>
                </div>
                {n.status === 'pending' && (
                  <div className="flex sm:flex-col gap-2 shrink-0">
                    <button type="button" disabled={busy === n.id} onClick={() => decide(n, 'accept')} className="btn-primary !min-h-10 flex-1">
                      {busy === n.id ? 'Saving…' : 'Accept'}
                    </button>
                    <button type="button" disabled={busy === n.id} onClick={() => decide(n, 'reject')} className="h-10 px-4 rounded-xl border border-outline-variant text-[14px] font-semibold text-on-surface hover:bg-surface-container-low flex-1">
                      Reject
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Ballot and sign-in status */}
      <section>
        <h2 className="text-[18px] font-bold text-on-surface">Nominees on the ballot</h2>
        <p className="text-[14px] text-on-surface-variant mb-md">
          Nominees follow their votes by signing in with the email or phone listed here. No passwords to share.
        </p>
        {ballot.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-outline-variant p-xl text-center text-on-surface-variant">No nominees yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-outline-variant">
            <table className="w-full text-[14px]">
              <thead className="bg-surface-container-low text-on-surface-variant text-left">
                <tr>
                  <th className="px-md py-2 font-medium">Code</th>
                  <th className="px-md py-2 font-medium">Nominee</th>
                  <th className="px-md py-2 font-medium">Signs in with</th>
                  <th className="px-md py-2 font-medium">Status</th>
                  <th className="px-md py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {ballot.map((n) => {
                  const contact = [n.email, n.phone].filter(Boolean).join(', ');
                  if (editing?.id === n.id) {
                    return (
                      <tr key={n.id} className="bg-surface-container-low">
                        <td className="px-md py-2 font-mono font-semibold text-on-surface align-top">{nomineeCode(n)}</td>
                        <td className="px-md py-2 align-top text-on-surface">{n.name}</td>
                        <td className="px-md py-2" colSpan={2}>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input type="email" aria-label={`${n.name}'s email`} placeholder="Email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} className="h-10 flex-1 min-w-0" />
                            <input type="tel" aria-label={`${n.name}'s phone`} placeholder="Phone, e.g. 024 123 4567" value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} className="h-10 flex-1 min-w-0" />
                          </div>
                          {n.claimed && <p className="text-[12px] text-on-surface-variant mt-1">Changing this unlinks the account that signed in.</p>}
                        </td>
                        <td className="px-md py-2 align-top whitespace-nowrap">
                          <button type="button" onClick={saveContact} disabled={savingContact} className="btn-primary !min-h-10 !px-3">{savingContact ? 'Saving…' : 'Save'}</button>
                          <button type="button" onClick={() => setEditing(null)} disabled={savingContact} className="h-10 px-3 text-[14px] font-medium text-on-surface-variant hover:text-on-surface">Cancel</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={n.id}>
                      <td className="px-md py-2 font-mono font-semibold text-on-surface">{nomineeCode(n)}</td>
                      <td className="px-md py-2">
                        <span className="text-on-surface">{n.name}</span>
                        <span className="block text-[12px] text-on-surface-variant">{n.category}</span>
                      </td>
                      <td className="px-md py-2 text-on-surface-variant break-all">{contact || '—'}</td>
                      <td className="px-md py-2">
                        {n.claimed ? (
                          <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">Signed in</span>
                        ) : contact ? (
                          <span className="text-[12px] font-medium px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant">Not yet</span>
                        ) : (
                          <span className="text-[12px] font-medium text-on-surface-variant">Add an email or phone</span>
                        )}
                      </td>
                      <td className="px-md py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setEditing({ id: n.id, email: n.email || '', phone: n.phone || '' })}
                          className="text-[13px] font-semibold text-primary hover:underline"
                          aria-label={`Edit ${n.name}'s contact`}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
