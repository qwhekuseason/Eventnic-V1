import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { errorMessage } from '../lib/api';
import {
  adminApi, describeDestination, payoutApi,
  type Balance, type FinanceSettings, type PayoutMethod, type Withdrawal, type WithdrawalStatus,
} from '../lib/platformApi';
import { confirmAction, promptText } from '../utils/confirmAction';

const GHANA_BANKS = [
  'GCB Bank', 'Ecobank Ghana', 'Stanbic Bank', 'Absa Bank Ghana', 'Fidelity Bank Ghana', 'Zenith Bank Ghana',
  'Standard Chartered', 'CalBank', 'Access Bank Ghana', 'Agricultural Development Bank (ADB)',
];

const cedis = (n: number) => `GH₵ ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

const STATUS_STYLE: Record<WithdrawalStatus, string> = {
  pending: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  approved: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  paid: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-error/10 text-error',
};
const STATUS_LABEL: Record<WithdrawalStatus, string> = { pending: 'Requested', approved: 'Sending', paid: 'Paid', rejected: 'Declined' };

const input = 'w-full h-11 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary text-sm';
const label = 'block text-sm font-semibold text-on-surface mb-xs';
const card = 'bg-surface border border-outline-variant rounded-2xl p-lg';

function StatusPill({ status }: { status: WithdrawalStatus }) {
  return <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

// ---------------------------------------------------------------------------
// Organizer
// ---------------------------------------------------------------------------
function OrganizerPayouts() {
  const [balance, setBalance] = useState<Balance | null>(null);
  const [method, setMethod] = useState<PayoutMethod | null>(null);
  const [history, setHistory] = useState<Withdrawal[]>([]);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [b, m, h] = await Promise.all([payoutApi.balance(), payoutApi.method(), payoutApi.withdrawals()]);
      setBalance(b);
      setMethod(m);
      setHistory(h);
      setEditing(!m);
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err, 'Your payouts could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    // Loading from the API on mount (an external system).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (loadError) {
    return (
      <div className={`${card} text-center`}>
        <p className="text-on-surface font-semibold">{loadError}</p>
        <button type="button" onClick={load} className="mt-md px-lg py-2 rounded-xl bg-primary text-white text-sm font-bold">Try again</button>
      </div>
    );
  }
  if (!balance) {
    return <div className="grid sm:grid-cols-4 gap-md" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-2xl bg-surface-container animate-pulse" />)}</div>;
  }

  return (
    <div className="space-y-xl">
      <section aria-label="Balance" className="grid grid-cols-2 lg:grid-cols-4 gap-md">
        <div className="col-span-2 lg:col-span-1 rounded-2xl p-lg bg-primary text-white">
          <p className="text-sm opacity-90">Available to withdraw</p>
          <p className="text-[28px] font-bold leading-tight mt-1">{cedis(balance.available)}</p>
        </div>
        <div className={card}>
          <p className="text-sm text-secondary">On hold</p>
          <p className="text-[20px] font-bold text-on-surface mt-1">{cedis(balance.onHold)}</p>
          <p className="text-xs text-secondary mt-1">Unlocks when each event ends</p>
        </div>
        <div className={card}>
          <p className="text-sm text-secondary">Being sent</p>
          <p className="text-[20px] font-bold text-on-surface mt-1">{cedis(balance.inProgress)}</p>
        </div>
        <div className={card}>
          <p className="text-sm text-secondary">Paid out</p>
          <p className="text-[20px] font-bold text-on-surface mt-1">{cedis(balance.withdrawn)}</p>
        </div>
      </section>

      <div className="grid lg:grid-cols-[1fr_1.1fr] gap-xl items-start">
        <div className="space-y-xl">
          <WithdrawForm balance={balance} method={method} onEditMethod={() => setEditing(true)} onDone={load} />
          {editing
            ? <PayoutMethodForm current={method} onSaved={(m) => { setMethod(m); setEditing(false); }} onCancel={method ? () => setEditing(false) : undefined} />
            : (
              <div className={`${card} flex items-center justify-between gap-md`}>
                <div className="min-w-0">
                  <p className="text-sm text-secondary">We send your money to</p>
                  <p className="font-semibold text-on-surface truncate">{describeDestination(method)}</p>
                </div>
                <button type="button" onClick={() => setEditing(true)} className="text-sm font-bold text-primary hover:underline shrink-0">Change</button>
              </div>
            )}
        </div>

        <div className="space-y-xl">
          {balance.events.length > 0 && (
            <section className={card}>
              <h2 className="text-[16px] font-bold text-on-surface">Earnings by event</h2>
              <p className="text-sm text-secondary mb-md">After Eventnic's fee. Ticket money unlocks the day after the event; vote money when voting closes.</p>
              <ul className="divide-y divide-outline-variant">
                {balance.events.map((e) => (
                  <li key={e.eventId} className="py-sm flex items-center justify-between gap-md text-sm">
                    <span className="min-w-0 truncate text-on-surface">{e.title}</span>
                    <span className="text-right shrink-0">
                      <span className="font-semibold text-on-surface">{cedis(e.earned)}</span>
                      {e.onHold > 0 && e.releasesAt
                        ? <span className="block text-xs text-secondary">{cedis(e.onHold)} unlocks {day(e.releasesAt)}</span>
                        : <span className="block text-xs text-emerald-700 dark:text-emerald-300">Unlocked</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={card}>
            <h2 className="text-[16px] font-bold text-on-surface mb-md">Withdrawal history</h2>
            {history.length === 0 ? (
              <p className="text-sm text-secondary">No withdrawals yet.</p>
            ) : (
              <ul className="divide-y divide-outline-variant">
                {history.map((w) => (
                  <li key={w.id} className="py-sm flex items-start justify-between gap-md text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold text-on-surface">{cedis(w.amount)}</p>
                      <p className="text-xs text-secondary">{when(w.requestedAt)} · {describeDestination(w.destination)}</p>
                      {w.note && <p className="text-xs text-secondary mt-0.5">{w.status === 'paid' ? 'Reference' : 'Note'}: {w.note}</p>}
                    </div>
                    <StatusPill status={w.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function WithdrawForm({ balance, method, onEditMethod, onDone }: { balance: Balance; method: PayoutMethod | null; onEditMethod: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const value = Number(amount);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!method) { onEditMethod(); return; }
    if (!(value >= balance.minWithdrawal)) { setError(`The smallest withdrawal is GH₵ ${balance.minWithdrawal}.`); return; }
    if (value > balance.available) { setError(`You can withdraw up to ${cedis(balance.available)} right now.`); return; }
    if (!(await confirmAction({ title: `Withdraw ${cedis(value)}?`, description: `We'll send it to ${describeDestination(method)}. Payouts are usually sent within 2 working days.`, confirmLabel: 'Request withdrawal' }))) return;
    setBusy(true);
    try {
      await payoutApi.request(Math.round(value * 100) / 100);
      toast.success('Withdrawal requested. We will email you when it is sent.');
      setAmount('');
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={card} noValidate>
      <h2 className="text-[16px] font-bold text-on-surface">Request a withdrawal</h2>
      {balance.available < balance.minWithdrawal ? (
        <p className="text-sm text-secondary mt-xs">
          {balance.onHold > 0
            ? `Nothing to withdraw yet. ${cedis(balance.onHold)} unlocks after your events end.`
            : 'Nothing to withdraw yet. Your earnings show here once tickets or votes sell.'}
        </p>
      ) : (
        <>
          <label htmlFor="withdraw-amount" className={`${label} mt-md`}>Amount (GH₵)</label>
          <div className="flex gap-sm">
            <input id="withdraw-amount" type="number" inputMode="decimal" min={balance.minWithdrawal} max={balance.available} step="0.01"
              value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={input} aria-describedby="withdraw-help" />
            <button type="button" onClick={() => setAmount(String(balance.available))} className="px-md rounded-xl border border-outline-variant text-sm font-semibold text-on-surface hover:bg-surface-container shrink-0">All</button>
          </div>
          <p id="withdraw-help" className="text-xs text-secondary mt-xs">Up to {cedis(balance.available)}. Minimum GH₵ {balance.minWithdrawal}.</p>
          {error && <p role="alert" className="text-sm text-error mt-sm">{error}</p>}
          <button type="submit" disabled={busy || !amount} className="mt-md w-full h-11 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">
            {busy ? 'Requesting…' : method ? 'Request withdrawal' : 'Add payout details first'}
          </button>
        </>
      )}
    </form>
  );
}

