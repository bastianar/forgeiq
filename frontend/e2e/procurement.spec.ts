import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

const API = 'http://localhost:5000/api/v1';
const PASSWORD = 'e2e-buyer-password-123';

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

async function signIn(browser: Browser, email: string, password: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/procurement/requisitions');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase requisitions' })).toBeVisible();
  return page;
}

async function choose(page: Page, label: string | RegExp, text: string) {
  const select = page.getByRole('combobox', { name: label });
  const option = select.locator('option', { hasText: text });
  await select.selectOption((await option.getAttribute('value'))!);
}

async function act(page: Page, button: string, status: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('definition').filter({ hasText: status }).first()).toBeVisible();
}

test('a request becomes a purchase order and then stock, with a second approver', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const setup = await api(request);
  const departmentId = await setup.create('/departments', { name: `Buying ${stamp}` });
  const employeeId = await setup.create('/employees', {
    employeeNumber: `E-${stamp}`,
    fullName: 'E2E Buyer',
    departmentId,
    position: 'Buyer',
    hireDate: '2025-01-06',
  });
  const roles = await setup.get<{ id: string; name: string }[]>('/roles');
  const email = `buyer-${stamp}@forge.example`;
  await setup.create('/users', {
    fullName: 'E2E Buyer',
    email,
    password: PASSWORD,
    employeeId,
    roleIds: [roles.find((role) => role.name === 'Procurement Staff')!.id],
  });
  const code = `PRC-${stamp}`;
  await setup.create('/inventory/materials', {
    materialCode: code,
    name: 'E2E zinc',
    unit: 'kg',
    unitCost: '1000',
    minimumStock: '0',
    itemType: 'RAW_MATERIAL',
  });
  await setup.create('/procurement/suppliers', { supplierCode: `S-${stamp}`, name: code });
  await setup.create('/inventory/warehouses', {
    warehouseCode: `R-${stamp}`,
    name: 'Receiving',
    location: 'Karawang',
  });

  const buyer = await signIn(browser, email, PASSWORD);
  await buyer.getByRole('link', { name: 'New requisition' }).click();
  await choose(buyer, /^Material/, code);
  await buyer.getByLabel('Quantity').fill('1.500,5');
  await buyer.getByRole('button', { name: 'Save draft' }).click();
  await act(buyer, 'Submit for approval', 'Pending approval');
  const requisitionUrl = buyer.url();

  const approver = await signIn(
    browser,
    process.env.SEED_ADMIN_EMAIL!,
    process.env.SEED_ADMIN_PASSWORD!,
  );
  await approver.goto(requisitionUrl);
  await act(approver, 'Approve', 'Approved');

  await buyer.reload();
  await buyer.getByRole('link', { name: 'Create purchase order' }).click();
  await choose(buyer, /^Supplier/, code);
  await buyer.getByLabel(/^Unit price/).fill('2.000');
  await expect(buyer.getByText('Total:')).toContainText('3.001.000');
  await buyer.getByRole('button', { name: 'Save draft' }).click();
  await act(buyer, 'Submit for approval', 'Pending approval');
  const orderUrl = buyer.url();

  await approver.goto(orderUrl);
  await act(approver, 'Approve', 'Approved');
  await buyer.reload();
  await act(buyer, 'Send to supplier', 'Sent');

  await approver.reload();
  await approver.getByRole('link', { name: 'Receive goods' }).click();
  await choose(approver, /^Into warehouse/, `R-${stamp}`);
  await approver.getByLabel('Accepted').fill('1.000');
  await approver.getByLabel('Rejected').fill('0,5');
  await approver.getByRole('button', { name: 'Save draft receipt' }).click();
  await act(approver, 'Confirm receipt', 'Confirmed');

  await approver.goto(orderUrl);
  await expect(approver.getByText('Partially received')).toBeVisible();
  await approver.goto(`/inventory/balances?search=${code}`);
  await expect(approver.getByRole('cell', { name: '1.000', exact: true }).first()).toBeVisible();
});
