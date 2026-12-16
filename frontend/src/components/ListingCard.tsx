import { Link } from 'react-router-dom';
import { categoryIcon, categoryLabel, priceText, type VendorListing } from '../utils/marketplace';

/** Cover photo, or a quiet category placeholder when the vendor hasn't added photos. */
export function ListingCover({ listing, className = '' }: { listing: Pick<VendorListing, 'images' | 'title' | 'category'>; className?: string }) {
  if (listing.images?.[0]) {
    return <img src={listing.images[0]} alt={listing.title} loading="lazy" className={`w-full h-full object-cover ${className}`} />;
  }
  return (
    <div className={`w-full h-full bg-gradient-to-br from-primary-fixed to-surface-container flex items-center justify-center ${className}`} aria-hidden>
      <span className="material-symbols-outlined !text-[56px] text-primary/40">{categoryIcon(listing.category)}</span>
    </div>
  );
}

export default function ListingCard({ listing }: { listing: VendorListing }) {
  return (
    <Link to={`/marketplace/${listing.id}`} className="group bg-surface rounded-2xl border border-outline-variant overflow-hidden flex flex-col card-hover">
      <div className="aspect-[4/3] relative overflow-hidden bg-surface-container">
        <ListingCover listing={listing} className="transition-transform duration-500 group-hover:scale-[1.03]" />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1 bg-surface/95 text-on-surface px-2.5 py-1 rounded-lg text-[12px] font-semibold shadow-sm">
          <span className="material-symbols-outlined !text-[14px] text-primary">{categoryIcon(listing.category)}</span>
          {categoryLabel(listing.category)}
        </span>
      </div>
      <div className="p-md flex flex-col gap-1 flex-1">
        <h3 className="text-[17px] font-bold text-on-surface leading-snug line-clamp-2 group-hover:text-primary">{listing.title}</h3>
        <p className="text-[14px] text-on-surface-variant truncate">{listing.businessName}</p>
        <div className="mt-auto pt-3 flex items-center justify-between gap-md text-[13px]">
          <span className="text-on-surface-variant flex items-center gap-1 min-w-0">
            <span className="material-symbols-outlined !text-[16px] shrink-0">location_on</span>
            <span className="truncate">{listing.location || 'Ghana'}</span>
          </span>
          <span className="font-semibold text-on-surface shrink-0">{priceText(listing.priceFrom)}</span>
        </div>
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
