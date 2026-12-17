/**
 * Eventnic Postgres schema (Neon). Row-level security policies, guard triggers and the
 * `app.*` helper functions live in the hand-written migration `0001_rls.sql`.
 *
 * Conventions
 * - uuid primary keys (gen_random_uuid()), created_at / updated_at on every table.
 * - Money is stored in pesewas (integer): GH₵ 12.50 → 1250. No floating point.
 * - Emails are stored lower-cased; a CHECK enforces it so uniqueness is case-insensitive.
 */
import { sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, jsonb, index, uniqueIndex, check,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};
const id = () => uuid('id').primaryKey().defaultRandom();

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------
export const userRole = pgEnum('user_role', ['ADMIN', 'ORGANIZER', 'NOMINEE', 'VOTER', 'VENDOR']);
export const accountStatus = pgEnum('account_status', ['active', 'suspended']);
export const verificationStatus = pgEnum('verification_status', ['PENDING', 'VERIFIED', 'REJECTED']);
export const eventStatus = pgEnum('event_status', ['draft', 'pending', 'published', 'rejected', 'ended']);
export const locationType = pgEnum('location_type', ['physical', 'online', 'hybrid']);
export const feeMode = pgEnum('fee_mode', ['customer', 'organizer']);
export const orderKind = pgEnum('order_kind', ['ticket', 'vote', 'listing']);
export const orderStatus = pgEnum('order_status', ['pending', 'paid', 'failed', 'needs_refund', 'refunded']);
export const voteChannel = pgEnum('vote_channel', ['web', 'ussd']);
export const nominationStatus = pgEnum('nomination_status', ['pending', 'accepted', 'rejected']);
export const withdrawalStatus = pgEnum('withdrawal_status', ['pending', 'approved', 'paid', 'rejected']);
export const listingStatus = pgEnum('listing_status', ['draft', 'pending_review', 'approved', 'rejected', 'archived']);
export const codePurpose = pgEnum('code_purpose', ['verify_email', 'reset_password', 'phone_login']);
export const authProvider = pgEnum('auth_provider', ['google']);

// ---------------------------------------------------------------------------
// Identity & auth
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: id(),
  email: text('email'),
  phone: text('phone'),
  name: text('name').notNull(),
  role: userRole('role').notNull(),
  status: accountStatus('status').notNull().default('active'),
  verificationStatus: verificationStatus('verification_status').notNull().default('PENDING'),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
  passwordHash: text('password_hash'),
  totpSecretEnc: text('totp_secret_enc'),
  totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
  /** Last accepted TOTP time step, so a code cannot be used twice. */
  totpLastStep: integer('totp_last_step'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  avatarUrl: text('avatar_url'),
  // Payout details for organizers (MoMo / bank), validated by the API.
  payout: jsonb('payout'),
  /** Organizer verification details (company name, registration number, Ghana Card). */
  organizerProfile: jsonb('organizer_profile'),
  balancePesewas: integer('balance_pesewas').notNull().default(0),
  ...timestamps,
}, (t) => [
  uniqueIndex('users_email_key').on(t.email),
  uniqueIndex('users_phone_key').on(t.phone),
  check('users_email_lower', sql`${t.email} is null or ${t.email} = lower(${t.email})`),
  check('users_has_identifier', sql`${t.email} is not null or ${t.phone} is not null`),
  check('users_balance_nonneg', sql`${t.balancePesewas} >= 0`),
  check('users_failed_logins_nonneg', sql`${t.failedLogins} >= 0`),
]);

export const authIdentities = pgTable('auth_identities', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: authProvider('provider').notNull(),
  providerUserId: text('provider_user_id').notNull(),
  ...timestamps,
}, (t) => [
  uniqueIndex('auth_identities_provider_key').on(t.provider, t.providerUserId),
  index('auth_identities_user_idx').on(t.userId),
]);

export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  mfaPassed: boolean('mfa_passed').notNull().default(false),
  ip: text('ip'),
  userAgent: text('user_agent'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
}, (t) => [
  uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
  index('sessions_user_idx').on(t.userId),
]);

