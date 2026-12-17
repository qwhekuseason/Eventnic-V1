import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config, isAllowedOrigin } from './config/index';
import { logger } from './lib/logger';
import { requestLogger, problemDetails, notFound, errorHandler } from './middleware/http';
import { healthRouter, markShuttingDown } from './modules/health';
import { closeDb, getDb, isDatabaseConfigured } from './db/client';
import { authRouter, startAuthHousekeeping } from './auth';
import { closeLiveResults, dataRouter } from './pg';
import { startBackupSchedule } from './backup';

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
    credentials: true, // sign-in uses an HttpOnly cookie; only the allowlisted origins above get it
    optionsSuccessStatus: 204,
    maxAge: 600,
  }),
);

// Body size limits. Event saves get 3 MB (covers, speaker and nominee photos can still travel
// inline); everything else is small JSON. The raw bytes are kept so the Paystack webhook signature
// can be verified.
const keepRawBody = (req: Request, _res: Response, buf: Buffer) => { (req as Request & { rawBody?: Buffer }).rawBody = buf; };
app.use(['/api/events', '/api/me/nominees'], express.json({ limit: '3mb', verify: keepRawBody }));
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

// Sign-in and the data API both live on Postgres (Neon). Without DATABASE_URL (unit tests of the
// HTTP shell) only the health routes are served; production refuses to start without it.
if (isDatabaseConfigured()) {
  app.use('/api/auth', authRouter());
  app.use('/api', dataRouter());
}

app.use(notFound);
app.use(errorHandler);

/** Starts the HTTP server and drains it cleanly on SIGTERM/SIGINT (Render sends SIGTERM on deploys). */
export const start = () => {
  const server = app.listen(config.port, () => logger.info('Server started', { port: config.port, env: config.env }));
  if (isDatabaseConfigured()) startAuthHousekeeping();
  const stopBackups = isDatabaseConfigured() && config.backup?.scheduled ? startBackupSchedule(getDb, config.backup) : () => undefined;

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info('Shutting down', { signal });
    markShuttingDown(); // /health/ready now returns 503
    closeLiveResults(); // long-lived SSE streams would otherwise hold the server open
    stopBackups();

    // Hard deadline so a stuck request can't keep the old instance alive forever.
    setTimeout(() => {
      logger.error('Shutdown timed out; exiting', { timeout_ms: config.shutdownTimeoutMs });
      process.exit(1);
    }, config.shutdownTimeoutMs).unref();

    server.close(async (err) => {
      try {
        await closeDb();
      } catch (closeErr) {
        logger.warn('Error closing the Postgres pool', closeErr as Error);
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
