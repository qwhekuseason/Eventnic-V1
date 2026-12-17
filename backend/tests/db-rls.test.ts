/**
 * Row-level security and constraint tests, run against a real Postgres (PGlite, in-process)
 * with the same migrations Neon gets.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { withRequestDb, systemContext, anonContext, type AppDatabase, type DbContext } from '../src/db/client';

jest.setTimeout(60_000);

let client: PGlite;
let db: AppDatabase;

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  orgA: '00000000-0000-4000-8000-000000000002',
  orgB: '00000000-0000-4000-8000-000000000003',
  vendor: '00000000-0000-4000-8000-000000000004',
  voter: '00000000-0000-4000-8000-000000000005',
  nomineeUser: '00000000-0000-4000-8000-000000000006',
};
const as = (role: DbContext['role'], userId: string): DbContext => ({ role, userId });
const admin = as('ADMIN', ids.admin);
const orgA = as('ORGANIZER', ids.orgA);
const orgB = as('ORGANIZER', ids.orgB);
const vendor = as('VENDOR', ids.vendor);
const voter = as('VOTER', ids.voter);
const nomineeUser = as('NOMINEE', ids.nomineeUser);

let publishedEvent: string;
let pendingEventA: string;
let pendingEventB: string;
let tierId: string;
let nomineeId: string;
let ticketId: string;
let approvedListing: string;
let draftListing: string;

/** Postgres error code, whether drizzle wraps the driver error or not. */
const pgCode = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code ?? 'unknown';
  }
};
const RLS_VIOLATION = '42501'; // insufficient_privilege: RLS WITH CHECK and our guard triggers
const CHECK_VIOLATION = '23514';

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });

  await withRequestDb(db, systemContext, async (tx) => {
    await tx.insert(s.users).values([
      { id: ids.admin, email: 'admin@test.local', name: 'Admin', role: 'ADMIN' },
      { id: ids.orgA, email: 'a@test.local', name: 'Org A', role: 'ORGANIZER' },
      { id: ids.orgB, email: 'b@test.local', name: 'Org B', role: 'ORGANIZER' },
      { id: ids.vendor, email: 'vendor@test.local', name: 'Vendor', role: 'VENDOR' },
      { id: ids.voter, email: 'voter@test.local', name: 'Voter', role: 'VOTER' },
      { id: ids.nomineeUser, email: 'nominee@test.local', name: 'Nominee', role: 'NOMINEE' },
    ]);
    const [pub, penA, penB] = await tx.insert(s.events).values([
      { organizerId: ids.orgA, organizerName: 'Org A', slug: 'pub', title: 'Published', status: 'published', nominationsOpen: true },
      { organizerId: ids.orgA, organizerName: 'Org A', slug: 'pen-a', title: 'Pending A', status: 'pending' },
      { organizerId: ids.orgB, organizerName: 'Org B', slug: 'pen-b', title: 'Pending B', status: 'pending' },
    ]).returning({ id: s.events.id });
    publishedEvent = pub.id;
    pendingEventA = penA.id;
    pendingEventB = penB.id;

    const [tier] = await tx.insert(s.ticketTiers).values({ eventId: publishedEvent, name: 'Regular', pricePesewas: 5000, quantity: 100 }).returning();
    tierId = tier.id;
    const [cat] = await tx.insert(s.votingCategories).values({ eventId: publishedEvent, name: 'Artiste of the Year' }).returning();
    const [nom] = await tx.insert(s.nominees).values({ eventId: publishedEvent, categoryId: cat.id, userId: ids.nomineeUser, name: 'Ama', code: 'AMA1' }).returning();
    nomineeId = nom.id;

    const [order] = await tx.insert(s.orders).values({
      reference: 'tkt-1', kind: 'ticket', status: 'paid', userId: ids.voter, eventId: publishedEvent,
      buyerEmail: 'voter@test.local', items: [], subtotalPesewas: 5000, feePesewas: 0, totalPesewas: 5000,
    }).returning();
    const [ticket] = await tx.insert(s.tickets).values({
      code: 'TCK-1', orderId: order.id, eventId: publishedEvent, tierId, holderName: 'Guest', holderEmail: 'voter@test.local',
    }).returning();
    ticketId = ticket.id;

    const [appr, draft] = await tx.insert(s.marketplaceListings).values([
      { ownerId: ids.vendor, businessName: 'Kossel', title: 'Photography', category: 'photo', description: 'x', location: 'Kumasi', email: 'v@test.local', whatsapp: '0200000000', status: 'approved', paid: true },
      { ownerId: ids.vendor, businessName: 'Kossel', title: 'Draft', category: 'photo', description: 'x', location: 'Kumasi', email: 'v@test.local', phone: '0200000000' },
    ]).returning();
    approvedListing = appr.id;
    draftListing = draft.id;

    await tx.insert(s.sessions).values({ userId: ids.orgA, tokenHash: 'hash-a', expiresAt: new Date(Date.now() + 86_400_000) });
  });
});

