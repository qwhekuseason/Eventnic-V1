import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { PageHeader } from '../../components/DashboardShell';
import { ListingCover, ListingStatusBadge } from '../../components/ListingCard';
import { confirmAction } from '../../utils/confirmAction';
import { payForOrder } from '../../utils/paystack';
import { OrderError } from '../../utils/orders';
import { categoryLabel, deleteListing, fetchListingFee, fetchMyListings, resubmitListing, type VendorListing } from '../../utils/marketplace';
import { money } from '../../utils/eventFormat';

const STEPS = [
  ['edit_note', 'Create your listing', 'Add your services, prices, photos and how organizers can reach you.'],
  ['payments', 'Pay a one-time fee', 'Pay once with Mobile Money or card to submit it for review.'],
  ['verified', 'Get approved & booked', 'Our team checks it (usually within a day), then organizers can find and contact you.'],
] as const;

export default function VendorDashboard() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const highlight = params.get('created');
  const [listings, setListings] = useState<VendorListing[] | null>(null);
  const [fee, setFee] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setListings(await fetchMyListings(user.id));
    } catch {
      toast.error('Could not load your listings.');
      setListings([]);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    fetchMyListings(user.id)
      .then(setListings)
      .catch(() => {
        toast.error('Could not load your listings.');
        setListings([]);
      });
    fetchListingFee().then(setFee).catch(() => setFee(50));
  }, [user]);

  const paySubmit = async (listing: VendorListing) => {
    setBusyId(listing.id);
    try {
      const outcome = await payForOrder({ type: 'listing', listingId: listing.id }, listing.email || user?.email);
      if (outcome.status === 'paid') toast.success('Submitted for review. We will notify you once it is approved.');
      if (outcome.status === 'processing') toast.success('Payment received — your listing will be submitted in a moment.', { duration: 6000 });
      await load();
    } catch (err) {
      toast.error(err instanceof OrderError ? err.message : err instanceof Error ? err.message : 'Payment could not start.');
    } finally {
      setBusyId(null);
    }
  };

  const resubmit = async (listing: VendorListing) => {
    setBusyId(listing.id);
    try {
      await resubmitListing(listing.id);
      toast.success('Resubmitted for review.');
      await load();
    } catch {
      toast.error('Could not resubmit. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (listing: VendorListing) => {
    const ok = await confirmAction({
      title: `Delete "${listing.title}"?`,
      description: listing.paid ? 'Your one-time listing fee is not refundable once a listing is deleted.' : 'This draft will be removed permanently.',
      confirmLabel: 'Delete listing',
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteListing(listing.id);
      setListings((prev) => prev?.filter((l) => l.id !== listing.id) || null);
      toast.success('Listing deleted.');
    } catch {
      toast.error('Could not delete the listing.');
    }
  };

  return (
    <main className="max-w-[1000px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader
        title="My listings"
        description="Your services in the Eventnic marketplace."
        actions={<Link to="/vendor/listings/new" className="btn-primary"><span className="material-symbols-outlined !text-[18px]">add</span> New listing</Link>}
      />

      {listings === null ? (
        <div className="space-y-md">{[0, 1].map((i) => <div key={i} className="skeleton h-32 !rounded-2xl" />)}</div>
      ) : listings.length === 0 ? (
        <section className="bg-surface rounded-2xl border border-outline-variant p-lg sm:p-xl">
          <h2 className="text-[18px] font-bold text-on-surface">Get found by event organizers</h2>
          <p className="text-on-surface-variant mt-1">Organizers across Ghana use Eventnic to plan their events. Here's how to get listed:</p>
          <ol className="grid sm:grid-cols-3 gap-md mt-lg">
            {STEPS.map(([icon, title, body], i) => (
              <li key={title} className="rounded-xl border border-outline-variant p-md">
                <span className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-2">
                  <span className="material-symbols-outlined !text-[20px]">{icon}</span>
                </span>
                <p className="font-semibold text-on-surface">{i + 1}. {title}</p>
                <p className="text-[14px] text-on-surface-variant mt-0.5">
                  {i === 1 && fee !== null ? `Pay ${fee > 0 ? money(fee) : 'nothing'} once with Mobile Money or card to submit it for review.` : body}
                </p>
              </li>
            ))}
          </ol>
          <Link to="/vendor/listings/new" className="btn-primary inline-flex mt-lg">Create your first listing</Link>
        </section>
      ) : (
        <ul className="space-y-md">
          {listings.map((l) => (
            <li key={l.id} className={`bg-surface rounded-2xl border overflow-hidden flex flex-col sm:flex-row ${highlight === l.id ? 'border-primary ring-2 ring-primary/15' : 'border-outline-variant'}`}>
              <div className="sm:w-44 aspect-[4/3] sm:aspect-auto shrink-0 bg-surface-container"><ListingCover listing={l} /></div>
              <div className="p-md sm:p-lg flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <ListingStatusBadge status={l.status} />
                  <span className="text-[12px] text-on-surface-variant">{categoryLabel(l.category)}</span>
                </div>
                <h3 className="font-bold text-on-surface text-[17px] mt-1 truncate">{l.title}</h3>
                <p className="text-[14px] text-on-surface-variant">
                  {l.status === 'draft' && (fee === null ? 'Not submitted yet.' : `Not submitted yet. A one-time fee of ${money(fee)} submits it for review.`)}
                  {l.status === 'pending_review' && 'Our team is reviewing it — usually within a day.'}
                  {l.status === 'approved' && 'Live in the marketplace. Editing it sends it back for a quick review.'}
                  {l.status === 'rejected' && <span className="text-error">Changes needed: {l.rejectionReason || 'please review and update your listing.'}</span>}
                </p>

                <div className="flex flex-wrap gap-2 mt-md">
                  {l.status === 'draft' && !l.paid && (
                    <button onClick={() => paySubmit(l)} disabled={busyId === l.id || fee === null} className="btn-primary !min-h-9">
                      {busyId === l.id ? 'Processing…' : fee ? `Pay ${money(fee)} & submit` : 'Submit for review'}
                    </button>
                  )}
                  {l.status === 'rejected' && l.paid && (
                    <button onClick={() => resubmit(l)} disabled={busyId === l.id} className="btn-primary !min-h-9">Resubmit for review</button>
                  )}
                  {l.status === 'approved' && (
                    <Link to={`/marketplace/${l.id}`} className="btn-outline !min-h-9">View live listing</Link>
                  )}
                  <Link to={`/vendor/listings/${l.id}`} className="btn-outline !min-h-9">Edit</Link>
                  <button onClick={() => remove(l)} className="btn-ghost !min-h-9 !text-error">Delete</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
