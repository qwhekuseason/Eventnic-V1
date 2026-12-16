import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import './config/firebase';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { handleUSSD } from './modules/ussd';
import { createEvent, purchaseTicket, castVote, updateEventStructure, updateNomineeProfile } from './modules/events';
import { getStats } from './modules/stats';
import { sendBroadcast } from './modules/email';
import { paystackWebhook } from './modules/webhooks';
import { lookupTickets, resendTicket } from './modules/tickets';
import { HttpError, requireCaller, assertCanManageEvent } from './modules/auth';
import { validate } from './middleware/validate';
import { createEventSchema, purchaseTicketSchema, castVoteSchema, broadcastSchema, createOrderSchema, createEnquirySchema } from './validators/events';
import { createEnquiry } from './modules/enquiries';
import { createOrder, completeOrder } from './modules/orders';
import { config, isAllowedOrigin } from './config/index';
import { logger } from './lib/logger';
import { requestLogger, problemDetails, notFound, errorHandler } from './middleware/http';
import { healthRouter, markShuttingDown } from './modules/health';

const app = express();

// Render terminates TLS in front of us; trust exactly one proxy hop for client IPs (rate limits).
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(requestLogger);
app.use(problemDetails);
app.use(helmet());

// Browsers may only call the API from our own sites (and this project's Vercel previews).
// Requests without an Origin (Paystack webhooks, USSD gateway, curl) are not affected by CORS.
// A disallowed origin just gets no CORS headers — the browser blocks it — instead of a 500.
app.use(
  cors({
    origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)),
    credentials: false,
    optionsSuccessStatus: 204,
    maxAge: 600,
  }),
);

// Body size limits. Only the routes that carry images (stored in Firestore, which caps documents
// at 1 MB anyway) get 2 MB; everything else is small JSON. The raw bytes are kept so the
// Paystack webhook signature can be verified.
const keepRawBody = (req: Request, _res: Response, buf: Buffer) => { (req as Request & { rawBody?: Buffer }).rawBody = buf; };
app.use(['/api/events/create', '/api/events/:id/structure', '/api/nominees/profile'], express.json({ limit: '2mb', verify: keepRawBody }));
app.use(express.json({ limit: '200kb', verify: keepRawBody }));
app.use(express.urlencoded({ limit: '50kb', extended: false })); // USSD gateway posts form data

app.use(
  '/api/',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-7', // RateLimit headers + Retry-After on 429
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a few minutes and try again.' },
  }),
);

app.get('/', (_req, res) => {
  res.send('Eventnic Backend API is running successfully!');
});

app.use(healthRouter);

// Live stats
app.get('/api/stats', getStats);

// USSD Gateway Route
app.post('/api/ussd', handleUSSD);

// Events API (Secure Backend integration)
app.post('/api/events/create', validate(createEventSchema), createEvent);
// Orders: price on the server, pay with Paystack, then complete (browser) or webhook — whichever is first.
app.post('/api/orders', validate(createOrderSchema, { strip: true }), createOrder);
app.post('/api/orders/:reference/complete', completeOrder);
// Legacy direct endpoints, kept so an older deployed frontend keeps working during rollout.
app.post('/api/events/purchase', validate(purchaseTicketSchema), purchaseTicket);
app.post('/api/events/vote', validate(castVoteSchema), castVote);
app.post('/api/events/:id/structure', updateEventStructure);
app.post('/api/nominees/profile', updateNomineeProfile);
// Ticket lookup emails tickets out, so it gets a tighter limit than the rest of the API.
const lookupLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many lookups. Please wait a few minutes and try again.' } });
app.post('/api/tickets/lookup', lookupLimiter, lookupTickets);
// Vendor enquiries email a real person, so they get their own tight limit.
const enquiryLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many enquiries. Please wait a few minutes and try again.' } });
app.post('/api/enquiries', enquiryLimiter, validate(createEnquirySchema, { strip: true }), createEnquiry);
app.post('/api/tickets/resend', lookupLimiter, resendTicket);
app.post('/api/broadcasts/send', validate(broadcastSchema), sendBroadcast);
app.post('/api/webhooks/paystack', paystackWebhook);

// Example route using Firebase Admin
app.get('/api/verify-auth', async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    
    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await getAuth().verifyIdToken(token);
    res.json({ uid: decodedToken.uid });
  } catch (error) {
    logger.error('Error verifying auth token', error);
    res.status(401).json({ error: 'Unauthorized' });
  }
});

// Endpoint to create nominee accounts via Admin SDK
app.post('/api/nominees/create-account', async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    
    const caller = await requireCaller(req);
    const { email, password, name, phone, imageUrl, eventId } = req.body;

    if (!email || !password || !name || !eventId) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    // Only the event's organizer, its co-admins, or an admin may create nominee accounts for it.
    await assertCanManageEvent(caller, eventId);

    // Create the user in Firebase Auth
    const userRecord = await getAuth().createUser({
      email,
      password,
      displayName: name,
    });

    // Create the corresponding record in Firestore
    await getFirestore().collection('users').doc(userRecord.uid).set({
      id: userRecord.uid,
      email,
      role: 'NOMINEE',
      name,
      phone: phone || '',
      imageUrl: imageUrl || '',
      eventId: eventId || '',
      verificationStatus: 'VERIFIED',
      createdAt: Date.now()
    });

    res.status(201).json({ success: true, uid: userRecord.uid });
  } catch (error: any) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error('Error creating nominee account:', error);
    res.status(500).json({ error: error?.code === 'auth/email-already-exists' ? 'Email already in use' : 'Failed to create account' });
  }
});

// Endpoint to reset nominee password
app.post('/api/nominees/reset-password', async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    
    const caller = await requireCaller(req);
    const { nomineeUid, newPassword } = req.body;

    if (!nomineeUid || !newPassword) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    // Only nominee accounts can be reset here, and only by someone who manages the nominee's event.
    const target = await getFirestore().collection('users').doc(nomineeUid).get();
    if (!target.exists || target.data()?.role !== 'NOMINEE' || !target.data()?.eventId) {
      res.status(403).json({ error: 'This account cannot be reset here' });
      return;
    }
    await assertCanManageEvent(caller, target.data()!.eventId);

    // Update the user's password in Firebase Auth
    await getAuth().updateUser(nomineeUid, {
      password: newPassword
    });

    res.status(200).json({ success: true });
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error('Error resetting password:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

app.use(notFound);
app.use(errorHandler);

/** Starts the HTTP server and drains it cleanly on SIGTERM/SIGINT (Render sends SIGTERM on deploys). */
export const start = () => {
  const server = app.listen(config.port, () => logger.info('Server started', { port: config.port, env: config.env }));

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info('Shutting down', { signal });
    markShuttingDown(); // /health/ready now returns 503

    // Hard deadline so a stuck request can't keep the old instance alive forever.
    setTimeout(() => {
      logger.error('Shutdown timed out; exiting', { timeout_ms: config.shutdownTimeoutMs });
      process.exit(1);
    }, config.shutdownTimeoutMs).unref();

    server.close(async (err) => {
      try {
        await getFirestore().terminate();
      } catch (closeErr) {
        logger.warn('Error closing Firestore', closeErr as Error);
      }
      logger.info('Shutdown complete');
      process.exit(err ? 1 : 0);
    });
    server.closeIdleConnections(); // stop keep-alive sockets; in-flight requests finish
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return server;
};

if (require.main === module) {
  start();
}

export default app;
