import { expect, test, type Page } from '@playwright/test';

const admin = {
  email: process.env.SEED_ADMIN_EMAIL!,
  password: process.env.SEED_ADMIN_PASSWORD!,
};

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

test('administrator creates a user, who gets only their own access', async ({ page }) => {
  const email = `viewer-${Date.now()}@example.com`;
  const password = 'e2e-viewer-password';

  await page.goto('/users/new');
  await signIn(page, admin.email, admin.password);
  await expect(heading(page, 'New user')).toBeVisible();

  await page.getByLabel('Full name').fill('E2E Viewer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Initial password').fill(password);
  await page.getByLabel('Executive').check();
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(heading(page, 'Edit user')).toBeVisible();

  // The session survives a reload through the refresh cookie.
  await page.reload();
  await expect(heading(page, 'Edit user')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(heading(page, 'Sign in to ForgeIQ')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Sign in to ForgeIQ')).toBeVisible();

  await signIn(page, email, password);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(heading(page, 'Dashboard')).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Users' })).toHaveCount(0);
  await page.goto('/users');
  await expect(heading(page, 'Access denied')).toBeVisible();
});

test('works on a small screen and keeps the theme', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/');
  await signIn(page, admin.email, admin.password);

  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
  await drawer.getByRole('link', { name: 'Audit log' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('cell', { name: 'LOGIN' }).first()).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
});
