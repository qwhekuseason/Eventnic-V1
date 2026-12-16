import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import PageSkeleton from '../components/PageSkeleton';
import { ListingCover } from '../components/ListingCard';
import { useAuth } from '../contexts/AuthContext';
import { categoryIcon, categoryLabel, fetchListing, priceText, sendEnquiry, whatsappLink, type VendorListing } from '../utils/marketplace';

function EnquiryForm({ listing }: { listing: VendorListing }) {
  const { user } = useAuth();
  const [form, setForm] = useState({ name: user?.name || '', email: user?.email || '', phone: '', eventDate: '', message: '' });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.message.trim().length < 10) {
      toast.error('Please write a short message (at least 10 characters).');
      return;
    }
    setSending(true);
    try {
      await sendEnquiry({
        listingId: listing.id,
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || undefined,
        eventDate: form.eventDate || undefined,
        message: form.message.trim(),
      });
      setSent(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Your enquiry could not be sent.');
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="text-center py-md">
        <span className="w-12 h-12 rounded-full bg-emerald-500/12 text-emerald-600 inline-flex items-center justify-center">
          <span className="material-symbols-outlined">mark_email_read</span>
        </span>
        <p className="font-semibold text-on-surface mt-2">Enquiry sent</p>
        <p className="text-[14px] text-on-surface-variant">{listing.businessName} will reply to {form.email}.</p>
      </div>
    );
  }

  const field = 'block text-[13px] font-medium text-on-surface mb-1';
  return (
    <form onSubmit={submit} className="space-y-sm">
      <div className="grid grid-cols-2 gap-sm">
        <div className="col-span-2">
          <label className={field} htmlFor="enq-name">Your name</label>
          <input id="enq-name" required minLength={2} className="w-full h-10" value={form.name} onChange={set('name')} autoComplete="name" />
        </div>
        <div className="col-span-2">
          <label className={field} htmlFor="enq-email">Email</label>
          <input id="enq-email" required type="email" className="w-full h-10" value={form.email} onChange={set('email')} autoComplete="email" />
        </div>
        <div>
          <label className={field} htmlFor="enq-phone">Phone <span className="font-normal text-on-surface-variant">(optional)</span></label>
          <input id="enq-phone" type="tel" className="w-full h-10" value={form.phone} onChange={set('phone')} autoComplete="tel" />
        </div>
        <div>
          <label className={field} htmlFor="enq-date">Event date</label>
          <input id="enq-date" type="date" className="w-full h-10" value={form.eventDate} onChange={set('eventDate')} />
        </div>
      </div>
      <div>
        <label className={field} htmlFor="enq-msg">Message</label>
        <textarea id="enq-msg" required className="w-full min-h-[96px]" value={form.message} onChange={set('message')} maxLength={2000}
          placeholder={`Hi, I'm planning an event and I'm interested in ${listing.title.toLowerCase()}…`} />
      </div>
      <button type="submit" disabled={sending} className="btn-primary w-full">{sending ? 'Sending…' : 'Send enquiry'}</button>
    </form>
  );
}

