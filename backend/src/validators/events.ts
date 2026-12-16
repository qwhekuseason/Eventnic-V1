import { z } from 'zod';

export const createEventSchema = z.object({
  body: z.object({
    data: z.object({
      title: z.string().min(1),
      category: z.string(),
      locationType: z.string(),
      location: z.string(),
      locationCoordinates: z.object({
        lat: z.number(),
        lng: z.number(),
      }).nullable().optional(),
      description: z.string(),
      date: z.string(),
      time: z.string(),
      coverImage: z.string().optional(),
      votingEndDate: z.string().optional(),
      ticketTiers: z.array(z.any()),
      votingCategories: z.array(z.any()),
      feeBearer: z.enum(['customer', 'organizer']).optional(),
      coAdmins: z.array(z.any()).optional(),
    }),
    status: z.string(),
    organizerEmail: z.string().optional(),
    organizerName: z.string(),
    votePrice: z.number().optional(),
  }),
});

export const purchaseTicketSchema = z.object({
  body: z.object({
    eventId: z.string().min(1),
    tierId: z.string().min(1),
    qty: z.number().int().min(1),
    attendeeNames: z.array(z.string()).optional(),
    reference: z.string().min(1).optional(),
    buyerName: z.string().optional(),
    buyerEmail: z.string().optional(),
    buyerPhone: z.string().optional(),
  }),
});

export const castVoteSchema = z.object({
  body: z.object({
    eventId: z.string().min(1),
    categoryId: z.string().min(1),
    nomineeId: z.string().min(1),
    qty: z.number().int().min(1),
    voterId: z.string().min(1),
    reference: z.string().min(1).optional(),
  }),
});

export const broadcastSchema = z.object({
  body: z.object({
    eventId: z.string().min(1),
    subject: z.string().optional(),
    message: z.string().min(1),
    targetAudience: z.string(),
    channel: z.enum(['email', 'sms', 'whatsapp', 'all']).optional(),
  }),
});

const trimmed = (max: number) => z.string().trim().max(max);

export const createOrderSchema = z.object({
  body: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('ticket'),
      eventId: z.string().min(1).max(100),
      tierId: z.string().min(1).max(100),
      qty: z.number().int().min(1).max(50),
      attendeeNames: z.array(trimmed(200)).max(500).optional(),
      buyerName: trimmed(200).optional(),
      buyerEmail: z.string().trim().email().max(254).optional(),
      buyerPhone: trimmed(30).optional(),
    }),
    z.object({
      type: z.literal('listing'),
      listingId: z.string().min(1).max(100),
    }),
    z.object({
      type: z.literal('vote'),
      eventId: z.string().min(1).max(100),
      categoryId: z.string().min(1).max(100),
      nomineeId: z.string().min(1).max(100),
      qty: z.number().int().min(1).max(10000),
      voterId: trimmed(100).optional(),
      buyerName: trimmed(200).optional(),
      buyerEmail: z.string().trim().email().max(254).optional(),
      buyerPhone: trimmed(30).optional(),
    }),
  ]),
});

export const createEnquirySchema = z.object({
  body: z.object({
    listingId: z.string().min(1).max(100),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().max(30).optional(),
    eventDate: z.string().trim().max(20).optional(),
    message: z.string().trim().min(10).max(2000),
  }),
});
