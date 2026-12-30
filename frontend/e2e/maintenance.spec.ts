import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://localhost:5000/api/v1';
const PASSWORD = 'e2e-maintenance-password-123';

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
      expect(response.ok(), `${path} ${await response.text()}`).toBe(true);
      return ((await response.json()) as { data: { id: string } }).data.id;
    },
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

test('a breakdown is repaired and the machine is verified ready', async ({ page, request }) => {
  const stamp = Date.now();
  const setup = await api(request);
  const productionLineId = await setup.create('/production/lines', {
    lineCode: `M-${stamp}`,
    name: 'Maintenance line',
    capacityPerShift: '100',
  });
  await setup.create('/maintenance/machines', {
    machineCode: `PRESS-${stamp}`,
    name: 'E2E press',
    productionLineId,
  });
  const departmentId = await setup.create('/departments', { name: `MT ${stamp}` });
  const employeeId = await setup.create('/employees', {
    employeeNumber: `MT-${stamp}`,
    fullName: 'E2E Technician',
    departmentId,
    position: 'Technician',
    hireDate: '2025-01-06',
  });
  const roles = await setup.get<{ id: string; name: string }[]>('/roles');
  const email = `technician-${stamp}@forge.example`;
  await setup.create('/users', {
    fullName: 'E2E Technician',
    email,
    password: PASSWORD,
    employeeId,
    roleIds: [roles.find((role) => role.name === 'Maintenance Staff')!.id],
  });

  await page.goto(`/maintenance/status?search=PRESS-${stamp}`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: `PRESS-${stamp}` }).click();
  await page.waitForURL(/\/maintenance\/status\/[0-9a-f-]+$/);
  const machineUrl = page.url();

  await page.getByRole('link', { name: 'New work order' }).click();
  await page.getByLabel(/^Title/).fill('Replace seal');
  await page.getByLabel(/^Description/).fill('The seal leaks');
  await page.getByRole('button', { name: 'Create work order' }).click();
  await confirm(page, 'Approve');
  await choose(page, /^Technician/, 'E2E Technician');
  await page.getByRole('button', { name: 'Assign' }).click();
  await expect(
    page.getByRole('definition').filter({ hasText: 'E2E Technician' }).last(),
  ).toBeVisible();
  await confirm(page, 'Start work');
  await expect(page.getByRole('button', { name: 'Complete work' })).toBeVisible();
  await page.waitForURL(/\/work-orders\/[0-9a-f-]+$/);
  const orderUrl = page.url();

  await page.goto(machineUrl);
  await page.getByRole('link', { name: 'Record downtime' }).click();
  await choose(page, /^Work order/, 'Replace seal');
  await page.getByLabel(/^Started/).fill('2026-12-01T08:00');
  await page.getByLabel(/^Reason/).fill('Seal failure');
  await page.getByRole('button', { name: 'Record downtime' }).click();
  await expect(page.getByRole('definition').filter({ hasText: 'Breakdown' })).toBeVisible();

  // Not while the work is still running.
  await page.getByRole('button', { name: 'Record verification' }).click();
  await expect(page.getByRole('alert')).toContainText('Finish work order');

  await page.goto(orderUrl);
  await confirm(page, 'Complete work');
  await expect(page.getByRole('definition').filter({ hasText: 'Completed' })).toBeVisible();
  await page.goto(machineUrl);
  await expect(page.getByRole('definition').filter({ hasText: 'Breakdown' })).toBeVisible();
  await page.getByRole('button', { name: 'Record verification' }).click();
  await expect(page.getByRole('definition').filter({ hasText: 'Idle' })).toBeVisible();
  await expect(page.getByText('Verification recorded.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Passed' })).toBeVisible();
});
