import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://localhost:5000/api/v1';

async function api(request: APIRequestContext) {
  const login = await request.post(`${API}/auth/login`, {
    headers: { Origin: 'http://localhost:4173' },
    data: { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD },
  });
  const token = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  return {
    get: async <T>(path: string) =>
      ((await (await request.get(`${API}${path}`, { headers })).json()) as { data: T }).data,
    create: async (path: string, data: object) => {
      const response = await request.post(`${API}${path}`, { headers, data });
      expect(response.status(), `${path} ${await response.text()}`).toBe(201);
      return ((await response.json()) as { data: { id: string } }).data.id;
    },
  };
}

async function choose(page: Page, label: string | RegExp, text: string) {
  const select = page.getByRole('combobox', { name: label });
  const option = select.locator('option', { hasText: text });
  await select.selectOption((await option.first().getAttribute('value'))!);
}

async function act(page: Page, button: string, status: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('definition').filter({ hasText: status }).first()).toBeVisible();
}

test('an order is scheduled, planned, produced and completed', async ({ page, request }) => {
  const stamp = Date.now();
  const code = `PRD-${stamp}`;
  const setup = await api(request);
  const productId = await setup.create('/inventory/products', {
    sku: code,
    name: 'E2E bracket',
    category: 'Body',
    unit: 'pcs',
    standardCost: '1000',
  });
  const materialId = await setup.create('/inventory/materials', {
    materialCode: `MAT-${stamp}`,
    name: 'E2E sheet',
    unit: 'kg',
    unitCost: '1000',
    minimumStock: '0',
    itemType: 'RAW_MATERIAL',
  });
  await setup.create('/production/boms', {
    productId,
    items: [{ materialId, quantityRequired: '2', wastePercentage: '0' }],
  });
  await setup.create('/production/lines', {
    lineCode: `L-${stamp}`,
    name: 'E2E line',
    capacityPerShift: '100',
  });
  await setup.create('/shifts', { name: `S-${stamp}`, startTime: '07:00', endTime: '15:00' });
  const warehouseId = await setup.create('/inventory/warehouses', {
    warehouseCode: `W-${stamp}`,
    name: 'Floor',
    location: 'Karawang',
  });
  const items = await setup.get<{ id: string }[]>(`/inventory/items?search=MAT-${stamp}`);
  await setup.create('/inventory/stock-in', {
    itemId: items[0]!.id,
    warehouseId,
    quantity: '100',
    idempotencyKey: `e2e-${stamp}`,
  });

  await page.goto('/production/orders');
  await page.getByLabel('Email').fill(process.env.SEED_ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'New production order' }).click();

  await choose(page, /^Product$/, code);
  await choose(page, /^BOM version/, 'Version 1');
  await choose(page, /^Production line/, `L-${stamp}`);
  await choose(page, /^Output warehouse/, `W-${stamp}`);
  await page.getByLabel(/^Target quantity/).fill('10');
  await page.getByLabel(/^Planned start/).fill('2027-02-01');
  await page.getByLabel(/^Planned end/).fill('2027-02-01');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Materials' })).toBeVisible();
  const orderUrl = page.url();

  await page.goto('/production/schedules/new');
  await choose(page, /^Production line/, `L-${stamp}`);
  await choose(page, /^Shift/, `S-${stamp}`);
  await page.getByLabel(/^Work date/).fill('2027-02-01');
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await page.getByRole('button', { name: 'Confirm schedule' }).click();
  await expect(page.getByRole('definition').filter({ hasText: 'Confirmed' })).toBeVisible();
  await page.getByRole('button', { name: 'Add stop' }).click();
  await page.getByLabel(/^From/).fill('12:00');
  await page.getByLabel(/^To/).fill('13:00');
  await page.getByLabel(/^Reason/).fill('Break');
  await page.getByRole('button', { name: 'Save stops' }).click();
  await expect(page.getByRole('definition').filter({ hasText: '12:00–13:00 Break' })).toBeVisible();

  await page.goto(orderUrl);
  await page.getByRole('button', { name: 'Add schedule' }).click();
  await choose(page, /^Schedule/, '2027-02-01');
  await page.getByLabel(/^Quantity/).fill('10');
  await page.getByRole('button', { name: 'Save allocation' }).click();
  await expect(page.getByText('Allocated 10 of 10.')).toBeVisible();
  await act(page, 'Plan', 'Planned');
  await act(page, 'Start', 'In progress');

  await page.getByLabel(/^Produced quantity/).fill('10');
  await page.getByRole('button', { name: 'Record output' }).click();
  await expect(page.getByRole('definition').filter({ hasText: '10 / 10' })).toBeVisible();
  await choose(page, /^Reserved material/, `MAT-${stamp}`);
  await page.getByLabel(/^Quantity used/).fill('18,5');
  await page.getByRole('button', { name: 'Record consumption' }).click();
  await expect(page.getByRole('cell', { name: '18,5 kg' })).toBeVisible();

  await act(page, 'Complete', 'Completed');
  await page.getByRole('link', { name: /^BATCH-/ }).click();
  await expect(page.getByRole('cell', { name: '10', exact: true })).toBeVisible();
  await page.goto(`/inventory/balances?search=${code}`);
  await expect(page.getByRole('cell', { name: 'Work in progress' }).first()).toBeVisible();
});