afterAll(async () => {
  await client?.close();
});

describe('request context', () => {
  it('rejects unknown roles, non-uuid ids and signed-in roles without a user', async () => {
    await expect(withRequestDb(db, { role: 'root' as never, userId: null }, async () => 1)).rejects.toThrow('Unknown database role');
    await expect(withRequestDb(db, { role: 'VOTER', userId: "1' or '1'='1" }, async () => 1)).rejects.toThrow('uuid');
    await expect(withRequestDb(db, { role: 'ADMIN', userId: null }, async () => 1)).rejects.toThrow('needs a userId');
  });

  it('does not leak identity outside the transaction', async () => {
    await withRequestDb(db, admin, async () => undefined);
    const res = await db.execute(sql`select current_setting('app.role', true) as role, current_user as usr`);
    const row = (res as unknown as { rows: Array<{ role: string | null; usr: string }> }).rows[0];
    expect(row.role ?? '').toBe('');
    expect(row.usr).not.toBe('eventnic_app');
  });
});

describe('users', () => {
  it('only shows a user their own row; admins see everyone', async () => {
    const own = await withRequestDb(db, voter, (tx) => tx.select({ id: s.users.id }).from(s.users));
    expect(own.map((r) => r.id)).toEqual([ids.voter]);
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.users))).toHaveLength(0);
    expect(await withRequestDb(db, admin, (tx) => tx.select().from(s.users))).toHaveLength(6);
  });

  it('lets a user rename themselves but not promote themselves or edit others', async () => {
    await withRequestDb(db, voter, (tx) => tx.update(s.users).set({ name: 'Voter 2' }).where(eq(s.users.id, ids.voter)));
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.update(s.users).set({ role: 'ADMIN' }).where(eq(s.users.id, ids.voter))))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.update(s.users).set({ balancePesewas: 999_999 }).where(eq(s.users.id, ids.voter))))).toBe(RLS_VIOLATION);
    const touched = await withRequestDb(db, voter, (tx) => tx.update(s.users).set({ name: 'Hacked' }).where(eq(s.users.id, ids.orgA)).returning());
    expect(touched).toHaveLength(0);
  });

  it('lets an admin verify an organizer', async () => {
    const [row] = await withRequestDb(db, admin, (tx) => tx.update(s.users).set({ verificationStatus: 'VERIFIED' }).where(eq(s.users.id, ids.orgA)).returning());
    expect(row.verificationStatus).toBe('VERIFIED');
  });

  it('cannot be created by a signed-in non-admin', async () => {
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.insert(s.users).values({ email: 'new@test.local', name: 'X', role: 'ADMIN' })))).toBe(RLS_VIOLATION);
  });
});

describe('sessions and credentials', () => {
  it('are invisible to other users and to the public', async () => {
    expect(await withRequestDb(db, orgB, (tx) => tx.select().from(s.sessions))).toHaveLength(0);
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.sessions))).toHaveLength(0);
    expect(await withRequestDb(db, orgA, (tx) => tx.select().from(s.sessions))).toHaveLength(1);
    expect(await withRequestDb(db, admin, (tx) => tx.select().from(s.oneTimeCodes))).toHaveLength(0);
  });
});

