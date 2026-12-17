/**
 * Vendor marketplace on Postgres: listings, the one-time listing fee, admin review and
 * enquiries. RLS decides who sees what (public: approved listings only); the listing guard
 * trigger stops vendors approving or marking their own listings as paid.
 */
import { randomUUID } from 'crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase } from '../db/client';
import type { SessionInfo } from '../auth/service';
import { logger } from '../lib/logger';
import {
  ApiError, UUID, asSystem, asUser, decodeCursor, encodeCursor, friendlyDbError, loadFees, noticeEmail, notFound,
  pageSize, requireAdmin, requireRole, requireUser, toCedis, toPesewas,
} from './common';
import { newReference, summary, type OrderDeps, type OrderSummary } from './orders';

export const VENDOR_CATEGORIES = ['venue', 'photography', 'catering', 'decor', 'mc', 'dj', 'makeup', 'rentals', 'other'] as const;
export const MAX_LISTING_IMAGES = 4;
const MAX_LISTINGS_PER_VENDOR = 20;

/** Only images uploaded to Cloudinary (signed uploads) are stored. */
export const isUploadedImage = (url: string) => /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[\w\-./,]+$/i.test(url) && url.length <= 500;
export const uploadedImage = z.string().trim().refine(isUploadedImage, 'Upload the photo again; only Eventnic uploads can be used.');

const phone = z.string().trim().max(30).regex(/^\+?[\d\s-]{9,20}$/, 'Enter a valid phone number.');
const optionalPhone = z.union([phone, z.literal('')]).optional().transform((v) => (v ? v.replace(/[\s-]/g, '') : null));

export const listingInput = z.object({
  businessName: z.string().trim().min(2, 'Enter your business name.').max(120),
  title: z.string().trim().min(3, 'Give your listing a title.').max(120),
  category: z.enum(VENDOR_CATEGORIES, { message: 'Pick a category.' }),
  description: z.string().trim().min(20, 'Describe your service in at least 20 characters.').max(3000),
  priceFrom: z.number().min(0).max(10_000_000).nullable().optional(),
  location: z.string().trim().min(2, 'Enter where you work.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  whatsapp: optionalPhone,
  phone: optionalPhone,
  images: z.array(uploadedImage).max(MAX_LISTING_IMAGES, `Add at most ${MAX_LISTING_IMAGES} photos.`).default([]),
}).strict().refine((v) => v.whatsapp || v.phone, { message: 'Add a WhatsApp or phone number so clients can reach you.', path: ['phone'] });
export type ListingInput = z.infer<typeof listingInput>;

export const enquiryInput = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  phone: optionalPhone,
  eventDate: z.string().trim().max(40).optional(),
  message: z.string().trim().min(10, 'Tell the vendor a little more (at least 10 characters).').max(2000),
}).strict();

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------
const ms = (d: Date | null) => (d ? d.getTime() : undefined);

export interface ListingView {
  id: string;
  ownerId?: string;
  businessName: string;
  title: string;
  category: string;
  description: string;
  priceFrom: number | null;
  location: string;
  email: string;
  whatsapp: string;
  phone: string;
  images: string[];
  status?: s.MarketplaceListingRow['status'];
  paid?: boolean;
  rejectionReason?: string | null;
  submittedAt?: number;
  reviewedAt?: number;
  createdAt: number;
  updatedAt: number;
}

