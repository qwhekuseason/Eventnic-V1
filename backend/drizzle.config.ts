import { defineConfig } from 'drizzle-kit';

// Migrations are generated from src/db/schema.ts (+ hand-written RLS SQL) and applied by
// `npm run db:migrate` using the owner connection string. The API never uses that string.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL_OWNER ?? '' },
  strict: true,
});
