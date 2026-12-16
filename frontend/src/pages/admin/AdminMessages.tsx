import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFirestore, collection, query, orderBy, limit, getDocs, doc, updateDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { app } from '../../config/firebase';

interface ContactMessage {
  id: string;
  firstName?: string;
  lastName?: string;
  email: string;
  subject?: string;
  message: string;
  status: 'new' | 'read';
  createdAt: number;
}

export default function AdminMessages() {
  const db = getFirestore(app);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [subscribers, setSubscribers] = useState<{ email: string; createdAt: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'messages' | 'subscribers'>('messages');

  useEffect(() => {
    (async () => {
      try {
        const [msgSnap, subSnap] = await Promise.all([
          getDocs(query(collection(db, 'contactMessages'), orderBy('createdAt', 'desc'), limit(200))),
          getDocs(query(collection(db, 'newsletterSubscribers'), orderBy('createdAt', 'desc'))),
        ]);
        setMessages(msgSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ContactMessage, 'id'>) })));
        setSubscribers(subSnap.docs.map((d) => d.data() as { email: string; createdAt: number }));
      } catch (err) {
        console.error('Failed to load messages:', err);
        toast.error('Could not load messages.');
      } finally {
        setLoading(false);
      }
    })();
  }, [db]);

  const markRead = async (m: ContactMessage) => {
    if (m.status === 'read') return;
    await updateDoc(doc(db, 'contactMessages', m.id), { status: 'read' });
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: 'read' } : x)));
  };

  const exportSubscribers = () => {
    const csv = ['email,subscribed_at', ...subscribers.map((s) => `${s.email},${new Date(s.createdAt).toISOString()}`)].join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    link.download = `Eventnic_Newsletter_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const unread = messages.filter((m) => m.status === 'new').length;

  return (
    <main className="pt-lg md:pt-xl pb-xxl px-margin">
      <div className="max-w-container-max mx-auto">
        <Link to="/admin" className="text-secondary hover:text-primary text-sm font-bold flex items-center gap-xs mb-md">
          <span className="material-symbols-outlined text-[18px]">arrow_back</span> Admin Dashboard
        </Link>
        <h1 className="text-[26px] sm:text-[30px] font-bold text-on-surface leading-tight mb-lg">Inbox</h1>

        <div className="flex gap-sm mb-lg">
          {(['messages', 'subscribers'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-lg py-sm rounded-full font-bold text-sm border transition-colors ${tab === t ? 'bg-primary text-white border-primary' : 'bg-surface text-secondary border-outline-variant hover:text-on-surface'}`}
            >
              {t === 'messages' ? `Contact Messages${unread ? ` (${unread} new)` : ''}` : `Newsletter (${subscribers.length})`}
            </button>
          ))}
          {tab === 'subscribers' && subscribers.length > 0 && (
            <button onClick={exportSubscribers} className="ml-auto px-lg py-sm rounded-full font-bold text-sm border border-outline-variant bg-surface hover:bg-surface-container-low flex items-center gap-xs">
              <span className="material-symbols-outlined text-[18px]">download</span> Export CSV
            </button>
          )}
        </div>

        {loading ? (
          <p className="text-secondary">Loading…</p>
        ) : tab === 'messages' ? (
          messages.length === 0 ? (
            <p className="text-secondary">No messages yet.</p>
          ) : (
            <div className="space-y-md">
              {messages.map((m) => (
                <details
                  key={m.id}
                  onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && markRead(m)}
                  className={`bg-surface border rounded-2xl p-lg ${m.status === 'new' ? 'border-primary/50' : 'border-outline-variant'}`}
                >
                  <summary className="cursor-pointer flex flex-wrap items-center gap-sm">
                    {m.status === 'new' && <span className="w-2 h-2 rounded-full bg-primary" />}
                    <span className="font-bold text-on-surface">{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-bold">{m.subject || 'General Inquiry'}</span>
                    <span className="text-xs text-secondary ml-auto">{new Date(m.createdAt).toLocaleString()}</span>
                  </summary>
                  <p className="mt-md whitespace-pre-wrap text-on-surface">{m.message}</p>
                  <a href={`mailto:${m.email}?subject=${encodeURIComponent('Re: ' + (m.subject || 'Your message to Eventnic'))}`} className="inline-flex items-center gap-xs mt-md text-primary font-bold text-sm hover:underline">
                    <span className="material-symbols-outlined text-[18px]">reply</span> Reply to {m.email}
                  </a>
                </details>
              ))}
            </div>
          )
        ) : subscribers.length === 0 ? (
          <p className="text-secondary">No subscribers yet.</p>
        ) : (
          <div className="bg-surface border border-outline-variant rounded-2xl divide-y divide-outline-variant">
            {subscribers.map((s) => (
              <div key={s.email} className="flex justify-between px-lg py-sm text-sm">
                <span className="text-on-surface">{s.email}</span>
                <span className="text-secondary">{new Date(s.createdAt).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