function view(row: s.MarketplaceListingRow, full: boolean): ListingView {
  const base: ListingView = {
    id: row.id,
    businessName: row.businessName,
    title: row.title,
    category: row.category,
    description: row.description,
    priceFrom: row.pricePesewas == null ? null : toCedis(row.pricePesewas),
    location: row.location,
    email: row.email,
    whatsapp: row.whatsapp ?? '',
    phone: row.phone ?? '',
    images: Array.isArray(row.images) ? (row.images as string[]) : [],
    reviewedAt: ms(row.approvedAt),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
  if (!full) return base;
  return {
    ...base,
    ownerId: row.ownerId,
    status: row.status,
    paid: row.paid,
    rejectionReason: row.rejectionReason,
    submittedAt: ms(row.submittedAt),
  };
}

const columns = (input: ListingInput) => ({
  businessName: input.businessName,
  title: input.title,
  category: input.category,
  description: input.description,
  pricePesewas: input.priceFrom ? toPesewas(input.priceFrom) : null,
  location: input.location,
  email: input.email,
  whatsapp: input.whatsapp,
  phone: input.phone,
  images: input.images,
});

const canSeeAll = (auth: SessionInfo | undefined, row: s.MarketplaceListingRow) =>
  Boolean(auth && !auth.mfaRequired && (auth.user.id === row.ownerId || auth.user.role === 'ADMIN'));

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------
const listedAt = sql<Date>`coalesce(${s.marketplaceListings.approvedAt}, ${s.marketplaceListings.createdAt})`;

export async function listApproved(db: AppDatabase, opts: { category?: string; q?: string; cursor?: string; limit?: number }) {
  const limit = pageSize(opts.limit, 60);
  const cursor = decodeCursor(opts.cursor);
  const rows = await asUser(db, undefined, (tx) => {
    const where = [eq(s.marketplaceListings.status, 'approved')];
    if (opts.category && (VENDOR_CATEGORIES as readonly string[]).includes(opts.category)) where.push(eq(s.marketplaceListings.category, opts.category));
    if (opts.q) {
      const like = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(sql`(${s.marketplaceListings.title} ilike ${like} or ${s.marketplaceListings.businessName} ilike ${like} or ${s.marketplaceListings.location} ilike ${like})`);
    }
    if (cursor) where.push(sql`(${listedAt}, ${s.marketplaceListings.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)`);
    return tx.select().from(s.marketplaceListings).where(and(...where))
      .orderBy(desc(listedAt), desc(s.marketplaceListings.id)).limit(limit + 1);
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    listings: page.map((r) => view(r, false)),
    nextCursor: rows.length > limit && last ? encodeCursor(last.approvedAt ?? last.createdAt, last.id) : null,
  };
}

/** Approved listings for everyone; the owner and admins also see drafts and rejected ones. */
export async function getListing(db: AppDatabase, auth: SessionInfo | undefined, id: string): Promise<ListingView> {
  if (!UUID.test(id)) throw notFound('Listing');
  const [row] = await asUser(db, auth, (tx) => tx.select().from(s.marketplaceListings).where(eq(s.marketplaceListings.id, id)).limit(1));
  if (!row) throw notFound('Listing');
  return view(row, canSeeAll(auth, row));
}

/** Stores an enquiry and emails the vendor. Only approved listings take enquiries. */
export async function sendEnquiry(deps: OrderDeps, listingId: string, input: z.infer<typeof enquiryInput>) {
  if (!UUID.test(listingId)) throw notFound('Listing');
  const [listing] = await asUser(deps.db, undefined, (tx) => tx.select().from(s.marketplaceListings)
    .where(and(eq(s.marketplaceListings.id, listingId), eq(s.marketplaceListings.status, 'approved'))).limit(1));
  if (!listing) throw notFound('Listing');
  // No RETURNING: an anonymous sender can't read enquiries back.
  await asUser(deps.db, undefined, (tx) => tx.insert(s.enquiries).values({
    id: randomUUID(),
    listingId: listing.id,
    vendorId: listing.ownerId,
    name: input.name,
    email: input.email,
    phone: input.phone,
    eventDate: input.eventDate || null,
    message: input.message,
  }));
  const base = deps.appUrl.replace(/\/$/, '');
  const mail = noticeEmail(listing.businessName, [
    `You have a new enquiry about "${listing.title}" on Eventnic.`,
    `From: ${input.name} <${input.email}>${input.phone ? `, ${input.phone}` : ''}`,
    ...(input.eventDate ? [`Event date: ${input.eventDate}`] : []),
    input.message,
    'Reply to them directly by email or phone.',
  ], { label: 'See your enquiries', url: `${base}/vendor/enquiries` });
  deps.mailer.send({ to: listing.email, subject: `New enquiry: ${listing.title}`, ...mail })
    .catch((err) => logger.warn('Enquiry email failed', { listingId, error: (err as Error).message }));
  return { sent: true };
}

// ---------------------------------------------------------------------------
// Vendors
// ---------------------------------------------------------------------------
export async function myListings(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireUser(auth);
  const rows = await asUser(db, me, (tx) => tx.select().from(s.marketplaceListings)
    .where(eq(s.marketplaceListings.ownerId, me.user.id)).orderBy(desc(s.marketplaceListings.updatedAt)));
  return rows.map((r) => view(r, true));
}

export async function createListing(db: AppDatabase, auth: SessionInfo | undefined, input: ListingInput) {
  const me = requireRole(auth, 'VENDOR');
  return asUser(db, me, async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.marketplaceListings).where(eq(s.marketplaceListings.ownerId, me.user.id));
    if (n >= MAX_LISTINGS_PER_VENDOR) throw new ApiError(422, 'too_many_listings', `You can have at most ${MAX_LISTINGS_PER_VENDOR} listings.`);
    try {
      const [row] = await tx.insert(s.marketplaceListings).values({ ownerId: me.user.id, ...columns(input) }).returning();
      return view(row, true);
    } catch (err) {
      friendlyDbError(err);
    }
  });
}

