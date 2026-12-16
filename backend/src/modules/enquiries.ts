import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpError } from './auth';
import { sendError } from './events';
import { transporter } from './email';
import { logger } from '../lib/logger';

const APP_URL = process.env.APP_URL || 'https://eventnic-v1-nw.vercel.app';

const escapeHtml = (s: string) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * POST /api/enquiries — an organizer asks a vendor about their service. Stored for the vendor's
 * dashboard and emailed to the vendor (reply-to the organizer). Only approved listings accept
 * enquiries. Rate-limited at the route.
 */
export const createEnquiry = async (req: Request, res: Response): Promise<void> => {
  try {
    const { listingId, name, email, phone, eventDate, message } = req.body as {
      listingId: string; name: string; email: string; phone?: string; eventDate?: string; message: string;
    };
    const db = getFirestore();
    const snap = await db.collection('marketplace').doc(listingId).get();
    const listing = snap.exists ? (snap.data() as { ownerId: string; status: string; title: string; businessName?: string; email?: string }) : null;
    if (!listing || listing.status !== 'approved') throw new HttpError(404, 'This vendor is not available');

    const id = randomBytes(12).toString('hex');
    await db.collection('enquiries').doc(id).set({
      id,
      listingId,
      vendorId: listing.ownerId,
      listingTitle: listing.title,
      name,
      email: email.toLowerCase(),
      phone: phone || '',
      eventDate: eventDate || '',
      message,
      status: 'new',
      createdAt: Date.now(),
    });

    if (listing.email && process.env.SMTP_USER && process.env.SMTP_PASS) {
      transporter
        .sendMail({
          from: `"Eventnic Marketplace" <${process.env.SMTP_USER}>`,
          to: listing.email,
          replyTo: email,
          subject: `New enquiry for ${listing.title}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px">
            <h2 style="color:#5b3fd6">You have a new enquiry</h2>
            <p><strong>${escapeHtml(name)}</strong> is interested in <strong>${escapeHtml(listing.title)}</strong>.</p>
            ${eventDate ? `<p>Event date: ${escapeHtml(eventDate)}</p>` : ''}
            <blockquote style="border-left:3px solid #e7e5ee;margin:0;padding:8px 12px;color:#333;white-space:pre-wrap">${escapeHtml(message)}</blockquote>
            <p>Reply to this email to answer them${phone ? `, or call ${escapeHtml(phone)}` : ''}.</p>
            <p><a href="${APP_URL}/vendor/enquiries">Open your enquiries</a></p>
          </div>`,
        })
        .catch((err) => logger.warn('Enquiry email failed', err, { enquiryId: id }));
    }

    res.status(201).location(`/api/enquiries/${id}`).json({ id, status: 'sent' });
  } catch (error) {
    sendError(res, error, 'Could not send your enquiry');
  }
};
