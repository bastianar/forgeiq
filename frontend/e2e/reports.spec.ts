import { expect, test } from '@playwright/test';

test('dashboard, OEE and a CSV report export', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill(process.env.SEED_ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Inventory (current stock)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OEE', exact: true })).toBeVisible();

  await page.goto('/analytics/oee');
  await expect(page.getByRole('heading', { name: 'By production line' })).toBeVisible();

  await page.goto('/reports?type=inventory');
  await expect(page.getByRole('table')).toBeVisible();
  // Another report's sort column would be refused, so switching drops it.
  await page.getByLabel('Sort by').selectOption('onHand');
  await page.getByLabel('Report').selectOption('production');
  await expect(page).toHaveURL(/\/reports\?type=production$/);
  await page.getByLabel('Report').selectOption('inventory');
  await expect(page.getByRole('table')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^forgeiq-inventory-.*\.csv$/);
});
