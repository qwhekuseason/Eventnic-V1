import { Router } from 'express';
import { getFirestore } from 'firebase-admin/firestore';

let shuttingDown = false;
/** Called on SIGTERM so the load balancer stops routing new traffic here. */
export const markShuttingDown = () => { shuttingDown = true; };

const READY_TIMEOUT_MS = 3000;

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

export const healthRouter = Router();

/** Liveness: the process is up. Deliberately checks nothing external. */
const live = (_req: unknown, res: { json: (b: unknown) => void }) => res.json({ status: 'ok' });
healthRouter.get('/health/live', live);

/** Readiness: we can serve traffic — not shutting down and Firestore answers in time. */
healthRouter.get('/health/ready', async (_req, res) => {
  if (shuttingDown) {
    res.status(503).json({ error: 'Shutting down' });
    return;
  }
  const started = Date.now();
  try {
    await withTimeout(getFirestore().collection('platformSettings').limit(1).get(), READY_TIMEOUT_MS);
    res.json({ status: 'ready', checks: { firestore: { status: 'ok', duration_ms: Date.now() - started } } });
  } catch {
    res.status(503).json({ error: 'Database is not reachable', checks: { firestore: { status: 'down', duration_ms: Date.now() - started } } });
  }
});

/** Backwards-compatible liveness check used by existing monitors. */
healthRouter.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: 'Eventnic API is running' });
});
