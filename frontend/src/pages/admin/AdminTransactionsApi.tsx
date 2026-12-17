import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/DashboardShell';
import { errorMessage } from '../../lib/api';
import { adminApi, type AdminOrder } from '../../lib/platformApi';

const cedis = (n: number) => `GH₵ ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KIND_LABEL: Record<AdminOrder['kind'], string> = { ticket: 'Tickets', vote: 'Votes', listing: 'Listing fee' };
const STATUS: Record<AdminOrder['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  pending: { label: 'Not paid yet', cls: 'bg-surface-container text-on-surface-variant' },
  failed: { label: 'Failed', cls: 'bg-surface-container text-on-surface-variant' },
  needs_refund: { label: 'Needs refund', cls: 'bg-error/10 text-error' },
  refunded: { label: 'Refunded', cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
};

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function AdminTransactionsApi() {
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('paid');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [orders, setOrders] = useState<AdminOrder[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (more: string | null) => {
    try {
      const page = await adminApi.orders({ kind: kind || undefined, status: status || undefined, q: q || undefined, cursor: more });
      setOrders((prev) => (more && prev ? [...prev, ...page.orders] : page.orders));
      setCursor(page.nextCursor);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Transactions could not be loaded.'));
    }
  }, [kind, status, q]);

  useEffect(() => {
    // Reloading from the API whenever a filter changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrders(null);
    void load(null);
  }, [load]);

  const more = async () => {
    setLoadingMore(true);
    await load(cursor);
    setLoadingMore(false);
  };

  const exportCsv = () => {
    if (!orders?.length) return;
    const head = ['Reference', 'Type', 'Status', 'Channel', 'Event', 'Buyer', 'Email', 'Phone', 'Quantity', 'Subtotal', 'Fee', 'Total', 'Created', 'Paid'];
    const rows = orders.map((o) => [o.reference, KIND_LABEL[o.kind], STATUS[o.status].label, o.channel, o.eventTitle, o.buyerName, o.buyerEmail, o.buyerPhone, o.quantity,
      o.subtotal.toFixed(2), o.fee.toFixed(2), o.total.toFixed(2), new Date(o.createdAt).toISOString(), o.paidAt ? new Date(o.paidAt).toISOString() : ''].map(csvCell).join(','));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([[head.join(','), ...rows].join('\n')], { type: 'text/csv' }));
    link.download = `Eventnic_Transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const select = 'h-10 px-md rounded-xl border border-outline-variant bg-surface text-sm text-on-surface focus-visible:ring-2 focus-visible:ring-primary';
  const total = orders?.filter((o) => o.status === 'paid').reduce((n, o) => n + o.total, 0) ?? 0;

  return (
    <main className="max-w-[1200px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader
        back={{ to: '/admin', label: 'Admin' }}
        title="Transactions"
        description="Every ticket, vote and listing payment."
        actions={<button type="button" onClick={exportCsv} disabled={!orders?.length} className="btn-outline">Export CSV</button>}
      />

      <form className="flex flex-wrap gap-sm mb-lg" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }} role="search">
        <label className="sr-only" htmlFor="tx-search">Search</label>
        <input id="tx-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Reference, name, email or phone"
          className={`${select} flex-1 min-w-[220px]`} />
        <label className="sr-only" htmlFor="tx-kind">Type</label>
        <select id="tx-kind" value={kind} onChange={(e) => setKind(e.target.value)} className={select}>
          <option value="">All types</option>
          <option value="ticket">Tickets</option>
          <option value="vote">Votes</option>
          <option value="listing">Listing fees</option>
        </select>
        <label className="sr-only" htmlFor="tx-status">Status</label>
        <select id="tx-status" value={status} onChange={(e) => setStatus(e.target.value)} className={select}>
          <option value="">Any status</option>
          <option value="paid">Paid</option>
          <option value="needs_refund">Needs refund</option>
          <option value="pending">Not paid yet</option>
          <option value="failed">Failed</option>
          <option value="refunded">Refunded</option>
        </select>
        <button type="submit" className="btn-primary">Search</button>
      </form>

      {error ? (
        <p role="alert" className="text-error">{error}</p>
      ) : orders === null ? (
        <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14 !rounded-xl" />)}</div>
      ) : orders.length === 0 ? (
        <p className="text-on-surface-variant py-xl text-center">No transactions match.</p>
      ) : (
        <>
          <p className="text-sm text-on-surface-variant mb-sm">Showing {orders.length}{cursor ? '+' : ''} · paid total {cedis(total)}</p>
          <div className="bg-surface border border-outline-variant rounded-2xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-on-surface-variant border-b border-outline-variant">
                  <th className="px-md py-sm font-semibold">When</th>
                  <th className="px-md py-sm font-semibold">What</th>
                  <th className="px-md py-sm font-semibold">Buyer</th>
                  <th className="px-md py-sm font-semibold text-right">Total</th>
                  <th className="px-md py-sm font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {orders.map((o) => (
                  <tr key={o.reference} className="align-top">
                    <td className="px-md py-sm whitespace-nowrap text-on-surface-variant">{new Date(o.paidAt ?? o.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td className="px-md py-sm">
                      <p className="font-semibold text-on-surface">{o.eventTitle ?? '—'}</p>
                      <p className="text-xs text-on-surface-variant">{KIND_LABEL[o.kind]}{o.kind !== 'listing' ? ` × ${o.quantity}` : ''}{o.channel === 'ussd' ? ' · USSD' : ''} · <span className="font-mono">{o.reference}</span></p>
                    </td>
                    <td className="px-md py-sm">
                      <p className="text-on-surface">{o.buyerName || 'Guest'}</p>
                      <p className="text-xs text-on-surface-variant">{o.buyerEmail || o.buyerPhone || ''}</p>
                    </td>
                    <td className="px-md py-sm text-right whitespace-nowrap">
                      <p className="font-semibold text-on-surface tabular-nums">{cedis(o.total)}</p>
                      {o.fee > 0 && <p className="text-xs text-on-surface-variant tabular-nums">incl. {cedis(o.fee)} fee</p>}
                    </td>
                    <td className="px-md py-sm"><span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold ${STATUS[o.status].cls}`}>{STATUS[o.status].label}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cursor && (
            <div className="text-center mt-lg">
              <button type="button" onClick={more} disabled={loadingMore} className="btn-outline">{loadingMore ? 'Loading…' : 'Load more'}</button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