export const oneTimeCodes = pgTable('one_time_codes', {
  id: id(),
  purpose: codePurpose('purpose').notNull(),
  target: text('target').notNull(), // email or E.164 phone
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('one_time_codes_target_idx').on(t.purpose, t.target),
  index('one_time_codes_hash_idx').on(t.codeHash),
  check('one_time_codes_attempts', sql`${t.attempts} between 0 and 10`),
]);

export const recoveryCodes = pgTable('recovery_codes', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [index('recovery_codes_user_idx').on(t.userId)]);

// ---------------------------------------------------------------------------
// Events, tickets, voting
// ---------------------------------------------------------------------------
export const events = pgTable('events', {
  id: id(),
  organizerId: uuid('organizer_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  organizerName: text('organizer_name').notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  category: text('category'),
  description: text('description'),
  locationType: locationType('location_type').notNull().default('physical'),
  venue: text('venue'),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  status: eventStatus('status').notNull().default('draft'),
  rejectionReason: text('rejection_reason'),
  coverUrl: text('cover_url'),
  feeMode: feeMode('fee_mode').notNull().default('customer'),
  votingEnabled: boolean('voting_enabled').notNull().default(false),
  votePricePesewas: integer('vote_price_pesewas').notNull().default(0),
  votingEndsAt: timestamp('voting_ends_at', { withTimezone: true }),
  nominationsOpen: boolean('nominations_open').notNull().default(false),
  ussdCode: text('ussd_code'),
  /** Display-only extras: speakers, agenda, map coordinates, RSVP toggle, start time label. */
  details: jsonb('details'),
  ...timestamps,
}, (t) => [
  uniqueIndex('events_slug_key').on(t.slug),
  uniqueIndex('events_ussd_code_key').on(t.ussdCode),
  index('events_organizer_idx').on(t.organizerId),
  index('events_status_starts_idx').on(t.status, t.startsAt),
  check('events_vote_price_nonneg', sql`${t.votePricePesewas} >= 0`),
  // Votes are always paid: an event can't go out for review with voting on and no price.
  check('events_voting_priced', sql`${t.status} = 'draft' or not ${t.votingEnabled} or ${t.votePricePesewas} > 0`),
  check('events_ussd_code_format', sql`${t.ussdCode} is null or ${t.ussdCode} ~ '^[A-Z0-9]{3,8}$'`),
]);

/** Co-organizers. Matched by email so someone can be added before they have an account. */
export const eventManagers = pgTable('event_managers', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  name: text('name'),
  role: text('role').notNull().default('co-admin'),
  addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
}, (t) => [
  uniqueIndex('event_managers_event_email_key').on(t.eventId, t.email),
  index('event_managers_email_idx').on(t.email),
  check('event_managers_email_lower', sql`${t.email} = lower(${t.email})`),
]);

export const ticketTiers = pgTable('ticket_tiers', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  admits: integer('admits').notNull().default(1),
  pricePesewas: integer('price_pesewas').notNull().default(0),
  quantity: integer('quantity').notNull(),
  sold: integer('sold').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps,
}, (t) => [
  index('ticket_tiers_event_idx').on(t.eventId),
  check('ticket_tiers_admits', sql`${t.admits} >= 1`),
  check('ticket_tiers_price', sql`${t.pricePesewas} >= 0`),
  check('ticket_tiers_sold', sql`${t.sold} >= 0 and ${t.sold} <= ${t.quantity}`),
]);

export const votingCategories = pgTable('voting_categories', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps,
}, (t) => [index('voting_categories_event_idx').on(t.eventId)]);

