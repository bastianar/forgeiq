import { expect, test, type Page } from '@playwright/test';

async function choose(page: Page, label: string, text: string) {
  const select = page.getByRole('combobox', { name: label, exact: true });
  const value = await select.locator('option', { hasText: text }).getAttribute('value');
  await select.selectOption(value);
}

async function record(page: Page, button: string) {
  await page.getByRole('button', { name: button }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
}

test('stock is received, transferred and protected from over-issue', async ({ page }) => {
  const stamp = Date.now();
  await page.goto('/inventory/materials/new');
  await page.getByLabel('Email').fill(process.env.SEED_ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();

  const code = `INV-${stamp}`;
  await page.getByLabel('Material code').fill(code);
  await page.getByLabel('Name').fill('E2E copper');
  await page.getByRole('textbox', { name: 'Unit', exact: true }).fill('kg');
  await page.getByLabel('Unit cost').fill('1000');
  await page.getByLabel('Minimum stock').fill('5');
  await page.getByRole('button', { name: 'Create material' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'material details' })).toBeVisible();

  for (const warehouse of [`A-${stamp}`, `B-${stamp}`]) {
    await page.goto('/inventory/warehouses/new');
    await page.getByLabel('Warehouse code').fill(warehouse);
    await page.getByLabel('Name').fill(warehouse);
    await page.getByLabel('Location').fill('Karawang');
    await page.getByRole('button', { name: 'Create warehouse' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'warehouse details' })).toBeVisible();
  }

  await page.goto('/inventory/operations');
  await choose(page, 'Item', code);
  await choose(page, 'Warehouse', `A-${stamp}`);
  await page.getByLabel('Quantity').fill('10');
  await record(page, 'Record stock in');
  await expect(page.getByText('Stock updated')).toBeVisible();
  await expect(page.getByText('Available 10')).toBeVisible();

  await page.getByRole('button', { name: 'Transfer', exact: true }).click();
  await choose(page, 'Item', code);
  await choose(page, 'From warehouse', `A-${stamp}`);
  await choose(page, 'To warehouse', `B-${stamp}`);
  await page.getByLabel('Quantity').fill('4');
  await record(page, 'Record transfer');
  await expect(page.getByText('Available 6')).toBeVisible();

  await page.getByRole('button', { name: 'Stock out', exact: true }).click();
  await choose(page, 'Item', code);
  await choose(page, 'Warehouse', `A-${stamp}`);
  await page.getByLabel('Quantity').fill('7');
  await record(page, 'Record stock out');
  await expect(page.getByRole('alert').filter({ hasText: 'Not enough' })).toBeVisible();
  await expect(page.getByLabel('Quantity')).toHaveValue('7');

  await page.goto(`/inventory/transactions?search=${code}`);
  await expect(page.getByRole('cell', { name: 'Transfer out' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Transfer in' })).toBeVisible();

  await page.goto('/inventory');
  await expect(page.getByRole('heading', { name: 'Inventory value' })).toBeVisible();
});
