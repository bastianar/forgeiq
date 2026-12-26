import { expect, test, type Page } from '@playwright/test';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

test('administrator maintains master data from department to BOM', async ({ page }) => {
  const stamp = Date.now();

  await page.goto('/departments/new');
  await page.getByLabel('Email').fill(process.env.SEED_ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.getByLabel('Name').fill(`Department ${stamp}`);
  await page.getByRole('button', { name: 'Create department' }).click();
  await expect(heading(page, 'department details')).toBeVisible();

  await page.goto('/employees/new');
  await page.getByLabel('Employee number').fill(`e2e-${stamp}`);
  await page.getByLabel('Full name').fill('E2E Employee');
  await page.getByLabel('Department').selectOption({ label: `Department ${stamp}` });
  await page.getByLabel('Position').fill('Operator');
  await page.getByLabel('Hire date').fill('2025-02-03');
  await page.getByRole('button', { name: 'Create employee' }).click();
  await expect(heading(page, 'employee details')).toBeVisible();
  // Saved values come back from the server, including the upper-cased number.
  await page.reload();
  await expect(page.getByLabel('Employee number')).toHaveValue(`E2E-${stamp}`);
  await expect(page.getByLabel('Department').locator('option:checked')).toHaveText(
    `Department ${stamp}`,
  );

  await page.goto('/inventory/materials/new');
  await page.getByLabel('Material code').fill(`m-${stamp}`);
  await page.getByLabel('Name').fill('E2E steel');
  await page.getByRole('textbox', { name: 'Unit', exact: true }).fill('kg');
  await page.getByLabel('Unit cost').fill('15000');
  await page.getByLabel('Minimum stock').fill('10');
  await page.getByRole('button', { name: 'Create material' }).click();
  await expect(heading(page, 'material details')).toBeVisible();

  await page.goto('/inventory/products/new');
  await page.getByLabel('SKU').fill(`p-${stamp}`);
  await page.getByLabel('Name').fill('E2E bracket');
  await page.getByLabel('Category').fill('Body');
  await page.getByRole('textbox', { name: 'Unit', exact: true }).fill('pcs');
  await page.getByLabel('Standard cost').fill('99000');
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(heading(page, 'product details')).toBeVisible();

  await page.goto('/production/boms/new');
  await page.getByLabel('Product').selectOption({ label: `P-${stamp} · E2E bracket` });
  const row = page.getByRole('group', { name: 'Material 1' });
  await row.getByLabel('Material').selectOption({ label: `M-${stamp} · E2E steel (kg)` });
  await row.getByLabel('Quantity').fill('1.5');
  await page.getByRole('button', { name: 'Create BOM' }).click();
  await expect(page.getByText('version 1, active')).toBeVisible();

  await row.getByLabel('Quantity').fill('2');
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await page.getByRole('button', { name: 'Create version' }).click();
  await expect(page.getByText('version 2, active')).toBeVisible();
  await expect(row.getByLabel('Quantity')).toHaveValue('2');
});
