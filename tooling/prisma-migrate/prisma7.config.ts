import { defineConfig } from 'prisma/config';

// Deployment-only configuration. The API development config owns seed and
// dotenv loading; a migration image receives its URL from the caller.
export default defineConfig({
  schema: 'prisma/schemas/',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env['DATABASE_URL'] },
});