describe('events', () => {
  it('shows the public only published events', async () => {
    const rows = await withRequestDb(db, anonContext, (tx) => tx.select({ id: s.events.id }).from(s.events));
    expect(rows.map((r) => r.id)).toEqual([publishedEvent]);
  });

  it('shows an organizer their own drafts but not another organizer’s', async () => {
    const rows = await withRequestDb(db, orgB, (tx) => tx.select({ id: s.events.id }).from(s.events));
    expect(rows.map((r) => r.id).sort()).toEqual([publishedEvent, pendingEventB].sort());
    expect(rows.map((r) => r.id)).not.toContain(pendingEventA);
  });

  it('stops an organizer editing another organizer’s event', async () => {
    const rows = await withRequestDb(db, orgB, (tx) => tx.update(s.events).set({ title: 'Mine now' }).where(eq(s.events.id, publishedEvent)).returning());
    expect(rows).toHaveLength(0);
  });

  it('stops an organizer publishing their own event; an admin can', async () => {
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.update(s.events).set({ status: 'published' }).where(eq(s.events.id, pendingEventA))))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.events).values({ organizerId: ids.orgA, organizerName: 'A', slug: 'sneaky', title: 'x', status: 'published' })))).toBe(RLS_VIOLATION);
    const [row] = await withRequestDb(db, admin, (tx) => tx.update(s.events).set({ status: 'published' }).where(eq(s.events.id, pendingEventA)).returning());
    expect(row.status).toBe('published');
  });

  it('stops creating events for someone else or as a non-organizer', async () => {
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.events).values({ organizerId: ids.orgB, organizerName: 'B', slug: 'fake', title: 'x', status: 'pending' })))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.insert(s.events).values({ organizerId: ids.voter, organizerName: 'V', slug: 'v', title: 'x', status: 'pending' })))).toBe(RLS_VIOLATION);
  });

  it('rejects a negative vote price', async () => {
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.update(s.events).set({ votePricePesewas: -1 }).where(eq(s.events.id, publishedEvent))))).toBe(CHECK_VIOLATION);
  });
});

describe('tickets and tiers', () => {
  it('only the payment service can change tickets sold', async () => {
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.update(s.ticketTiers).set({ sold: 5 }).where(eq(s.ticketTiers.id, tierId))))).toBe(RLS_VIOLATION);
    await withRequestDb(db, systemContext, (tx) => tx.update(s.ticketTiers).set({ sold: 5 }).where(eq(s.ticketTiers.id, tierId)));
  });

  it('cannot sell more tickets than exist', async () => {
    expect(await pgCode(withRequestDb(db, systemContext, (tx) => tx.update(s.ticketTiers).set({ sold: 101 }).where(eq(s.ticketTiers.id, tierId))))).toBe(CHECK_VIOLATION);
  });

  it('shows a ticket to its holder and its organizer only', async () => {
    expect(await withRequestDb(db, voter, (tx) => tx.select().from(s.tickets))).toHaveLength(1);
    expect(await withRequestDb(db, orgA, (tx) => tx.select().from(s.tickets))).toHaveLength(1);
    expect(await withRequestDb(db, orgB, (tx) => tx.select().from(s.tickets))).toHaveLength(0);
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.tickets))).toHaveLength(0);
  });

  it('lets the organizer check a ticket in but not rewrite it', async () => {
    const [row] = await withRequestDb(db, orgA, (tx) => tx.update(s.tickets).set({ checkedInAt: new Date(), checkedInBy: ids.orgA }).where(eq(s.tickets.id, ticketId)).returning());
    expect(row.checkedInAt).not.toBeNull();
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.update(s.tickets).set({ holderName: 'Someone else' }).where(eq(s.tickets.id, ticketId))))).toBe(RLS_VIOLATION);
    const other = await withRequestDb(db, orgB, (tx) => tx.update(s.tickets).set({ checkedInAt: new Date(), checkedInBy: ids.orgB }).where(eq(s.tickets.id, ticketId)).returning());
    expect(other).toHaveLength(0);
  });

  it('cannot be issued outside the payment service', async () => {
    expect(await pgCode(withRequestDb(db, orgA, async (tx) => {
      const [order] = await tx.select().from(s.orders).limit(1);
      await tx.insert(s.tickets).values({ code: 'FREE', orderId: order.id, eventId: publishedEvent, tierId, holderName: 'x' });
    }))).toBe(RLS_VIOLATION);
  });
});

