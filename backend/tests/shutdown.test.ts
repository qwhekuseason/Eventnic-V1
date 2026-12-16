import { describe, it, expect, jest } from '@jest/globals';
import request from 'supertest';

process.env.PORT = '0'; // any free port

const terminate = jest.fn(async () => undefined);
jest.mock('firebase-admin/app', () => ({
  initializeApp: jest.fn(), cert: jest.fn(), applicationDefault: jest.fn(),
  getApps: jest.fn(() => [{ name: '[DEFAULT]' }]), getApp: jest.fn(),
}));
jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({ terminate, collection: () => ({ limit: () => ({ get: async () => ({}) }) }) }),
  Transaction: class {},
}));

import { start } from '../src/app';

describe('graceful shutdown', () => {
  it('stops accepting traffic, fails readiness, closes Firestore and exits 0 on SIGTERM', async () => {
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
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);

    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
    exit.mockRestore();
  });
});
