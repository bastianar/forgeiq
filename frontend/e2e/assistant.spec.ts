import { expect, test } from '@playwright/test';

// The test server has no AI key, so this covers the unavailable path; answering is
// covered by the API and component tests with a stand-in provider.
test('a question is kept when the assistant is unavailable', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill(process.env.SEED_ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'AI Assistant' }).click();

  await page.getByLabel('Your question').fill('Which materials are low?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('alert')).toContainText('not configured');
  await expect(page.getByLabel('Your question')).toHaveValue('Which materials are low?');

  await page.setViewportSize({ width: 375, height: 800 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Delete conversation' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ask a question' })).toBeVisible();
});
