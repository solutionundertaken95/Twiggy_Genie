import { expect, test } from '@playwright/test';

test('on a phone the bottom tab bar is used and pages do not scroll sideways', async ({ page }) => {
  await page.goto('/restaurants');
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible();
  const bottomNav = page.getByRole('navigation', { name: 'Main' }).last();
  await expect(bottomNav.getByRole('link', { name: 'Genie' })).toBeVisible();
  await expect(page.getByText(/\d+ restaurants?/)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
