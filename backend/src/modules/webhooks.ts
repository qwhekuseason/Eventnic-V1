import { Request, Response } from 'express';
import crypto from 'crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpError } from './auth';
import { applyVote } from './events';
import { finalizeOrder, isOrderReference } from './orders';
import { verifyPaystackPayment, assertPaymentCovers } from './paystack';
import { logger } from '../lib/logger';

export const paystackWebhook = async (req: Request, res: Response): Promise<void> => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    logger.error('Paystack webhook received but PAYSTACK_SECRET_KEY is not set');
    res.status(500).json({ error: 'Not configured' });
    return;
  }

  // Paystack signs the exact bytes it sent, so verify against the raw body captured in app.ts.
  const raw: Buffer = (req as any).rawBody ?? Buffer.from(JSON.stringify(req.body));
  const hash = crypto.createHmac('sha512', secret).update(raw).digest('hex');
  if (hash !== req.headers['x-paystack-signature']) {
    res.status(401).json({ error: 'Invalid signature' });
    return;
  }

  const event = req.body;

  // Web orders: finish the order even if the customer closed the tab after paying.
  if (event.event === 'charge.success' && isOrderReference(String(event.data?.reference || ''))) {
    try {
      const payment = await verifyPaystackPayment(event.data.reference);
      await finalizeOrder(payment.reference, payment);
    } catch (err) {
      if (err instanceof HttpError && err.status !== 503 && err.status < 500) {
        // Permanent outcome (already issued elsewhere, flagged for refund, unknown order): acknowledge.
        logger.warn(`Webhook for order ${event.data.reference}: ${err.message}`);
      } else {
        // Transient: let Paystack retry the webhook later.
        logger.error(`Webhook for order ${event.data.reference} failed, asking Paystack to retry:`, err);
        res.sendStatus(500);
        return;
      }
    }
    res.sendStatus(200);
    return;
  }

  // Web tickets and votes are recorded by the checkout callback (which verifies the payment).
  // USSD votes have no browser, so the webhook is what completes them.
  if (event.event === 'charge.success' && event.data?.metadata?.type === 'ussd_vote') {
    try {
      const payment = await verifyPaystackPayment(event.data.reference);
      const voteId = String(payment.metadata.vote_id || '');
      const snap = voteId ? await getFirestore().collection('votes').doc(voteId).get() : null;
      const pending = snap?.exists ? (snap.data() as any) : null;

      if (!pending) {
        logger.warn('USSD payment with no pending vote:', payment.reference);
      } else if (pending.status === 'pending_payment') {
        assertPaymentCovers(payment, pending.eventId, pending.amount);
        await applyVote({
          eventId: pending.eventId,
          categoryId: pending.categoryId,
          nomineeId: pending.nomineeId,
          qty: pending.quantity,
          voterId: pending.voterId,
          reference: payment.reference,
          subtotal: pending.amount,
          source: 'USSD',
          voteId,
        });
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        // Already processed — Paystack retries webhooks, this is expected.
      } else {
        // e.g. voting closed between prompt and approval: needs a manual refund.
        logger.error('Failed to complete USSD vote from webhook:', err);
      }
    }
  }

  res.sendStatus(200);
};
