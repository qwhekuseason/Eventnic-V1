import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// The HTTP shell without a database: health, CORS, problem details, body limits. The API routes
// themselves are covered against PGlite in data-api, voting-api and platform-api tests.
let dbConfigured = false;
const pingDb = jest.fn<() => Promise<void>>();
jest.mock('../src/db/client', () => ({
  isDatabaseConfigured: () => dbConfigured,
  pingDb: () => pingDb(),
  closeDb: jest.fn(async () => undefined),
}));

import app from '../src/app';
import { markShuttingDown } from '../src/modules/health';

beforeEach(() => {
  dbConfigured = false;
  pingDb.mockReset();
  pingDb.mockResolvedValue(undefined);
});

describe('health checks', () => {
  it('liveness answers without touching the database', async () => {
    dbConfigured = true;
    const res = await request(app).get('/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(pingDb).not.toHaveBeenCalled();
  });

  it('keeps the legacy /api/health response', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', message: 'Eventnic API is running' });
  });

  it('readiness is 200 when Postgres answers', async () => {
    dbConfigured = true;
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.checks.postgres.status).toBe('ok');
  });

  it('readiness is 503 when Postgres is down', async () => {
    dbConfigured = true;
    pingDb.mockRejectedValue(new Error('unavailable'));
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks.postgres.status).toBe('down');
  });
});

describe('CORS', () => {
  it('allows the production site', async () => {
    const res = await request(app).get('/health/live').set('Origin', 'https://eventnic-v1-nw.vercel.app');
    expect(res.headers['access-control-allow-origin']).toBe('https://eventnic-v1-nw.vercel.app');
  });

  it("allows this project's Vercel preview deployments", async () => {
    const origin = 'https://eventnic-v1-git-feature-x-team.vercel.app';
    const res = await request(app).get('/health/live').set('Origin', origin);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
  });

  it('does not allow other *.vercel.app sites, and does not error', async () => {
    const res = await request(app).get('/health/live').set('Origin', 'https://evil-app.vercel.app');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not allow look-alike domains', async () => {
    const res = await request(app).get('/health/live').set('Origin', 'https://eventnic-v1.vercel.app.evil.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('errors use RFC 9457 problem details', () => {
  it('404 for unknown routes', async () => {
    const res = await request(app).get('/api/nope?email=a@b.com');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ type: 'about:blank', title: 'Not Found', status: 404, instance: '/api/nope' });
    expect(res.body.trace_id).toBe(res.headers['x-request-id']);
    expect(typeof res.body.error).toBe('string'); // kept for existing clients
  });

  it('400 for malformed JSON', async () => {
    const res = await request(app).post('/api/orders').set('Content-Type', 'application/json').send('{"type":');
    expect(res.status).toBe(400);
    expect(res.body.detail).toMatch(/not valid JSON/);
  });

  it('413 for oversized bodies on regular routes', async () => {
    const res = await request(app).post('/api/orders').send({ type: 'ticket', eventId: 'e1', tierId: 't', qty: 1, buyerName: 'x'.repeat(300_000) });
    expect(res.status).toBe(413);
  });

  it('allows larger bodies on event routes (past the size check)', async () => {
    const res = await request(app).post('/api/events').send({ coverImage: 'x'.repeat(500_000) });
    expect(res.status).not.toBe(413);
  });
});

describe('request ids', () => {
  it('echoes a well-formed incoming X-Request-Id', async () => {
    const res = await request(app).get('/health/live').set('X-Request-Id', 'abc12345-trace');
    expect(res.headers['x-request-id']).toBe('abc12345-trace');
  });

  it('replaces a malformed one', async () => {
    const res = await request(app).get('/health/live').set('X-Request-Id', 'bad id <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('shutdown', () => {
  it('readiness reports 503 once shutdown has started', async () => {
    markShuttingDown();
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(pingDb).not.toHaveBeenCalled();
  });
});
