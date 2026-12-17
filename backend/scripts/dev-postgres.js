/**
 * Local dev server on port 5001 for the `npm run dev:api` frontend (port 5174).
 * Values already in the environment win; .env still supplies DATABASE_URL and the rest.
 */
process.env.PORT = process.env.PG_DEV_PORT || '5001';
process.env.APP_URL = process.env.PG_DEV_APP_URL || 'http://localhost:5174';
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174';
process.env.SMS_PROVIDER = process.env.SMS_PROVIDER || 'log';
require('ts-node/register');
require('../src/app').start();
