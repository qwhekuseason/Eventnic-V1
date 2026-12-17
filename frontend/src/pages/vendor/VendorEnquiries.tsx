import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { PageHeader } from '../../components/DashboardShell';
import { fetchMyEnquiries, setEnquiryStatus, whatsappLink, type Enquiry } from '../../utils/marketplace';

const when = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function VendorEnquiries() {
  const { user } = useAuth();
  const [items, setItems] = useState<Enquiry[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    fetchMyEnquiries(user.id)
      .then(setItems)
      .catch(() => {
        toast.error('Could not load enquiries.');
        setItems([]);
      });
  }, [user]);

  const mark = async (e: Enquiry, status: Enquiry['status']) => {
    if (e.status === status || (status === 'read' && e.status === 'replied')) return;
    setItems((prev) => prev?.map((x) => (x.id === e.id ? { ...x, status } : x)) || null);
    try {
      await setEnquiryStatus(e.id, status);
    } catch {
      /* status is cosmetic; the enquiry itself is unaffected */
    }
  };

  const toggle = (e: Enquiry) => {
    setOpen((cur) => (cur === e.id ? null : e.id));
    mark(e, 'read');
  };

  const unread = items?.filter((e) => e.status === 'new').length || 0;

  return (
    <main className="max-w-[860px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader title="Enquiries" description={unread ? `${unread} new ${unread === 1 ? 'enquiry' : 'enquiries'}` : 'Messages from organizers interested in your services.'} />

      {items === null ? (
        <div className="space-y-sm">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-20 !rounded-2xl" />)}</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-outline-variant bg-surface px-lg py-xxl text-center">
          <span className="material-symbols-outlined text-on-surface-variant">forum</span>
          <h2 className="text-[16px] font-bold text-on-surface mt-1">No enquiries yet</h2>
          <p className="text-on-surface-variant mt-1 mb-lg">When organizers contact you through your listing, their messages appear here and in your email.</p>
          <Link to="/vendor" className="btn-outline inline-flex">Back to my listings</Link>
        </div>
      ) : (
        <ul className="space-y-sm">
          {items.map((e) => {
            const wa = whatsappLink(e.phone, `Hi ${e.name.split(' ')[0]}, thanks for your enquiry about ${e.listingTitle} on Eventnic.`);
            const isOpen = open === e.id;
            return (
              <li key={e.id} className={`bg-surface rounded-2xl border ${e.status === 'new' ? 'border-primary/40' : 'border-outline-variant'}`}>
                <button onClick={() => toggle(e)} className="w-full text-left p-md flex items-start gap-md" aria-expanded={isOpen}>
                  <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${e.status === 'new' ? 'bg-primary' : 'bg-transparent'}`} aria-hidden />
                  <span className="flex-1 min-w-0">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-md">
                      <span className="font-semibold text-on-surface">{e.name}</span>
                      <span className="text-[12px] text-on-surface-variant">{when(e.createdAt)}</span>
                    </span>
                    <span className="block text-[13px] text-on-surface-variant truncate">
                      {e.listingTitle}{e.eventDate ? ` · event on ${e.eventDate}` : ''}
                    </span>
                    {!isOpen && <span className="block text-[14px] text-on-surface mt-1 line-clamp-1">{e.message}</span>}
                  </span>
                  {e.status === 'replied' && <span className="text-[12px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">Replied</span>}
                </button>
                {isOpen && (
                  <div className="px-md pb-md pl-[2.75rem]">
                    <p className="text-[15px] text-on-surface whitespace-pre-wrap">{e.message}</p>
                    <p className="text-[13px] text-on-surface-variant mt-sm">{e.email}{e.phone ? ` · ${e.phone}` : ''}</p>
                    <div className="flex flex-wrap gap-2 mt-md">
                      <a href={`mailto:${e.email}?subject=${encodeURIComponent(`Re: ${e.listingTitle}`)}`} onClick={() => mark(e, 'replied')} className="btn-primary !min-h-9">
                        <span className="material-symbols-outlined !text-[18px]">mail</span> Reply by email
                      </a>
                      {wa && (
                        <a href={wa} target="_blank" rel="noopener noreferrer" onClick={() => mark(e, 'replied')} className="btn-outline !min-h-9">
                          <span className="material-symbols-outlined !text-[18px]">chat</span> WhatsApp
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
