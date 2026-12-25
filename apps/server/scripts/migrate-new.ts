/**
 * Authors a new migration after you edit prisma/schema.prisma:
 *   npm run db:migrate:new -- add_something
 *
 * It runs the standard `prisma migrate dev` against Prisma's *local* development database
 * (`prisma dev`, on localhost), because the corporate network blocks Postgres TCP to Neon.
 * The generated SQL lands in prisma/migrations/ like any Prisma project; then run
 * `npm run db:migrate` to apply it to Neon.
 */
import { execSync } from 'node:child_process';

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error('Usage: npm run db:migrate:new -- <snake_case_name>');
  process.exit(1);
}

// Local-only throwaway database started by `prisma dev`; these are its fixed default credentials.
const LOCAL_DB = 'postgres://postgres:postgres@localhost:51214/template1?sslmode=disable';
const LOCAL_SHADOW_DB = 'postgres://postgres:postgres@localhost:51215/template1?sslmode=disable';

const run = (command: string, env: NodeJS.ProcessEnv = {}) =>
  execSync(command, { stdio: 'inherit', env: { ...process.env, ...env } });

try {
  run('npx prisma dev -d --name twiggy-migrate');
} catch {
  // Already running is fine.
}
run(`npx prisma migrate dev --name ${name}`, {
  MIGRATE_DATABASE_URL: LOCAL_DB,
  SHADOW_DATABASE_URL: LOCAL_SHADOW_DB,
});
console.log(
  '\nMigration created. Review the SQL, then run: npm run db:migrate (and --target test)',
);