describe('orders and votes', () => {
  it('cannot be written by users, and are visible to the buyer and the organizer', async () => {
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.insert(s.orders).values({ reference: 'tkt-x', kind: 'ticket', items: [], subtotalPesewas: 0, totalPesewas: 0 })))).toBe(RLS_VIOLATION);
    const updated = await withRequestDb(db, voter, (tx) => tx.update(s.orders).set({ status: 'refunded' }).returning());
    expect(updated).toHaveLength(0);
    expect(await withRequestDb(db, voter, (tx) => tx.select().from(s.orders))).toHaveLength(1);
    expect(await withRequestDb(db, orgA, (tx) => tx.select().from(s.orders))).toHaveLength(1);
    expect(await withRequestDb(db, orgB, (tx) => tx.select().from(s.orders))).toHaveLength(0);
  });

  it('rejects totals that do not add up', async () => {
    expect(await pgCode(withRequestDb(db, systemContext, (tx) => tx.insert(s.orders).values({ reference: 'tkt-bad', kind: 'ticket', items: [], subtotalPesewas: 100, feePesewas: 10, totalPesewas: 50 })))).toBe(CHECK_VIOLATION);
  });

  it('only the voting service can add votes or change counts', async () => {
    expect(await pgCode(withRequestDb(db, voter, (tx) => tx.insert(s.votes).values({ eventId: publishedEvent, nomineeId, quantity: 1000 })))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.update(s.nominees).set({ voteCount: 1000 }).where(eq(s.nominees.id, nomineeId))))).toBe(RLS_VIOLATION);
    await withRequestDb(db, systemContext, async (tx) => {
      await tx.insert(s.votes).values({ eventId: publishedEvent, nomineeId, quantity: 3 });
      await tx.update(s.nominees).set({ voteCount: sql`${s.nominees.voteCount} + 3` }).where(eq(s.nominees.id, nomineeId));
    });
    const [n] = await withRequestDb(db, anonContext, (tx) => tx.select().from(s.nominees).where(eq(s.nominees.id, nomineeId)));
    expect(n.voteCount).toBe(3);
  });

  it('lets a nominee edit their bio but not their name or code', async () => {
    const [row] = await withRequestDb(db, nomineeUser, (tx) => tx.update(s.nominees).set({ description: 'Singer' }).where(eq(s.nominees.id, nomineeId)).returning());
    expect(row.description).toBe('Singer');
    expect(await pgCode(withRequestDb(db, nomineeUser, (tx) => tx.update(s.nominees).set({ code: 'NEW' }).where(eq(s.nominees.id, nomineeId))))).toBe(RLS_VIOLATION);
  });

  it('takes public nominations only while they are open', async () => {
    const [cat] = await withRequestDb(db, anonContext, (tx) => tx.select().from(s.votingCategories));
    await withRequestDb(db, anonContext, (tx) => tx.insert(s.nominations).values({ eventId: publishedEvent, categoryId: cat.id, nomineeName: 'Kwesi' }));
    expect(await pgCode(withRequestDb(db, anonContext, (tx) => tx.insert(s.nominations).values({ eventId: pendingEventB, categoryId: cat.id, nomineeName: 'X' })))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, anonContext, (tx) => tx.insert(s.nominations).values({ eventId: publishedEvent, categoryId: cat.id, nomineeName: 'X', status: 'accepted' })))).toBe(RLS_VIOLATION);
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.nominations))).toHaveLength(0);
    expect(await withRequestDb(db, orgA, (tx) => tx.select().from(s.nominations))).toHaveLength(1);
  });
});

describe('withdrawals', () => {
  it('lets organizers request their own pending withdrawals only', async () => {
    await withRequestDb(db, orgA, (tx) => tx.insert(s.withdrawalRequests).values({ organizerId: ids.orgA, amountPesewas: 1000, destination: { type: 'momo' } }));
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.withdrawalRequests).values({ organizerId: ids.orgB, amountPesewas: 1000, destination: {} })))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.withdrawalRequests).values({ organizerId: ids.orgA, amountPesewas: 1000, destination: {}, status: 'paid' })))).toBe(RLS_VIOLATION);
    const approved = await withRequestDb(db, orgA, (tx) => tx.update(s.withdrawalRequests).set({ status: 'approved' }).returning());
    expect(approved).toHaveLength(0);
    expect(await withRequestDb(db, orgB, (tx) => tx.select().from(s.withdrawalRequests))).toHaveLength(0);
  });
});