export default function VendorListingPage() {
  const { id } = useParams();
  const [listing, setListing] = useState<VendorListing | null | undefined>(undefined);
  const [active, setActive] = useState(0);

  useEffect(() => {
    // Non-approved listings aren't readable by the public, so a permission error means "not found".
    fetchListing(id || '').then(setListing).catch(() => setListing(null));
  }, [id]);

  if (listing === undefined) return <PageSkeleton />;

  if (!listing) {
    return (
      <main className="pt-[140px] pb-xxl px-margin text-center min-h-[60vh]">
        <h1 className="text-[26px] font-bold text-on-surface mb-sm">Vendor not found</h1>
        <p className="text-on-surface-variant mb-lg">This listing may have been removed or is not live yet.</p>
        <Link to="/marketplace" className="btn-primary inline-flex">Browse vendors</Link>
      </main>
    );
  }

  const wa = whatsappLink(listing.whatsapp || listing.phone, `Hi ${listing.businessName}, I found you on Eventnic and I'm interested in ${listing.title}.`);
  const isPreview = listing.status !== 'approved';

  return (
    <main className="pt-[84px] pb-xxl">
      <div className="max-w-container-max mx-auto px-margin">
        <Link to="/marketplace" className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mt-md mb-md">
          <span className="material-symbols-outlined !text-[18px]">arrow_back</span> All vendors
        </Link>
        {isPreview && (
          <p className="mb-md rounded-xl bg-amber-500/10 border border-amber-500/30 px-md py-sm text-[14px] text-on-surface">
            Preview — this listing is not public yet.
          </p>
        )}

        <div className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-xl lg:gap-xxl">
          <div className="min-w-0">
            <div className="aspect-[16/10] rounded-3xl overflow-hidden bg-surface-container">
              {listing.images?.length ? (
                <img src={listing.images[active]} alt={`${listing.title} — photo ${active + 1}`} className="w-full h-full object-cover" />
              ) : (
                <ListingCover listing={listing} />
              )}
            </div>
            {listing.images?.length > 1 && (
              <div className="flex gap-2 mt-2">
                {listing.images.map((img, i) => (
                  <button key={i} onClick={() => setActive(i)} aria-label={`Show photo ${i + 1}`}
                    className={`w-20 aspect-[4/3] rounded-lg overflow-hidden border-2 ${i === active ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100'}`}>
                    <img src={img} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}

            <div className="mt-xl">
              <p className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary">
                <span className="material-symbols-outlined !text-[16px]">{categoryIcon(listing.category)}</span>
                {categoryLabel(listing.category)}
              </p>
              <h1 className="text-[28px] sm:text-[36px] font-extrabold text-on-surface leading-[1.02] tracking-[-0.035em]">{listing.title}</h1>
              <p className="text-on-surface-variant mt-1 flex flex-wrap items-center gap-x-md gap-y-1">
                <span className="font-semibold text-on-surface">{listing.businessName}</span>
                <span className="inline-flex items-center gap-1"><span className="material-symbols-outlined !text-[18px]">location_on</span>{listing.location}</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><span className="material-symbols-outlined !text-[18px]">verified</span>Reviewed by Eventnic</span>
              </p>
              <h2 className="text-[18px] font-bold text-on-surface mt-xl mb-sm">About this service</h2>
              <p className="text-on-surface-variant leading-[1.7] whitespace-pre-line">{listing.description}</p>
            </div>
          </div>

          <aside className="lg:sticky lg:top-24 h-fit bg-surface rounded-2xl border border-outline-variant shadow-lg overflow-hidden">
            <div className="p-lg border-b border-outline-variant">
              <p className="text-[13px] text-on-surface-variant">Price</p>
              <p className="text-[22px] font-bold text-on-surface">{priceText(listing.priceFrom)}</p>
              <div className="grid grid-cols-2 gap-2 mt-md">
                {wa && (
                  <a href={wa} target="_blank" rel="noopener noreferrer" className="btn-primary col-span-2 !bg-[#25D366] hover:!bg-[#1ebe5b] !text-white">
                    <span className="material-symbols-outlined !text-[20px]">chat</span> Chat on WhatsApp
                  </a>
                )}
                {listing.email && (
                  <a href={`mailto:${listing.email}?subject=${encodeURIComponent(`Enquiry from Eventnic: ${listing.title}`)}`} className="btn-outline">
                    <span className="material-symbols-outlined !text-[18px]">mail</span> Email
                  </a>
                )}
                {listing.phone && (
                  <a href={`tel:${listing.phone.replace(/\s/g, '')}`} className="btn-outline">
                    <span className="material-symbols-outlined !text-[18px]">call</span> Call
                  </a>
                )}
              </div>
            </div>
            <div className="p-lg">
              <h2 className="text-[16px] font-bold text-on-surface mb-sm">Send an enquiry</h2>
              {isPreview ? <p className="text-[14px] text-on-surface-variant">Enquiries open once the listing is approved.</p> : <EnquiryForm listing={listing} />}
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
