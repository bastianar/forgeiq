import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://localhost:5000/api/v1';
const PASSWORD = 'e2e-inspector-password-123';

async function api(request: APIRequestContext) {
  const login = await request.post(`${API}/auth/login`, {
    headers: { Origin: 'http://localhost:4173' },
    data: { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD },
  });
  const token = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  const send = async (method: 'post' | 'put' | 'patch', path: string, data?: object) => {
    const response = await request[method](`${API}${path}`, { headers, data });
    expect(response.ok(), `${path} ${await response.text()}`).toBe(true);
    return ((await response.json()) as { data: { id: string } }).data;
  };
  return {
    get: async <T>(path: string) =>
      ((await (await request.get(`${API}${path}`, { headers })).json()) as { data: T }).data,
    create: async (path: string, data?: object) => (await send('post', path, data))?.id,
    send,
  };
}

async function choose(page: Page, label: RegExp, text: string) {
  const select = page.getByRole('combobox', { name: label });
  const option = select.locator('option', { hasText: text });
  await select.selectOption((await option.first().getAttribute('value'))!);
}

async function confirm(page: Page, button: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
}

/** A finished production batch of 10 units, built through the API. */
async function batchFor(setup: Awaited<ReturnType<typeof api>>, stamp: number) {
  const productId = await setup.create('/inventory/products', {
    sku: `QP-${stamp}`,
    name: 'QC bracket',
    category: 'Body',
    unit: 'pcs',
    standardCost: '1000',
  });
  const materialId = await setup.create('/inventory/materials', {
    materialCode: `QM-${stamp}`,
    name: 'QC sheet',
    unit: 'kg',
    unitCost: '1000',
    minimumStock: '0',
    itemType: 'RAW_MATERIAL',
  });
  const bomId = await setup.create('/production/boms', {
    productId,
    items: [{ materialId, quantityRequired: '1', wastePercentage: '0' }],
  });
  const productionLineId = await setup.create('/production/lines', {
    lineCode: `Q-${stamp}`,
    name: 'QC line',
    capacityPerShift: '100',
  });
  const shiftId = await setup.create('/shifts', {
    name: `Q-${stamp}`,
    startTime: '07:00',
    endTime: '15:00',
  });
  const warehouseId = await setup.create('/inventory/warehouses', {
    warehouseCode: `Q-${stamp}`,
    name: 'QC floor',
    location: 'Karawang',
  });
  const items = await setup.get<{ id: string }[]>(`/inventory/items?search=QM-${stamp}`);
  await setup.create('/inventory/stock-in', {
    itemId: items[0]!.id,
    warehouseId,
    quantity: '10',
    idempotencyKey: `qc-stock-${stamp}`,
  });
  const orderId = await setup.create('/production/orders', {
    productId,
    bomId,
    productionLineId,
    outputWarehouseId: warehouseId,
    targetQuantity: '10',
    plannedStartDate: '2027-02-02',
    plannedEndDate: '2027-02-02',
    priority: 'LOW',
  });
  const scheduleId = await setup.create('/production/line-schedules', {
    productionLineId,
    shiftId,
    workDate: '2027-02-02',
    plannedStartAt: '2027-02-02T07:00:00+07:00',
    plannedEndAt: '2027-02-02T15:00:00+07:00',
  });
  await setup.send('patch', `/production/line-schedules/${scheduleId}`, { status: 'CONFIRMED' });
  await setup.send('put', `/production/orders/${orderId}/schedule-allocations`, {
    allocations: [{ productionLineScheduleId: scheduleId, plannedQuantity: '10' }],
  });
  await setup.create(`/production/orders/${orderId}/plan`);
  await setup.create(`/production/orders/${orderId}/start`);
  await setup.create(`/production/orders/${orderId}/results`, {
    productionLineScheduleId: scheduleId,
    producedQuantity: '10',
    idempotencyKey: `qc-output-${stamp}`,
  });
}

test('a batch is inspected, reworked, reinspected and released', async ({ page, request }) => {
  const stamp = Date.now();
  const setup = await api(request);
  await batchFor(setup, stamp);

  // Inspections need an account linked to an employee.
  const departmentId = await setup.create('/departments', { name: `QC ${stamp}` });
  const employeeId = await setup.create('/employees', {
    employeeNumber: `QC-${stamp}`,
    fullName: 'E2E Inspector',
    departmentId,
    position: 'Inspector',
    hireDate: '2025-01-06',
  });
  const roles = await setup.get<{ id: string; name: string }[]>('/roles');
  const email = `inspector-${stamp}@forge.example`;
  await setup.create('/users', {
    fullName: 'E2E Inspector',
    email,
    password: PASSWORD,
    employeeId,
    roleIds: [roles.find((role) => role.name === 'Quality Control')!.id],
  });
  await setup.create('/quality/defect-categories', {
    name: `Burr ${stamp}`,
    severity: 'MEDIUM',
  });

  await page.goto('/quality/batches?search=QC+bracket');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();

  const row = page.getByRole('row').filter({ hasText: `QP-${stamp}` });
  await row.getByRole('link', { name: 'Inspect' }).click();
  await page.getByLabel('Passed').fill('6');
  await page.getByLabel('Failed').fill('1');
  await page.getByLabel('Rework').fill('3');
  await page.getByRole('button', { name: 'Add defect' }).click();
  await choose(page, /^Category/, `Burr ${stamp}`);
  await page.getByLabel(/^Occurrences/).fill('2');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await confirm(page, 'Submit inspection');
  await expect(page.getByRole('definition').filter({ hasText: 'Partially passed' })).toBeVisible();

  await page.getByLabel(/^Quantity repaired/).fill('3');
  await page.getByRole('button', { name: 'Complete rework' }).click();
  await page.getByRole('link', { name: 'Reinspect' }).click();
  await page.getByLabel('Passed').fill('3');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await confirm(page, 'Submit inspection');
  await expect(page.getByRole('definition').filter({ hasText: 'Passed' }).first()).toBeVisible();

  await page.goto(`/quality/batches?search=QC+bracket`);
  await expect(row.getByRole('cell', { name: '9', exact: true })).toBeVisible();
  await page.goto(`/inventory/balances?search=QP-${stamp}`);
  await expect(page.getByRole('cell', { name: 'Quarantined' })).toBeVisible();
});
