import { AsyncLocalStorage } from 'async_hooks';

type Level = 'debug' | 'info' | 'warn' | 'error';

/** Per-request context, so every log line carries the request's trace id automatically. */
export const requestContext = new AsyncLocalStorage<{ traceId: string }>();

const SERVICE = 'eventnic-api';
const SECRET_KEYS = /pass(word)?|secret|token|authorization|api[-_]?key|cookie/i;

const redact = (value: unknown, depth = 0): unknown => {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack, ...(('status' in value) ? { status: (value as { status: unknown }).status } : {}) };
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v, depth + 1);
  return out;
};

const write = (level: Level, msg: string, args: unknown[]) => {
  if (process.env.NODE_ENV === 'test' && process.env.LOG_IN_TESTS !== '1') return;
  const traceId = requestContext.getStore()?.traceId;
  const line: Record<string, unknown> = { timestamp: new Date().toISOString(), level, service: SERVICE, msg };
  if (traceId) line.trace_id = traceId;
  args.forEach((arg, i) => {
    if (arg instanceof Error) line.err = redact(arg);
    else if (arg && typeof arg === 'object' && !Array.isArray(arg)) Object.assign(line, redact(arg) as object);
    else line[`arg${i}`] = arg;
  });
  const out = JSON.stringify(line);
  if (level === 'error' || level === 'warn') process.stderr.write(out + '\n');
  else process.stdout.write(out + '\n');
};

/** Structured JSON logger. Usage mirrors console: logger.error('message', err, { orderId }). */
export const logger = {
  debug: (msg: string, ...args: unknown[]) => write('debug', msg, args),
  info: (msg: string, ...args: unknown[]) => write('info', msg, args),
  warn: (msg: string, ...args: unknown[]) => write('warn', msg, args),
  error: (msg: string, ...args: unknown[]) => write('error', msg, args),
};
