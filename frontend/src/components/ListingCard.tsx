import { Link } from 'react-router-dom';
import { categoryIcon, categoryLabel, priceText, type VendorListing } from '../utils/marketplace';

/** Cover photo, or a quiet category placeholder when the vendor hasn't added photos. */
export function ListingCover({ listing, className = '' }: { listing: Pick<VendorListing, 'images' | 'title' | 'category'>; className?: string }) {
  if (listing.images?.[0]) {
    return <img src={listing.images[0]} alt={listing.title} loading="lazy" className={`w-full h-full object-cover ${className}`} />;
  }
  return (
    <div className={`w-full h-full bg-sand flex items-center justify-center ${className}`} aria-hidden>
      <span className="material-symbols-outlined !text-[56px] text-primary/40">{categoryIcon(listing.category)}</span>
    </div>
  );
}

export default function ListingCard({ listing }: { listing: VendorListing }) {
  return (
    <Link to={`/marketplace/${listing.id}`} className="group flex flex-col">
      <div className="aspect-[4/3] relative overflow-hidden bg-surface-container">
        <ListingCover listing={listing} className="transition-transform duration-700 group-hover:scale-[1.04]" />
        <span className="absolute top-3 left-3 bg-background text-on-surface px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em]">
          {categoryLabel(listing.category)}
        </span>
      </div>
      <div className="pt-3 pb-3 border-b border-outline-variant">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[18px] leading-tight font-bold tracking-[-0.02em] text-on-surface line-clamp-2">{listing.title}</h3>
          <span className="material-symbols-outlined !text-[18px] text-primary mt-0.5 transition-transform group-hover:translate-x-1" aria-hidden>arrow_forward</span>
        </div>
        <p className="mt-1 text-[13px] text-on-surface-variant truncate">
          {listing.businessName}<span className="mx-1.5" aria-hidden>·</span>{listing.location || 'Ghana'}
        </p>
        <p className="mt-0.5 text-[13px] font-semibold text-on-surface">{priceText(listing.priceFrom)}</p>
      </div>
    </Link>
  );
}

const STATUS_STYLE: Record<string, [string, string]> = {
  draft: ['Draft — not submitted', 'bg-surface-container text-on-surface-variant'],
  pending_review: ['In review', 'bg-amber-500/12 text-amber-700 dark:text-amber-400'],
  approved: ['Live', 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'],
  rejected: ['Changes needed', 'bg-error-container text-on-error-container'],
};

export function ListingStatusBadge({ status }: { status: string }) {
  const [label, cls] = STATUS_STYLE[status] || STATUS_STYLE.draft;
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[12px] font-semibold whitespace-nowrap ${cls}`}>{label}</span>;
}
