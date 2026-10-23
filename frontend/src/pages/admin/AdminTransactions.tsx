import { useState, useEffect, useMemo } from 'react';
import { getFirestore, collection, query, getDocs, orderBy, limit } from 'firebase/firestore';
import { app } from '../../config/firebase';
import { useEvents } from '../../contexts/EventsContext';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';

const money = (n: number) => 'GH₵ ' + (n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function AdminTransactions() {
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const db = getFirestore(app);
  const { getEvent } = useEvents();

  useEffect(() => {
    async function fetchTransactions() {
      try {
        const qTickets = query(collection(db, 'tickets'), orderBy('createdAt', 'desc'), limit(150));
        const snap = await getDocs(qTickets);
        const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setTransactions(data);
      } catch (err) {
        console.error('Failed to fetch transactions:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchTransactions();
  }, [db]);

  const filtered = useMemo(() => {
    return transactions.filter((tx) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const id = (tx.id || '').toLowerCase();
        const name = (tx.attendeeName || tx.customerName || tx.userId || '').toLowerCase();
        const email = (tx.attendeeEmail || tx.customerEmail || '').toLowerCase();
        const evt = getEvent(tx.eventId);
        const title = (evt?.title || '').toLowerCase();
        return id.includes(q) || name.includes(q) || email.includes(q) || title.includes(q);
      }
      return true;
    });
  }, [transactions, searchQuery, getEvent]);

  // Aggregate stats
  const totalVolume = useMemo(() => {
    return filtered.reduce((acc, t) => acc + (Number(t.price) || Number(t.total) || 0), 0);
  }, [filtered]);

  const avgOrder = filtered.length > 0 ? totalVolume / filtered.length : 0;

  const handleExportCSV = () => {
    if (filtered.length === 0) return;
    const headers = ['Transaction ID', 'Event', 'Attendee', 'Email', 'Amount (GHS)', 'Date', 'Status'];
    const rows = filtered.map((tx) => {
      const evt = getEvent(tx.eventId);
      return [
        tx.id,
        `"${(evt?.title || 'Unknown').replace(/"/g, '""')}"`,
        `"${(tx.attendeeName || tx.customerName || 'Guest').replace(/"/g, '""')}"`,
        tx.attendeeEmail || tx.customerEmail || '—',
        (Number(tx.price) || Number(tx.total) || 0).toFixed(2),
        tx.createdAt ? new Date(tx.createdAt).toISOString() : '—',
        tx.status || 'paid',
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csvContent);
    link.download = `Eventnic_Global_Transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="min-h-screen bg-background pt-[110px] pb-xxl px-margin">
      <div className="max-w-container-max mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-xl gap-md">
          <div>
            <div className="flex items-center gap-sm mb-xs">
              <Link to="/admin" className="text-secondary hover:text-primary transition-colors flex items-center gap-1 font-bold text-sm">
                <span className="material-symbols-outlined text-[18px]">arrow_back</span>
                Admin Hub
              </Link>
            </div>
            <h1 className="font-display text-[32px] md:text-[40px] text-on-surface leading-tight">Global Transactions</h1>
            <p className="text-secondary font-body-md mt-0.5">Platform-wide financial audit logs and sales receipts.</p>
          </div>

          <div className="flex items-center gap-sm">
            <button
              onClick={handleExportCSV}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 bg-surface-container-high hover:bg-surface-container border border-outline-variant text-on-surface px-lg py-2.5 rounded-xl font-bold font-label-md transition-all shadow-sm disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]">download</span>
              Export Audit CSV
            </button>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-md mb-xl">
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="text-xs uppercase tracking-wider font-bold text-secondary mb-1">Processed Volume</div>
            <div className="font-display text-[32px] font-bold text-primary">{money(totalVolume)}</div>
            <div className="text-xs text-secondary mt-1">Across active filtered transactions</div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="text-xs uppercase tracking-wider font-bold text-secondary mb-1">Total Orders</div>
            <div className="font-display text-[32px] font-bold text-on-surface">{filtered.length}</div>
            <div className="text-xs text-secondary mt-1">Recorded sales &amp; admissions</div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="bg-surface border border-outline-variant rounded-2xl p-lg shadow-sm">
            <div className="text-xs uppercase tracking-wider font-bold text-secondary mb-1">Average Order Value</div>
            <div className="font-display text-[32px] font-bold text-emerald-600 dark:text-emerald-400">{money(avgOrder)}</div>
            <div className="text-xs text-secondary mt-1">Per transaction ticket checkout</div>
          </motion.div>
        </div>

        {/* Search Bar */}
        <div className="bg-surface border border-outline-variant rounded-2xl p-md mb-lg shadow-sm flex flex-col md:flex-row gap-md items-center justify-between">
          <div className="relative w-full md:max-w-md">
            <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary text-[20px]">search</span>
            <input
              type="text"
              placeholder="Search by transaction ID, buyer, or event..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl pl-10 pr-md py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium"
            />
          </div>
          <div className="text-xs text-secondary font-medium">
            Showing {filtered.length} transaction records
          </div>
        </div>

        {/* Transactions Table */}
        <div className="bg-surface rounded-3xl border border-outline-variant shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center text-secondary">
              <span className="inline-block w-8 h-8 border-3 border-primary border-t-transparent rounded-full animate-spin mb-sm"></span>
              <p className="font-medium text-sm">Loading financial records...</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-20 text-center text-secondary">
              <span className="material-symbols-outlined text-[36px] mb-1 block opacity-50">receipt_long</span>
              <p className="font-bold text-sm">No transactions found</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-container-lowest text-secondary uppercase font-label-sm text-xs border-b border-outline-variant">
                    <th className="px-lg py-md font-bold">Transaction / Ref</th>
                    <th className="px-lg py-md font-bold">Event</th>
                    <th className="px-lg py-md font-bold">Customer</th>
                    <th className="px-lg py-md font-bold">Amount</th>
                    <th className="px-lg py-md font-bold">Date</th>
                    <th className="px-lg py-md font-bold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {filtered.map((tx) => {
                    const evt = getEvent(tx.eventId);
                    const amount = Number(tx.price) || Number(tx.total) || 0;
                    const buyerName = tx.attendeeName || tx.customerName || 'Customer';

                    return (
                      <tr key={tx.id} className="hover:bg-surface-container-lowest/50 transition-colors">
                        <td className="px-lg py-md">
                          <span className="font-mono text-xs font-bold text-on-surface block">{tx.id}</span>
                          <span className="text-[11px] text-secondary">
                            {tx.tierName || 'Standard Admission'}
                          </span>
                        </td>
                        <td className="px-lg py-md">
                          <span className="font-bold text-sm text-on-surface line-clamp-1 max-w-[220px]" title={evt?.title || 'Unknown Event'}>
                            {evt?.title || 'Unknown Event'}
                          </span>
                        </td>
                        <td className="px-lg py-md">
                          <div className="font-medium text-sm text-on-surface">{buyerName}</div>
                          <div className="text-xs text-secondary">{tx.attendeeEmail || tx.customerEmail || '—'}</div>
                        </td>
                        <td className="px-lg py-md font-bold text-sm text-primary">
                          {money(amount)}
                        </td>
                        <td className="px-lg py-md text-xs text-secondary">
                          {tx.createdAt ? new Date(tx.createdAt).toLocaleDateString() : '—'}
                          <span className="block text-[11px] text-outline">
                            {tx.createdAt ? new Date(tx.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </td>
                        <td className="px-lg py-md">
                          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                            {tx.status || 'PAID'}
                          </span>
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
    </div>
  );
}