export const nominees = pgTable('nominees', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  categoryId: uuid('category_id').notNull().references(() => votingCategories.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  email: text('email'),
  /** E.164; with `email`, how a nominee claims their profile when they sign in. */
  phone: text('phone'),
  description: text('description'),
  photoUrl: text('photo_url'),
  socialLink: text('social_link'),
  code: text('code').notNull(), // short code fans dial on USSD
  voteCount: integer('vote_count').notNull().default(0),
  ...timestamps,
}, (t) => [
  uniqueIndex('nominees_event_code_key').on(t.eventId, t.code),
  index('nominees_category_idx').on(t.categoryId),
  index('nominees_user_idx').on(t.userId),
  index('nominees_email_idx').on(t.email),
  index('nominees_phone_idx').on(t.phone),
  check('nominees_email_lower', sql`${t.email} is null or ${t.email} = lower(${t.email})`),
  check('nominees_vote_count', sql`${t.voteCount} >= 0`),
]);

export const orders = pgTable('orders', {
  id: id(),
  reference: text('reference').notNull(),
  kind: orderKind('kind').notNull(),
  status: orderStatus('status').notNull().default('pending'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  eventId: uuid('event_id').references(() => events.id, { onDelete: 'restrict' }),
  listingId: uuid('listing_id'),
  buyerName: text('buyer_name'),
  buyerEmail: text('buyer_email'),
  buyerPhone: text('buyer_phone'),
  items: jsonb('items').notNull(), // priced line items, frozen at order time
  subtotalPesewas: integer('subtotal_pesewas').notNull(),
  feePesewas: integer('fee_pesewas').notNull().default(0),
  totalPesewas: integer('total_pesewas').notNull(),
  /** The organizer's share once Eventnic's fee is taken (null for listing fees). */
  payoutPesewas: integer('payout_pesewas'),
  channel: voteChannel('channel').notNull().default('web'),
  provider: text('provider').notNull().default('paystack'),
  providerData: jsonb('provider_data'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('orders_reference_key').on(t.reference),
  index('orders_event_idx').on(t.eventId),
  index('orders_user_idx').on(t.userId),
  index('orders_buyer_email_idx').on(t.buyerEmail),
  check('orders_amounts', sql`${t.subtotalPesewas} >= 0 and ${t.feePesewas} >= 0 and ${t.totalPesewas} = ${t.subtotalPesewas} + ${t.feePesewas}`),
  check('orders_buyer_email_lower', sql`${t.buyerEmail} is null or ${t.buyerEmail} = lower(${t.buyerEmail})`),
  check('orders_payout', sql`${t.payoutPesewas} is null or (${t.payoutPesewas} >= 0 and ${t.payoutPesewas} <= ${t.subtotalPesewas})`),
]);

export const tickets = pgTable('tickets', {
  id: id(),
  code: text('code').notNull(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'restrict' }),
  tierId: uuid('tier_id').notNull().references(() => ticketTiers.id, { onDelete: 'restrict' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  holderName: text('holder_name').notNull(),
  holderEmail: text('holder_email'),
  holderPhone: text('holder_phone'),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
  checkedInBy: uuid('checked_in_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps,
}, (t) => [
  uniqueIndex('tickets_code_key').on(t.code),
  index('tickets_event_idx').on(t.eventId),
  index('tickets_order_idx').on(t.orderId),
  index('tickets_holder_email_idx').on(t.holderEmail),
  check('tickets_holder_email_lower', sql`${t.holderEmail} is null or ${t.holderEmail} = lower(${t.holderEmail})`),
]);

export const votes = pgTable('votes', {
  id: id(),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'restrict' }), // null for free votes
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'restrict' }),
  nomineeId: uuid('nominee_id').notNull().references(() => nominees.id, { onDelete: 'restrict' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  quantity: integer('quantity').notNull(),
  channel: voteChannel('channel').notNull().default('web'),
  voterPhone: text('voter_phone'),
  ...timestamps,
}, (t) => [
  index('votes_event_idx').on(t.eventId),
  index('votes_nominee_idx').on(t.nomineeId),
  uniqueIndex('votes_order_key').on(t.orderId),
  check('votes_quantity', sql`${t.quantity} between 1 and 100000`),
]);

export const nominations = pgTable('nominations', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  categoryId: uuid('category_id').notNull().references(() => votingCategories.id, { onDelete: 'cascade' }),
  nomineeName: text('nominee_name').notNull(),
  nomineeEmail: text('nominee_email'),
  nomineePhone: text('nominee_phone'),
  reason: text('reason'),
  submittedByName: text('submitted_by_name'),
  submittedByEmail: text('submitted_by_email'),
  status: nominationStatus('status').notNull().default('pending'),
  ...timestamps,
}, (t) => [index('nominations_event_idx').on(t.eventId, t.status)]);

// ---------------------------------------------------------------------------
// Money out, messaging
// ---------------------------------------------------------------------------
export const withdrawalRequests = pgTable('withdrawal_requests', {
  id: id(),
  organizerId: uuid('organizer_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  amountPesewas: integer('amount_pesewas').notNull(),
  destination: jsonb('destination').notNull(),
  status: withdrawalStatus('status').notNull().default('pending'),
  adminNote: text('admin_note'),
  processedBy: uuid('processed_by').references(() => users.id, { onDelete: 'set null' }),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('withdrawal_requests_organizer_idx').on(t.organizerId),
  index('withdrawal_requests_status_idx').on(t.status, t.createdAt),
  check('withdrawal_requests_amount', sql`${t.amountPesewas} > 0`),
]);

export const broadcasts = pgTable('broadcasts', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  sentBy: uuid('sent_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  recipientCount: integer('recipient_count').notNull().default(0),
  ...timestamps,
}, (t) => [index('broadcasts_event_idx').on(t.eventId)]);

// ---------------------------------------------------------------------------
// Vendor marketplace
// ---------------------------------------------------------------------------
export const marketplaceListings = pgTable('marketplace_listings', {
  id: id(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  businessName: text('business_name').notNull(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  location: text('location').notNull(),
  pricePesewas: integer('price_pesewas'),
  email: text('email').notNull(),
  whatsapp: text('whatsapp'),
  phone: text('phone'),
  images: jsonb('images').notNull().default(sql`'[]'::jsonb`),
  status: listingStatus('status').notNull().default('draft'),
  paid: boolean('paid').notNull().default(false),
  rejectionReason: text('rejection_reason'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('marketplace_listings_owner_idx').on(t.ownerId),
  index('marketplace_listings_status_idx').on(t.status, t.category),
  check('marketplace_listings_images', sql`jsonb_typeof(${t.images}) = 'array' and jsonb_array_length(${t.images}) <= 4`),
  check('marketplace_listings_contact', sql`${t.whatsapp} is not null or ${t.phone} is not null`),
]);

export const enquiries = pgTable('enquiries', {
  id: id(),
  listingId: uuid('listing_id').notNull().references(() => marketplaceListings.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  eventDate: text('event_date'),
  message: text('message').notNull(),
  status: text('status').notNull().default('new'),
  ...timestamps,
}, (t) => [
  index('enquiries_vendor_idx').on(t.vendorId, t.createdAt),
  check('enquiries_status', sql`${t.status} in ('new', 'read', 'replied')`),
]);

// ---------------------------------------------------------------------------
// Site
// ---------------------------------------------------------------------------
export const contactMessages = pgTable('contact_messages', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  subject: text('subject'),
  message: text('message').notNull(),
  handledAt: timestamp('handled_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [index('contact_messages_created_idx').on(t.createdAt)]);

export const newsletterSubscribers = pgTable('newsletter_subscribers', {
  id: id(),
  email: text('email').notNull(),
  ...timestamps,
}, (t) => [
  uniqueIndex('newsletter_subscribers_email_key').on(t.email),
  check('newsletter_subscribers_email_lower', sql`${t.email} = lower(${t.email})`),
]);

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  ...timestamps,
});

// Row types
export type User = typeof users.$inferSelect;
export type OneTimeCode = typeof oneTimeCodes.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type TicketTierRow = typeof ticketTiers.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
export type MarketplaceListingRow = typeof marketplaceListings.$inferSelect;
export type WithdrawalRow = typeof withdrawalRequests.$inferSelect;
