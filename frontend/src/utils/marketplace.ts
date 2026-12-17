import { api, ApiError } from '../lib/api';
import { loadApiFees } from '../lib/liveResults';

export type ListingStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'archived';

export interface VendorListing {
  id: string;
  ownerId: string;
  businessName: string;
  title: string;
  category: VendorCategory;
  description: string;
  /** Starting price in GH₵, or null for "contact for price". */
  priceFrom: number | null;
  location: string;
  email: string;
  whatsapp: string;
  phone: string;
  /** Cloudinary photo URLs. Max 4. */
  images: string[];
  status: ListingStatus;
  paid: boolean;
  paymentReference?: string | null;
  paidAt?: number;
  submittedAt?: number;
  reviewedAt?: number;
  rejectionReason?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type VendorCategory = 'venue' | 'photography' | 'catering' | 'decor' | 'mc' | 'dj' | 'makeup' | 'rentals' | 'other';

export const VENDOR_CATEGORIES: { id: VendorCategory; label: string; icon: string }[] = [
  { id: 'venue', label: 'Venues', icon: 'domain' },
  { id: 'photography', label: 'Photo & video', icon: 'photo_camera' },
  { id: 'catering', label: 'Catering', icon: 'restaurant' },
  { id: 'decor', label: 'Decor', icon: 'local_florist' },
  { id: 'mc', label: 'MCs & hosts', icon: 'mic' },
  { id: 'dj', label: 'DJs & bands', icon: 'music_note' },
  { id: 'makeup', label: 'Makeup & styling', icon: 'face_retouching_natural' },
  { id: 'rentals', label: 'Rentals & tents', icon: 'chair' },
  { id: 'other', label: 'Other services', icon: 'handshake' },
];

export const categoryLabel = (c: string) => VENDOR_CATEGORIES.find((x) => x.id === c)?.label || 'Other services';
export const categoryIcon = (c: string) => VENDOR_CATEGORIES.find((x) => x.id === c)?.icon || 'handshake';

export const MAX_LISTING_IMAGES = 4;

export const priceText = (priceFrom: number | null | undefined) =>
  priceFrom && priceFrom > 0 ? `From GH₵ ${priceFrom.toLocaleString()}` : 'Contact for price';

/** Ghana numbers → wa.me format (233…). Returns null when it doesn't look like a phone number. */
export const whatsappLink = (raw: string, text?: string) => {
  const digits = (raw || '').replace(/\D/g, '');
  const intl = digits.startsWith('233') ? digits : digits.startsWith('0') ? `233${digits.slice(1)}` : digits;
  if (intl.length < 10) return null;
  return `https://wa.me/${intl}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};

/* -------------------------------- Reads -------------------------------- */

/** Public marketplace: approved listings only. */
export const fetchApprovedListings = async () =>
  (await api<{ listings: VendorListing[] }>('/api/marketplace', { query: { limit: 100 } })).listings;

export const fetchListing = async (id: string) => {
  try {
    return await api<VendorListing>(`/api/marketplace/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
};

/** The signed-in vendor's listings (the server knows who is asking). */
export const fetchMyListings = async () =>
  (await api<{ listings: VendorListing[] }>('/api/me/listings')).listings;

/** Admin review queue. */
export const fetchListingsByStatus = async (status: ListingStatus) =>
  (await api<{ listings: VendorListing[] }>('/api/admin/listings', { query: { status } })).listings;

/* ------------------------------- Writes -------------------------------- */

export type ListingDraft = Pick<VendorListing, 'businessName' | 'title' | 'category' | 'description' | 'priceFrom' | 'location' | 'email' | 'whatsapp' | 'phone' | 'images'>;

export const createListing = async (draft: ListingDraft) =>
  api<VendorListing>('/api/me/listings', { method: 'POST', body: draft });

/** Saves vendor edits. Editing an approved listing sends it back for review. */
export const updateListing = async (listing: VendorListing, draft: ListingDraft) =>
  (await api<{ resubmitted: boolean }>(`/api/me/listings/${listing.id}`, { method: 'PATCH', body: draft })).resubmitted;

/** A paid listing that was rejected can be fixed and resubmitted without paying again. */
export const resubmitListing = async (id: string) => {
  await api(`/api/me/listings/${id}/submit`, { method: 'POST' });
};

export const deleteListing = async (id: string) => {
  await api(`/api/me/listings/${id}`, { method: 'DELETE' });
};

export const reviewListing = async (id: string, decision: 'approved' | 'rejected', reason?: string) => {
  await api(`/api/admin/listings/${id}/${decision === 'approved' ? 'approve' : 'reject'}`, {
    method: 'POST', body: decision === 'rejected' ? { reason: reason || 'Please review and update your listing.' } : {},
  });
};

/* ------------------------------ Enquiries ------------------------------ */

export interface Enquiry {
  id: string;
  listingId: string;
  vendorId: string;
  listingTitle: string;
  name: string;
  email: string;
  phone: string;
  eventDate: string;
  message: string;
  status: 'new' | 'read' | 'replied';
  createdAt: number;
}

export const fetchMyEnquiries = async (vendorId: string): Promise<Enquiry[]> =>
  (await api<{ enquiries: Array<Enquiry & { vendorId?: string }> }>('/api/me/enquiries')).enquiries.map((e) => ({ ...e, vendorId }));

export const setEnquiryStatus = async (id: string, status: Enquiry['status']) => {
  await api(`/api/me/enquiries/${id}`, { method: 'PATCH', body: { status } });
};

/** Sends an enquiry through the server, which stores it and emails the vendor. */
export const sendEnquiry = async (payload: { listingId: string; name: string; email: string; phone?: string; eventDate?: string; message: string }) => {
  const { listingId, ...body } = payload;
  try {
    await api(`/api/marketplace/${encodeURIComponent(listingId)}/enquiries`, { method: 'POST', body });
  } catch (err) {
    throw new Error(err instanceof ApiError ? err.message : 'Your enquiry could not be sent.', { cause: err });
  }
};

/** Current one-time listing fee, as configured by admins (default GH₵ 50). */
export const fetchListingFee = async () => (await loadApiFees()).vendorListingFee ?? 50;