describe('marketplace', () => {
  it('shows the public approved listings only', async () => {
    const rows = await withRequestDb(db, anonContext, (tx) => tx.select({ id: s.marketplaceListings.id }).from(s.marketplaceListings));
    expect(rows.map((r) => r.id)).toEqual([approvedListing]);
  });

  it('lets a vendor submit for review once the fee is paid, but not approve or mark as paid', async () => {
    expect(await pgCode(withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ status: 'pending_review' }).where(eq(s.marketplaceListings.id, draftListing))))).toBe(RLS_VIOLATION);
    await withRequestDb(db, systemContext, (tx) => tx.update(s.marketplaceListings).set({ paid: true }).where(eq(s.marketplaceListings.id, draftListing)));
    await withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ status: 'pending_review' }).where(eq(s.marketplaceListings.id, draftListing)));
    await withRequestDb(db, systemContext, (tx) => tx.update(s.marketplaceListings).set({ paid: false }).where(eq(s.marketplaceListings.id, draftListing)));
    expect(await pgCode(withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ status: 'approved' }).where(eq(s.marketplaceListings.id, draftListing))))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ paid: true }).where(eq(s.marketplaceListings.id, draftListing))))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.marketplaceListings).values({ ownerId: ids.orgA, businessName: 'x', title: 'x', category: 'x', description: 'x', location: 'x', email: 'x@test.local', phone: '1' })))).toBe(RLS_VIOLATION);
  });

  it('limits listings to four images and requires a phone or WhatsApp', async () => {
    expect(await pgCode(withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ images: ['a', 'b', 'c', 'd', 'e'] }).where(eq(s.marketplaceListings.id, draftListing))))).toBe(CHECK_VIOLATION);
    expect(await pgCode(withRequestDb(db, vendor, (tx) => tx.update(s.marketplaceListings).set({ phone: null }).where(eq(s.marketplaceListings.id, draftListing))))).toBe(CHECK_VIOLATION);
  });

  it('accepts enquiries for approved listings only, readable by the vendor', async () => {
    await withRequestDb(db, anonContext, (tx) => tx.insert(s.enquiries).values({ listingId: approvedListing, vendorId: ids.vendor, name: 'Kofi', email: 'k@test.local', message: 'Available on 30 Jan?' }));
    expect(await pgCode(withRequestDb(db, anonContext, (tx) => tx.insert(s.enquiries).values({ listingId: draftListing, vendorId: ids.vendor, name: 'K', email: 'k@test.local', message: 'x' })))).toBe(RLS_VIOLATION);
    expect(await pgCode(withRequestDb(db, anonContext, (tx) => tx.insert(s.enquiries).values({ listingId: approvedListing, vendorId: ids.orgA, name: 'K', email: 'k@test.local', message: 'x' })))).toBe(RLS_VIOLATION);
    expect(await withRequestDb(db, vendor, (tx) => tx.select().from(s.enquiries))).toHaveLength(1);
    expect(await withRequestDb(db, orgA, (tx) => tx.select().from(s.enquiries))).toHaveLength(0);
  });
});

describe('site tables', () => {
  it('takes contact messages and sign-ups from anyone but only staff can read them', async () => {
    await withRequestDb(db, anonContext, (tx) => tx.insert(s.contactMessages).values({ name: 'A', email: 'a@test.local', message: 'Hi' }));
    await withRequestDb(db, anonContext, (tx) => tx.insert(s.newsletterSubscribers).values({ email: 'news@test.local' }));
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.contactMessages))).toHaveLength(0);
    expect(await withRequestDb(db, voter, (tx) => tx.select().from(s.newsletterSubscribers))).toHaveLength(0);
    expect(await withRequestDb(db, admin, (tx) => tx.select().from(s.contactMessages))).toHaveLength(1);
  });

  it('stores emails in lower case only', async () => {
    expect(await pgCode(withRequestDb(db, anonContext, (tx) => tx.insert(s.newsletterSubscribers).values({ email: 'Mixed@Test.local' })))).toBe(CHECK_VIOLATION);
  });

  it('lets only staff change platform settings', async () => {
    expect(await pgCode(withRequestDb(db, orgA, (tx) => tx.insert(s.platformSettings).values({ key: 'fee', value: 0 })))).toBe(RLS_VIOLATION);
    await withRequestDb(db, admin, (tx) => tx.insert(s.platformSettings).values({ key: 'fee', value: 5 }));
    expect(await withRequestDb(db, anonContext, (tx) => tx.select().from(s.platformSettings))).toHaveLength(1);
  });
});
