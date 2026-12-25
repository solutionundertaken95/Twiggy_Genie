/**
 * Seeds the catalogue from the official dataset into the database in DATABASE_URL
 * (or TEST_DATABASE_URL with `--target test`). Safe to run repeatedly.
 *
 *   npm run db:seed            # dev branch
 *   npm run db:seed -- --target test
 */
import { createPrisma } from '../src/db/prisma.js';
import { loadDataset, seedCatalog, verifySeed } from '../src/db/catalog-seed.js';
import { resolveTargetUrl } from '../scripts/target.js';

const { label, url } = resolveTargetUrl(process.argv.slice(2));
const prisma = createPrisma(url);
const started = Date.now();

try {
  const data = loadDataset(process.env.DATASET_DIR);
  console.log(
    `Dataset valid: ${data.restaurants.length} restaurants, ${data.dishes.length} dishes. Seeding ${label}…`,
  );
  const summary = await seedCatalog(prisma, data);
  verifySeed(data, summary);
  console.log(
    `Seed OK in ${((Date.now() - started) / 1000).toFixed(1)} s → restaurants ${summary.restaurants}, dishes ${summary.dishes}, ` +
      `allergens ${summary.allergens}, dish-allergen links ${summary.dishAllergens}`,
  );
  console.log(
    `Descriptions flagged as instruction-like (never sent to the LLM): ${summary.flaggedRestaurants.join(', ')}`,
  );
} catch (error) {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
