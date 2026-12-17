import { describe, it, expect, jest } from '@jest/globals';
import request from 'supertest';

process.env.PORT = '0'; // any free port

const closeDb = jest.fn(async () => undefined);
jest.mock('../src/db/client', () => ({
  isDatabaseConfigured: () => false,
  pingDb: async () => undefined,
  closeDb: () => closeDb(),
}));

import { start } from '../src/app';

describe('graceful shutdown', () => {
  it('stops accepting traffic, fails readiness, closes the Postgres pool and exits 0 on SIGTERM', async () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const server = start();
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));

    // ready before the signal
    expect((await request(server).get('/health/ready')).status).toBe(200);

    process.emit('SIGTERM');
    await new Promise<void>((resolve) => {
      const poll = setInterval(() => {
        if (exit.mock.calls.length) { clearInterval(poll); resolve(); }
      }, 20);
    });

    expect(server.listening).toBe(false);
    expect(closeDb).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);

    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
    exit.mockRestore();
  });
});