function PayoutMethodForm({ current, onSaved, onCancel }: { current: PayoutMethod | null; onSaved: (m: PayoutMethod) => void; onCancel?: () => void }) {
  const [type, setType] = useState<'momo' | 'bank'>(current?.type ?? 'momo');
  const [provider, setProvider] = useState<'MTN' | 'Telecel' | 'AT'>(current?.type === 'momo' ? current.momoProvider : 'MTN');
  const [bankName, setBankName] = useState(current?.type === 'bank' ? current.bankName : GHANA_BANKS[0]);
  const [accountNumber, setAccountNumber] = useState(current?.accountNumber ?? '');
  const [accountName, setAccountName] = useState(current?.accountName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body: PayoutMethod = type === 'momo'
        ? { type, momoProvider: provider, accountNumber: accountNumber.trim(), accountName: accountName.trim() }
        : { type, bankName, accountNumber: accountNumber.trim(), accountName: accountName.trim() };
      onSaved(await payoutApi.saveMethod(body));
      toast.success('Payout details saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className={card}>
      <h2 className="text-[16px] font-bold text-on-surface">Where should we send your money?</h2>
      <div role="radiogroup" aria-label="Payout type" className="grid grid-cols-2 gap-sm mt-md">
        {(['momo', 'bank'] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
            className={`h-11 rounded-xl border text-sm font-semibold ${type === t ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface hover:bg-surface-container'}`}>
            {t === 'momo' ? 'Mobile money' : 'Bank account'}
          </button>
        ))}
      </div>
      {type === 'momo' ? (
        <div className="mt-md">
          <label htmlFor="momo-network" className={label}>Network</label>
          <select id="momo-network" value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)} className={input}>
            <option value="MTN">MTN MoMo</option>
            <option value="Telecel">Telecel Cash</option>
            <option value="AT">AT Money</option>
          </select>
        </div>
      ) : (
        <div className="mt-md">
          <label htmlFor="bank-name" className={label}>Bank</label>
          <select id="bank-name" value={bankName} onChange={(e) => setBankName(e.target.value)} className={input}>
            {GHANA_BANKS.map((b) => <option key={b}>{b}</option>)}
          </select>
        </div>
      )}
      <div className="mt-md">
        <label htmlFor="account-number" className={label}>{type === 'momo' ? 'Mobile money number' : 'Account number'}</label>
        <input id="account-number" required inputMode="numeric" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)}
          placeholder={type === 'momo' ? '024 123 4567' : '1441001234567'} className={input} />
      </div>
      <div className="mt-md">
        <label htmlFor="account-name" className={label}>Name on the account</label>
        <input id="account-name" required value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="Kwame Mensah" className={input} />
        <p className="text-xs text-secondary mt-xs">It must match the registered name, or the transfer may be delayed.</p>
      </div>
      {error && <p role="alert" className="text-sm text-error mt-sm">{error}</p>}
      <div className="flex gap-sm mt-md">
        <button type="submit" disabled={busy} className="flex-1 h-11 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">{busy ? 'Saving…' : 'Save payout details'}</button>
        {onCancel && <button type="button" onClick={onCancel} className="px-lg h-11 rounded-xl border border-outline-variant text-sm font-semibold">Cancel</button>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
const FILTERS: Array<{ id: WithdrawalStatus | 'all'; label: string }> = [
  { id: 'pending', label: 'To review' }, { id: 'approved', label: 'Sending' }, { id: 'paid', label: 'Paid' }, { id: 'rejected', label: 'Declined' }, { id: 'all', label: 'All' },
];

function AdminPayouts() {
  const [filter, setFilter] = useState<WithdrawalStatus | 'all'>('pending');
  const [rows, setRows] = useState<Withdrawal[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (f: WithdrawalStatus | 'all') => {
    try {
      setRows(await adminApi.withdrawals(f === 'all' ? undefined : f));
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Withdrawals could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(filter);
  }, [filter, load]);

  const act = async (w: Withdrawal, action: 'approve' | 'reject' | 'paid') => {
    let note: string | undefined;
    if (action === 'paid') {
      const text = await promptText({
        title: `Mark ${cedis(w.amount)} to ${w.organizer?.name} as paid?`,
        description: `Send it to ${describeDestination(w.destination)} first, then enter the transaction ID. The organizer gets it by email.`,
        confirmLabel: 'Mark as paid',
        input: { label: 'MoMo or bank transaction ID', placeholder: 'e.g. 52741983650', required: true },
      });
      if (text === null) return;
      note = text;
    } else if (action === 'reject') {
      const text = await promptText({
        title: `Decline ${cedis(w.amount)} for ${w.organizer?.name}?`,
        description: 'The amount goes back into their available balance.',
        confirmLabel: 'Decline',
        destructive: true,
        input: { label: 'Reason (sent to the organizer)', placeholder: 'e.g. The account name does not match', required: true },
      });
      if (text === null) return;
      note = text;
    }
    setBusyId(w.id);
    try {
      await adminApi.decideWithdrawal(w.id, action, note);
      toast.success(action === 'paid' ? 'Marked as paid.' : action === 'approve' ? 'Approved. Send the money, then mark it as paid.' : 'Withdrawal declined.');
      await load(filter);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-md mb-md">
        <h2 className="text-[16px] font-bold text-on-surface">Withdrawal requests</h2>
        <div role="tablist" aria-label="Filter" className="flex flex-wrap gap-xs">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} type="button" onClick={() => setFilter(f.id)}
              className={`px-md py-1.5 rounded-full text-sm font-semibold ${filter === f.id ? 'bg-primary text-white' : 'text-secondary hover:bg-surface-container'}`}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-error">{error}</p>
        : rows === null ? <div className="h-32 rounded-xl bg-surface-container animate-pulse" aria-busy="true" />
          : rows.length === 0 ? <p className="text-sm text-secondary py-lg text-center">Nothing here.</p>
            : (
              <div className="overflow-x-auto -mx-lg">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-secondary border-b border-outline-variant">
                      <th className="px-lg py-sm font-semibold">Organizer</th>
                      <th className="px-lg py-sm font-semibold">Amount</th>
                      <th className="px-lg py-sm font-semibold">Send to</th>
                      <th className="px-lg py-sm font-semibold">Status</th>
                      <th className="px-lg py-sm"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant">
                    {rows.map((w) => (
                      <tr key={w.id} className="align-top">
                        <td className="px-lg py-sm">
                          <p className="font-semibold text-on-surface">{w.organizer?.name}</p>
                          <p className="text-xs text-secondary">{w.organizer?.email ?? w.organizer?.phone}</p>
                          <p className="text-xs text-secondary">{when(w.requestedAt)}</p>
                        </td>
                        <td className="px-lg py-sm font-bold text-on-surface whitespace-nowrap">{cedis(w.amount)}</td>
                        <td className="px-lg py-sm text-secondary">{describeDestination(w.destination)}{w.note && <span className="block text-xs mt-0.5">Note: {w.note}</span>}</td>
                        <td className="px-lg py-sm"><StatusPill status={w.status} /></td>
                        <td className="px-lg py-sm">
                          <div className="flex justify-end gap-sm whitespace-nowrap">
                            {w.status === 'pending' && <button type="button" disabled={busyId === w.id} onClick={() => act(w, 'approve')} className="text-sm font-bold text-primary hover:underline disabled:opacity-50">Approve</button>}
                            {(w.status === 'pending' || w.status === 'approved') && (
                              <>
                                <button type="button" disabled={busyId === w.id} onClick={() => act(w, 'paid')} className="text-sm font-bold text-emerald-700 dark:text-emerald-300 hover:underline disabled:opacity-50">Mark as paid</button>
                                <button type="button" disabled={busyId === w.id} onClick={() => act(w, 'reject')} className="text-sm font-bold text-error hover:underline disabled:opacity-50">Decline</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
    </section>
  );
}

function PlatformFees() {
  const [fees, setFees] = useState<FinanceSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    adminApi.finance().then(setFees).catch((err) => setError(errorMessage(err, 'Fees could not be loaded.')));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fees) return;
    setBusy(true);
    setError('');
    try {
      setFees(await adminApi.saveFinance(fees));
      toast.success('Fees saved. New orders use them straight away.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!fees) return <section className={card}>{error ? <p role="alert" className="text-sm text-error">{error}</p> : <div className="h-40 rounded-xl bg-surface-container animate-pulse" />}</section>;
  const field = (key: keyof FinanceSettings, text: string, help: string, step: string) => (
    <div>
      <label htmlFor={`fee-${key}`} className={label}>{text}</label>
      <input id={`fee-${key}`} type="number" min="0" max={key === 'vendorListingFee' ? 100000 : 50} step={step} value={fees[key]}
        onChange={(e) => setFees({ ...fees, [key]: Number(e.target.value) })} className={input} />
      <p className="text-xs text-secondary mt-xs">{help}</p>
    </div>
  );
  return (
    <form onSubmit={save} className={`${card} space-y-md`}>
      <h2 className="text-[16px] font-bold text-on-surface">Platform fees</h2>
      {field('ticketFeePercent', 'Ticket fee (%)', 'Taken from each ticket sale. Up to 50%.', '0.1')}
      {field('voteFeePercent', 'Vote fee (%)', 'Taken from each paid vote. Up to 50%.', '0.1')}
      {field('vendorListingFee', 'Listing fee (GH₵, once per listing)', 'Set 0 to make marketplace listings free.', '1')}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <button type="submit" disabled={busy} className="w-full h-11 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50">{busy ? 'Saving…' : 'Save fees'}</button>
    </form>
  );
}

export default function PayoutSettingsApi() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  return (
    <main className="pt-lg md:pt-xl pb-xxl">
      <div className="max-w-container-max mx-auto px-margin">
        <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight">{isAdmin ? 'Payouts and fees' : 'Payouts'}</h1>
        <p className="text-secondary mt-1 mb-xl max-w-[60ch]">
          {isAdmin
            ? 'Send organizers their money, then mark each request as paid with the transaction ID.'
            : 'Your earnings after Eventnic’s fee. Request a withdrawal once an event is over.'}
        </p>
        {isAdmin ? (
          <div className="grid lg:grid-cols-[1fr_340px] gap-xl items-start">
            <AdminPayouts />
            <PlatformFees />
          </div>
        ) : <OrganizerPayouts />}
      </div>
    </main>
  );
}
