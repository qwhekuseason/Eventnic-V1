import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { PageHeader } from '../../components/DashboardShell';
import { ListingCover, ListingStatusBadge } from '../../components/ListingCard';
import { confirmAction } from '../../utils/confirmAction';
import {
  categoryLabel, deleteListing, fetchListingsByStatus, priceText, reviewListing, type ListingStatus, type VendorListing,
} from '../../utils/marketplace';

const TABS: { id: ListingStatus; label: string }[] = [
  { id: 'pending_review', label: 'To review' },
  { id: 'approved', label: 'Live' },
  { id: 'rejected', label: 'Changes requested' },
  { id: 'draft', label: 'Unpaid drafts' },
];

const REASONS = [
  'Please add clear photos of your work.',
  'The description needs more detail about what you offer.',
  'Contact details could not be verified.',
  'This service does not fit the event marketplace.',
];

function ReviewCard({ listing, onDone }: { listing: VendorListing; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const decide = async (decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && reason.trim().length < 5) {
      toast.error('Tell the vendor what to change.');
      return;
    }
    setBusy(true);
    try {
      await reviewListing(listing.id, decision, reason.trim());
      toast.success(decision === 'approved' ? `"${listing.title}" is now live.` : 'Sent back to the vendor with your note.');
      onDone();
    } catch {
      toast.error('Could not save the decision.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: `Delete "${listing.title}"?`, description: 'The listing is removed for good. Use this for spam or fake vendors.', confirmLabel: 'Delete listing', destructive: true }))) return;
    try {
      await deleteListing(listing.id);
      toast.success('Listing deleted.');
      onDone();
    } catch {
      toast.error('Could not delete the listing.');
    }
  };

  return (
    <article className="bg-surface rounded-2xl border border-outline-variant overflow-hidden">
      <div className="grid md:grid-cols-[260px_minmax(0,1fr)]">
        <div className="bg-surface-container">
          <div className="aspect-[4/3]"><ListingCover listing={listing} /></div>
          {listing.images.length > 1 && (
            <div className="grid grid-cols-3 gap-1 p-1">
              {listing.images.slice(1).map((img, i) => <img key={i} src={img} alt="" className="aspect-[4/3] object-cover rounded" />)}
            </div>
          )}
        </div>
        <div className="p-lg min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ListingStatusBadge status={listing.status} />
            <span className="text-[12px] text-on-surface-variant">{categoryLabel(listing.category)} · {priceText(listing.priceFrom)}</span>
            {listing.paid && <span className="text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">Fee paid</span>}
          </div>
          <h3 className="text-[18px] font-bold text-on-surface mt-1">{listing.title}</h3>
          <p className="text-[14px] text-on-surface-variant">{listing.businessName} · {listing.location}</p>
          <p className="text-[14px] text-on-surface mt-sm whitespace-pre-line line-clamp-6">{listing.description}</p>
          <p className="text-[13px] text-on-surface-variant mt-sm">
            {listing.email}{listing.whatsapp ? ` · WhatsApp ${listing.whatsapp}` : ''}{listing.phone ? ` · ${listing.phone}` : ''}
          </p>
          {listing.rejectionReason && listing.status === 'rejected' && (
            <p className="text-[13px] text-error mt-sm">Your note: {listing.rejectionReason}</p>
          )}

          {rejecting ? (
            <div className="mt-md space-y-2">
              <label htmlFor={`reason-${listing.id}`} className="block text-[14px] font-medium text-on-surface">What should the vendor change?</label>
              <div className="flex flex-wrap gap-1.5">
                {REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setReason(r)} className="text-[12px] px-2 py-1 rounded-md border border-outline-variant hover:border-outline text-on-surface-variant">{r}</button>
                ))}
              </div>
              <textarea id={`reason-${listing.id}`} className="w-full min-h-[72px]" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              <div className="flex gap-2">
                <button onClick={() => decide('rejected')} disabled={busy} className="btn-primary !min-h-9 !bg-error hover:!bg-error/90 !text-on-error">Send back to vendor</button>
                <button onClick={() => setRejecting(false)} className="btn-outline !min-h-9">Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 mt-md">
              {listing.status !== 'approved' && listing.paid && (
                <button onClick={() => decide('approved')} disabled={busy} className="btn-primary !min-h-9">Approve & publish</button>
              )}
              {listing.status !== 'rejected' && listing.status !== 'draft' && (
                <button onClick={() => setRejecting(true)} className="btn-outline !min-h-9">{listing.status === 'approved' ? 'Unpublish…' : 'Request changes…'}</button>
              )}
              {listing.status === 'approved' && <Link to={`/marketplace/${listing.id}`} className="btn-ghost !min-h-9">View live</Link>}
              <button onClick={remove} className="btn-ghost !min-h-9 !text-error">Delete</button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export default function AdminMarketplace() {
  const [tab, setTab] = useState<ListingStatus>('pending_review');
  const [items, setItems] = useState<VendorListing[] | null>(null);

  const load = useCallback(
    () =>
      fetchListingsByStatus(tab).then(setItems).catch(() => {
        toast.error('Could not load listings.');
        setItems([]);
      }),
    [tab],
  );

  useEffect(() => {
    // setState happens in the promise callbacks, not synchronously in the effect.
    load();
  }, [load]);

  const switchTab = (next: ListingStatus) => {
    if (next === tab) return;
    setItems(null); // show the skeleton while the other tab loads
    setTab(next);
  };

  return (
    <main className="max-w-[1100px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader
        title="Vendor listings"
        description="Approve vendors before organizers can see them. The one-time listing fee is set in Payouts → Platform settings."
      />
      <div className="flex gap-1 mb-lg overflow-x-auto [scrollbar-width:none]" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => switchTab(t.id)}
            className={`shrink-0 h-9 px-3.5 rounded-lg text-[14px] font-medium ${tab === t.id ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:bg-surface-container'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {items === null ? (
        <div className="space-y-md">{[0, 1].map((i) => <div key={i} className="skeleton h-56 !rounded-2xl" />)}</div>
      ) : items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-outline-variant bg-surface px-lg py-xl text-center text-on-surface-variant">
          {tab === 'pending_review' ? 'Nothing waiting for review.' : 'No listings here.'}
        </p>
      ) : (
        <div className="space-y-md">{items.map((l) => <ReviewCard key={l.id} listing={l} onDone={load} />)}</div>
      )}
    </main>
  );
}
