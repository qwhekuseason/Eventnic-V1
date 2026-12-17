import { randomUUID } from 'crypto';
import { STATUS_CODES } from 'http';
import type { Request, Response, NextFunction } from 'express';
import { logger, requestContext } from '../lib/logger';

const TRACE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Gives every request a trace id (honouring a well-formed incoming X-Request-Id), echoes it in
 * the response, and logs one structured line per request when it finishes. Query strings are
 * not logged because they can contain emails or phone numbers.
 */
export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const incoming = req.get('x-request-id');
  const traceId = incoming && TRACE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.traceId = traceId;
  res.setHeader('X-Request-Id', traceId);
  const started = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    requestContext.run({ traceId }, () =>
      logger[level]('request', { method: req.method, path: req.path, status: res.statusCode, duration_ms: Math.round(durationMs * 10) / 10 }),
    );
  });

  requestContext.run({ traceId }, () => next());
};

/**
 * Serves every error as RFC 9457 problem details (application/problem+json) without touching the
 * individual handlers: any JSON response with status >= 400 is rewritten into
 * { type, title, status, detail, instance, trace_id } — keeping `error` (and any other fields
 * such as `issues`) as extension members, so existing clients that read `error` keep working.
 */
export const problemDetails = (req: Request, res: Response, next: NextFunction) => {
  const json = res.json.bind(res);
  res.json = (body?: unknown) => {
    if (res.statusCode < 400 || (body && typeof body === 'object' && 'type' in (body as object))) return json(body);
    const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const detail = typeof fields.error === 'string' ? fields.error : typeof fields.message === 'string' ? fields.message : STATUS_CODES[res.statusCode];
    res.type('application/problem+json');
    return json({
      type: 'about:blank',
      title: STATUS_CODES[res.statusCode] || 'Error',
      status: res.statusCode,
      detail,
      instance: req.originalUrl.split('?')[0],
      trace_id: res.locals.traceId,
      ...fields,
      error: detail,
    });
  };
  next();
};

export const notFound = (req: Request, res: Response) => {
  res.status(404).json({ error: `No route for ${req.method} ${req.path}` });
};

/** Last-resort error handler: maps body-parser errors, never leaks internal messages for 5xx. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const e = err as { status?: number; statusCode?: number; type?: string; message?: string };
  const status = e.status || e.statusCode || 500;

  if (e.type === 'entity.too.large') {
    res.status(413).json({ error: 'The request is too large.' });
    return;
  }
  if (e.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'The request body is not valid JSON.' });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: e.message || 'Bad request' });
    return;
  }
  logger.error('Unhandled error', err as Error, { method: req.method, path: req.path });
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
};
