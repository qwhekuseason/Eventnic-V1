import { Request, Response } from 'express';
import { getFirestore } from 'firebase-admin/firestore';
import { transporter } from './email';
import { logger } from '../lib/logger';

const APP_URL = process.env.APP_URL || 'https://eventnic-v1-nw.vercel.app';

const escapeHtml = (s: string) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Public view of a ticket: what the holder needs to show at the door, nothing about the buyer. */
const toPublicTicket = (t: any, event: any) => {
  const tier = (event?.ticketTiers || []).find((x: any) => x.id === t.tierId);
  return {
    id: t.id,
    eventId: t.eventId,
    tierId: t.tierId,
    tierName: tier?.name || t.tierName || '',
    attendeeName: t.attendeeName || t.customerName || '',
    status: t.status,
    createdAt: t.createdAt,
  };
};

export const emailTickets = async (to: string, tickets: any[]) => {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) throw new Error('Email is not configured');

  const db = getFirestore();
  const eventIds = [...new Set(tickets.map((t) => t.eventId))];
  const events = new Map<string, any>();
  for (const id of eventIds) {
    const snap = await db.collection('events').doc(id).get();
    if (snap.exists) events.set(id, snap.data());
  }

  const rows = tickets
    .map((t) => {
      const ev = events.get(t.eventId);
      const pub = toPublicTicket(t, ev);
      const link = `${APP_URL}/ticket-lookup?id=${encodeURIComponent(t.id)}`;
      return `<tr>
        <td style="padding:12px;border-bottom:1px solid #eee">
          <strong>${escapeHtml(ev?.title || 'Event')}</strong><br/>
          <span style="color:#666;font-size:13px">${escapeHtml(ev?.date || '')} ${escapeHtml(ev?.time || '')} · ${escapeHtml(ev?.location || '')}</span><br/>
          <span style="font-size:13px">${escapeHtml(pub.tierName)}${pub.attendeeName ? ' · ' + escapeHtml(pub.attendeeName) : ''}</span>
        </td>
        <td style="padding:12px;border-bottom:1px solid #eee;text-align:right">
          <a href="${link}" style="background:#6d28d9;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none;font-size:13px">View ticket</a>
        </td>
      </tr>`;
    })
    .join('');

  await transporter.sendMail({
    from: `"Eventnic Tickets" <${process.env.SMTP_USER}>`,
    to,
    subject: tickets.length === 1 ? 'Your Eventnic ticket' : `Your ${tickets.length} Eventnic tickets`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto">
      <h2 style="color:#6d28d9">Here are your tickets</h2>
      <p>Open a ticket to show its QR code at the entrance.</p>
      <table style="width:100%;border-collapse:collapse">${rows}</table>
      <p style="color:#888;font-size:12px;margin-top:24px">If you didn't request this, you can ignore this email.</p>
    </div>`,
  });
};

const normalizePhone = (s: string) => s.replace(/[\s-]/g, '');
const isPhone = (s: string) => /^\+?[0-9]{8,15}$/.test(normalizePhone(s));

/**
 * POST /api/tickets/lookup { term }
 * - Ticket ID → returns that ticket (holding the ID is holding the ticket).
 * - Email / phone → emails the matching tickets to the address used at checkout and never
 *   reveals in the response whether any were found, so tickets can't be harvested by email.
 */
export const lookupTickets = async (req: Request, res: Response): Promise<void> => {
  try {
    const term = String(req.body?.term || '').trim();
    if (!term || term.length > 200) {
      res.status(400).json({ error: 'Enter an email, phone number or ticket ID' });
      return;
    }

    const db = getFirestore();

    if (!term.includes('@') && !isPhone(term)) {
      const snap = await db.collection('tickets').doc(term).get();
      if (!snap.exists) {
        res.json({ mode: 'id', tickets: [] });
        return;
      }
      const ticket = snap.data() as any;
      const ev = await db.collection('events').doc(ticket.eventId).get();
      res.json({ mode: 'id', tickets: [toPublicTicket(ticket, ev.data())] });
      return;
    }

    const field = term.includes('@') ? 'customerEmail' : 'attendeePhone';
    const value = term.includes('@') ? term.toLowerCase() : normalizePhone(term);
    const found = await db.collection('tickets').where(field, '==', value).limit(50).get();

    const byEmail = new Map<string, any[]>();
    found.forEach((d) => {
      const t = d.data();
      if (!t.customerEmail) return;
      byEmail.set(t.customerEmail, [...(byEmail.get(t.customerEmail) || []), t]);
    });
    for (const [email, tickets] of byEmail) await emailTickets(email, tickets);

    res.json({ mode: 'email', sent: true });
  } catch (error: any) {
    logger.error('Ticket lookup failed:', error);
    res.status(500).json({ error: 'We could not complete the lookup. Please try again.' });
  }
};

/** POST /api/tickets/resend { ticketId } — re-sends a ticket to the email it was bought with. */
export const resendTicket = async (req: Request, res: Response): Promise<void> => {
  try {
    const ticketId = String(req.body?.ticketId || '').trim();
    const snap = ticketId ? await getFirestore().collection('tickets').doc(ticketId).get() : null;
    const ticket = snap?.exists ? (snap.data() as any) : null;
    if (!ticket?.customerEmail) {
      res.status(404).json({ error: 'No email address is on file for this ticket' });
      return;
    }
    await emailTickets(ticket.customerEmail, [ticket]);
    const [user, domain] = ticket.customerEmail.split('@');
    res.json({ sent: true, to: `${user.slice(0, 2)}***@${domain}` });
  } catch (error) {
    logger.error('Ticket resend failed:', error);
    res.status(500).json({ error: 'Could not resend the ticket' });
  }
};
