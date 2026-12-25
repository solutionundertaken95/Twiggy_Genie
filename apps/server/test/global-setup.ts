import { applyMigrations } from '../src/db/migrator.js';
import { createPrisma } from '../src/db/prisma.js';
import { loadDataset, seedCatalog, verifySeed } from '../src/db/catalog-seed.js';
import { loadTestDatabaseUrl } from './test-env.js';

/** Runs once before all test files: schema up to date, catalogue seeded, user data wiped. */
export default async function setup(): Promise<void> {
  const url = loadTestDatabaseUrl();
  await applyMigrations(url);

  const prisma = createPrisma(url);
  try {
    const data = loadDataset();
    if ((await prisma.dish.count()) !== data.dishes.length) {
      verifySeed(data, await seedCatalog(prisma, data));
    }
    // CASCADE clears everything owned by users: sessions, profiles, carts, orders, tokens…
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "User", "Verification" CASCADE');
  } finally {
    await prisma.$disconnect();
  }
}
