/** Wires the Postgres API to real infrastructure from config. */
import { config, isAllowedOrigin } from '../config';
import { authDeps } from '../auth';
import { HttpError } from '../lib/httpError';
import { chargeMobileMoney, verifyPaystackPayment } from '../modules/paystack';
import { ApiError } from './common';
import type { PaymentGateway } from './orders';
import { createDataRouter } from './routes';
import { ResultsHub } from './voting';

let hub: ResultsHub | null = null;

/** Ends live-results streams so a deploy can drain (called on SIGTERM). */
export const closeLiveResults = () => hub?.closeAll();

/** Paystack verification, with its HTTP errors mapped onto ApiError. */
export const paystackGateway: PaymentGateway = {
  async verify(reference) {
    try {
      const p = await verifyPaystackPayment(reference);
      return { reference: p.reference, amount: p.amount, currency: p.currency };
    } catch (err) {
      if (err instanceof HttpError) {
        throw new ApiError(err.status, err.status === 503 ? 'payments_unavailable' : 'payment_not_verified', err.message);
      }
      throw err;
    }
  },
  async chargeMomo(c) {
    try {
      return await chargeMobileMoney({ email: c.email, amount: c.amount / 100, phone: c.phone, provider: c.provider, reference: c.reference, metadata: c.metadata });
    } catch (err) {
      if (err instanceof HttpError) throw new ApiError(err.status >= 500 ? 503 : 402, 'charge_failed', err.message);
      throw err;
    }
  },
};

export const dataRouter = () => {
  const auth = authDeps();
  hub = new ResultsHub(auth.db);
  return createDataRouter({
    results: hub,
    auth,
    orders: { db: auth.db, payments: paystackGateway, mailer: auth.mailer, appUrl: config.appUrl },
    secureCookies: config.auth.secureCookies,
    cloudinary: config.cloudinary,
    isAllowedOrigin,
    paystackSecret: process.env.PAYSTACK_SECRET_KEY || null,
    ussd: {
      secret: config.ussdSecret,
      requireSecret: config.env === 'production',
      siteHost: config.appUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''),
    },
  });
};