async function ownListing(db: AppDatabase, me: SessionInfo, id: string) {
  if (!UUID.test(id)) throw notFound('Listing');
  const [row] = await asUser(db, me, (tx) => tx.select().from(s.marketplaceListings)
    .where(and(eq(s.marketplaceListings.id, id), eq(s.marketplaceListings.ownerId, me.user.id))).limit(1));
  if (!row) throw notFound('Listing');
  return row;
}

/** Saves edits. Editing an approved listing sends it back for review (no new fee). */
export async function updateListing(db: AppDatabase, auth: SessionInfo | undefined, id: string, input: ListingInput) {
  const me = requireUser(auth);
  const current = await ownListing(db, me, id);
  const resubmitted = current.status === 'approved';
  const [row] = await asUser(db, me, async (tx) => {
    try {
      return await tx.update(s.marketplaceListings)
        .set({ ...columns(input), ...(resubmitted ? { status: 'pending_review' as const, submittedAt: new Date() } : {}) })
        .where(eq(s.marketplaceListings.id, current.id)).returning();
    } catch (err) {
      friendlyDbError(err);
    }
  });
  return { listing: view(row, true), resubmitted };
}

export async function deleteListing(db: AppDatabase, auth: SessionInfo | undefined, id: string) {
  const me = requireUser(auth);
  if (!UUID.test(id)) throw notFound('Listing');
  const deleted = await asUser(db, me, (tx) => tx.delete(s.marketplaceListings).where(eq(s.marketplaceListings.id, id)).returning({ id: s.marketplaceListings.id }));
  if (!deleted.length) throw notFound('Listing');
}

export interface SubmitResult {
  listing: ListingView;
  /** Set when the listing fee still has to be paid with Paystack. */
  payment?: OrderSummary;
}

/**
 * Sends a listing for review. The first time, that needs the one-time listing fee: we return a
 * pending order to pay, and the listing moves to review once Paystack confirms it. A paid
 * listing that was rejected can be fixed and resubmitted without paying again.
 */
export async function submitListing(deps: OrderDeps, auth: SessionInfo | undefined, id: string): Promise<SubmitResult> {
  const me = requireUser(auth);
  const listing = await ownListing(deps.db, me, id);
  if (listing.status === 'pending_review') return { listing: view(listing, true) };
  if (listing.status === 'approved') throw new ApiError(409, 'already_approved', 'This listing is already live.');

  if (listing.paid) {
    const [row] = await asUser(deps.db, me, (tx) => tx.update(s.marketplaceListings)
      .set({ status: 'pending_review', submittedAt: new Date() }).where(eq(s.marketplaceListings.id, listing.id)).returning());
    return { listing: view(row, true) };
  }

  return asSystem(deps.db, async (tx) => {
    const fees = await loadFees(tx);
    if (fees.vendorListingFeePesewas === 0) {
      const [row] = await tx.update(s.marketplaceListings)
        .set({ paid: true, status: 'pending_review', submittedAt: new Date() })
        .where(and(eq(s.marketplaceListings.id, listing.id), eq(s.marketplaceListings.paid, false))).returning();
      return { listing: view(row ?? listing, true) };
    }
    const [order] = await tx.insert(s.orders).values({
      reference: newReference('listing'),
      kind: 'listing',
      userId: me.user.id,
      listingId: listing.id,
      buyerName: me.user.name,
      buyerEmail: (me.user.email ?? listing.email).toLowerCase(),
      buyerPhone: me.user.phone,
      items: { listingId: listing.id, fee: fees.vendorListingFeePesewas },
      subtotalPesewas: fees.vendorListingFeePesewas,
      feePesewas: 0,
      totalPesewas: fees.vendorListingFeePesewas,
    }).returning();
    return { listing: view(listing, true), payment: summary(order) };
  });
}

