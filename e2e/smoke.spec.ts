import { expect, test } from '@playwright/test';

test('landing page links to Genie and discovery', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    "Tell me what you're craving",
  );
  await page.getByRole('link', { name: 'Browse restaurants' }).click();
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible();
  await expect(page.getByText(/\d+ restaurants?/)).toBeVisible();
});

test('a new user signs up, sets preferences, orders, tracks and cancels', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;

  // Sign up → onboarding
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/login\?next=%2Forders/);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('E2E Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Tell us how you eat' })).toBeVisible();
  await page.getByLabel('City').selectOption('Bengaluru');
  await page.getByRole('radio', { name: /^Vegetarian/ }).check();
  await page.getByLabel('Peanut').check();
  await page.getByLabel('Budget per order (₹)').fill('1500');
  await page.getByRole('button', { name: 'Start ordering' }).click();

  // Back where the user was going
  await expect(page.getByRole('heading', { name: 'Your orders' })).toBeVisible();
  await expect(page.getByText('No orders yet')).toBeVisible();

  // Discover → restaurant → add a dish
  await page.goto('/restaurants?openOnly=true');
  await expect(page.getByText(/Restaurants in Bengaluru/)).toBeVisible();
  await page.getByRole('region', { name: 'Results' }).getByRole('link').first().click();
  const addButton = page
    .getByRole('button', { name: /^Add .* to cart$/ })
    .and(page.locator(':enabled'))
    .first();
  await addButton.click();
  await expect(page.getByText(/added to your cart/)).toBeVisible();

  // Cart → checkout → place order
  await page.getByRole('link', { name: /View cart/ }).click();
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await page.getByRole('link', { name: 'Review order' }).click();
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible();
  await page.getByRole('button', { name: /Place order/ }).click();

  // Tracking page shows the lifecycle; cancel while it is still early
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/^Order TG-[0-9A-Z]{6}$/)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Order status' }).getByText('Placed'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('Order cancelled')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Order status' }).getByText('Cancelled', { exact: true }),
  ).toBeVisible();
});
