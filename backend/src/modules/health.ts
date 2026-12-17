import { Router } from 'express';
import { isDatabaseConfigured, pingDb } from '../db/client';

let shuttingDown = false;
/** Called on SIGTERM so the load balancer stops routing new traffic here. */
export const markShuttingDown = () => { shuttingDown = true; };

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

export const healthRouter = Router();

/** Liveness: the process is up. Deliberately checks nothing external. */
const live = (_req: unknown, res: { json: (b: unknown) => void }) => res.json({ status: 'ok' });
healthRouter.get('/health/live', live);

type Check = { status: 'ok' | 'down'; duration_ms: number };

/** Neon scales to zero when idle; waking it plus a fresh TLS connection can take a few seconds. */
const POSTGRES_READY_TIMEOUT_MS = 6000;

const timed = async (probe: () => Promise<unknown>, timeoutMs: number): Promise<Check> => {
  const started = Date.now();
  try {
    await withTimeout(probe(), timeoutMs);
    return { status: 'ok', duration_ms: Date.now() - started };
  } catch {
    return { status: 'down', duration_ms: Date.now() - started };
  }
};

/** Readiness: we can serve traffic — not shutting down, and Postgres (when configured) answers in time. */
healthRouter.get('/health/ready', async (_req, res) => {
  if (shuttingDown) {
    res.status(503).json({ error: 'Shutting down' });
    return;
  }
  const probes: Record<string, [() => Promise<unknown>, number]> = {};
  if (isDatabaseConfigured()) probes.postgres = [pingDb, POSTGRES_READY_TIMEOUT_MS];

  const names = Object.keys(probes);
  const results = await Promise.all(names.map((n) => timed(...probes[n])));
  const checks = Object.fromEntries(names.map((n, i) => [n, results[i]]));
  if (results.every((r) => r.status === 'ok')) {
    res.json({ status: 'ready', checks });
  } else {
    res.status(503).json({ error: 'Database is not reachable', checks });
  }
});

/** Backwards-compatible liveness check used by existing monitors. */
healthRouter.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: 'Eventnic API is running' });
});