export async function myEnquiries(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireUser(auth);
  const rows = await asUser(db, me, (tx) => tx.select({
    id: s.enquiries.id,
    listingId: s.enquiries.listingId,
    listingTitle: s.marketplaceListings.title,
    name: s.enquiries.name,
    email: s.enquiries.email,
    phone: s.enquiries.phone,
    eventDate: s.enquiries.eventDate,
    message: s.enquiries.message,
    status: s.enquiries.status,
    createdAt: s.enquiries.createdAt,
  }).from(s.enquiries)
    .innerJoin(s.marketplaceListings, eq(s.marketplaceListings.id, s.enquiries.listingId))
    .where(eq(s.enquiries.vendorId, me.user.id))
    .orderBy(desc(s.enquiries.createdAt)).limit(200));
  return rows.map((r) => ({ ...r, phone: r.phone ?? '', eventDate: r.eventDate ?? '', createdAt: r.createdAt.getTime() }));
}

export async function setEnquiryStatus(db: AppDatabase, auth: SessionInfo | undefined, id: string, status: 'new' | 'read' | 'replied') {
  const me = requireUser(auth);
  if (!UUID.test(id)) throw notFound('Enquiry');
  const rows = await asUser(db, me, (tx) => tx.update(s.enquiries).set({ status })
    .where(and(eq(s.enquiries.id, id), eq(s.enquiries.vendorId, me.user.id))).returning({ id: s.enquiries.id }));
  if (!rows.length) throw notFound('Enquiry');
  return { id, status };
}

// ---------------------------------------------------------------------------
// Admin review
// ---------------------------------------------------------------------------
export async function listForReview(db: AppDatabase, auth: SessionInfo | undefined, status: s.MarketplaceListingRow['status']) {
  const me = requireAdmin(auth);
  const rows = await asUser(db, me, (tx) => tx.select().from(s.marketplaceListings)
    .where(eq(s.marketplaceListings.status, status))
    .orderBy(status === 'pending_review' ? s.marketplaceListings.submittedAt : desc(s.marketplaceListings.updatedAt)).limit(200));
  return rows.map((r) => view(r, true));
}

export async function reviewListing(deps: OrderDeps, auth: SessionInfo | undefined, id: string, decision: 'approve' | 'reject', reason?: string) {
  const me = requireAdmin(auth);
  if (!UUID.test(id)) throw notFound('Listing');
  const row = await asUser(deps.db, me, async (tx) => {
    const [current] = await tx.select().from(s.marketplaceListings).where(eq(s.marketplaceListings.id, id)).for('update').limit(1);
    if (!current) throw notFound('Listing');
    if (current.status !== 'pending_review' && !(decision === 'reject' && current.status === 'approved')) {
      throw new ApiError(409, 'invalid_state', 'Only listings waiting for review can be approved.');
    }
    if (decision === 'approve' && !current.paid) throw new ApiError(409, 'unpaid', 'This listing fee has not been paid.');
    const [updated] = await tx.update(s.marketplaceListings).set(decision === 'approve'
      ? { status: 'approved', approvedAt: new Date(), rejectionReason: null }
      : { status: 'rejected', rejectionReason: reason || 'Please review and update your listing.' })
      .where(eq(s.marketplaceListings.id, id)).returning();
    return updated;
  });
  const base = deps.appUrl.replace(/\/$/, '');
  const mail = decision === 'approve'
    ? noticeEmail(row.businessName, [`Your listing "${row.title}" is now live on the Eventnic marketplace.`], { label: 'See your listing', url: `${base}/marketplace/${row.id}` })
    : noticeEmail(row.businessName, [`Your listing "${row.title}" needs changes before it can go live.`, `Reason: ${row.rejectionReason}`, 'Edit it and send it for review again; there is no new fee.'], { label: 'Edit your listing', url: `${base}/vendor` });
  deps.mailer.send({ to: row.email, subject: decision === 'approve' ? 'Your listing is live' : 'Your listing needs changes', ...mail })
    .catch((err) => logger.warn('Listing review email failed', { id, error: (err as Error).message }));
  return view(row, true);
}
