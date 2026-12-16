import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, orderBy, limit,
} from 'firebase/firestore';
import { app } from '../config/firebase';
import { apiBaseUrl, secureId } from '../config/api';

const db = getFirestore(app);

export type ListingStatus = 'draft' | 'pending_review' | 'approved' | 'rejected';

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
  /** Compressed image data URLs (max 4; Firestore documents are capped at 1 MB). */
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

const asListings = (snap: Awaited<ReturnType<typeof getDocs>>) => snap.docs.map((d) => d.data() as VendorListing);

/** Public marketplace: approved listings only (the rules reject anything wider). */
export const fetchApprovedListings = async () =>
  asListings(await getDocs(query(collection(db, 'marketplace'), where('status', '==', 'approved'), limit(200))))
    .sort((a, b) => (b.reviewedAt || b.updatedAt) - (a.reviewedAt || a.updatedAt));

export const fetchListing = async (id: string) => {
  const snap = await getDoc(doc(db, 'marketplace', id));
  return snap.exists() ? (snap.data() as VendorListing) : null;
};

export const fetchMyListings = async (ownerId: string) =>
  asListings(await getDocs(query(collection(db, 'marketplace'), where('ownerId', '==', ownerId)))).sort((a, b) => b.updatedAt - a.updatedAt);

/** Admin review queue. */
export const fetchListingsByStatus = async (status: ListingStatus) =>
  asListings(await getDocs(query(collection(db, 'marketplace'), where('status', '==', status), limit(200)))).sort(
    (a, b) => (a.submittedAt || a.updatedAt) - (b.submittedAt || b.updatedAt),
  );

/* ------------------------------- Writes -------------------------------- */

export type ListingDraft = Pick<VendorListing, 'businessName' | 'title' | 'category' | 'description' | 'priceFrom' | 'location' | 'email' | 'whatsapp' | 'phone' | 'images'>;

export const createListing = async (ownerId: string, draft: ListingDraft) => {
  const id = secureId().replace(/-/g, '').slice(0, 20);
  const now = Date.now();
  const listing: VendorListing = { ...draft, id, ownerId, status: 'draft', paid: false, createdAt: now, updatedAt: now };
  await setDoc(doc(db, 'marketplace', id), listing);
  return listing;
};

/** Saves vendor edits. Editing an approved listing sends it back for review (enforced by the rules too). */
export const updateListing = async (listing: VendorListing, draft: ListingDraft) => {
  const resubmit = listing.status === 'approved';
  await updateDoc(doc(db, 'marketplace', listing.id), {
    ...draft,
    updatedAt: Date.now(),
    ...(resubmit ? { status: 'pending_review', submittedAt: Date.now() } : {}),
  });
  return resubmit;
};

/** A paid listing that was rejected can be fixed and resubmitted without paying again. */
export const resubmitListing = (id: string) =>
  updateDoc(doc(db, 'marketplace', id), { status: 'pending_review', submittedAt: Date.now(), updatedAt: Date.now() });

export const deleteListing = (id: string) => deleteDoc(doc(db, 'marketplace', id));

export const reviewListing = (id: string, decision: 'approved' | 'rejected', reason?: string) =>
  updateDoc(doc(db, 'marketplace', id), {
    status: decision,
    reviewedAt: Date.now(),
    rejectionReason: decision === 'rejected' ? reason || 'Please review and update your listing.' : null,
  });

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

export const fetchMyEnquiries = async (vendorId: string) =>
  (await getDocs(query(collection(db, 'enquiries'), where('vendorId', '==', vendorId), orderBy('createdAt', 'desc'), limit(200)))).docs.map(
    (d) => d.data() as Enquiry,
  );

export const setEnquiryStatus = (id: string, status: Enquiry['status']) => updateDoc(doc(db, 'enquiries', id), { status });

/** Sends an enquiry through the server, which stores it and emails the vendor. */
export const sendEnquiry = async (payload: { listingId: string; name: string; email: string; phone?: string; eventDate?: string; message: string }) => {
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl}/api/enquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error('We could not reach Eventnic. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const first = Array.isArray(data.issues) && data.issues[0]?.message;
    throw new Error(first ? `${data.error} ${first}` : data.error || 'Your enquiry could not be sent.');
  }
};

/** Current one-time listing fee, as configured by admins (default GH₵ 50). */
export const fetchListingFee = async () => {
  const data = (await getDoc(doc(db, 'platformSettings', 'finance'))).data() || {};
  const fee = Number(data.vendorListingFee);
  return Number.isFinite(fee) && data.vendorListingFee !== undefined && data.vendorListingFee !== '' ? Math.max(0, fee) : 50;
};
