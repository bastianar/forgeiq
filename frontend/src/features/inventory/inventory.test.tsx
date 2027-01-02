import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { adminUser, failure, fakeApi, session } from '@/test-api';

const signedIn = (...permissions: string[]) => ({
  'POST /auth/refresh': () => session({ ...adminUser, permissions }),
});
const meta = { page: 1, limit: 100, totalRecords: 1, totalPages: 1 };
const lookups = {
  'GET /inventory/items': () => ({
    data: [{ id: 'i1', code: 'RM-1', name: 'Steel', unit: 'kg', isActive: true }],
    meta,
  }),
  'GET /inventory/warehouses': () => ({
    data: [{ id: 'w1', warehouseCode: 'WH-1', name: 'Main', isActive: true }],
    meta,
  }),
  'GET /inventory/balances': () => ({ data: [], meta }),
};

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('stock operations', () => {
  it('offers only the operations the user may perform', async () => {
    fakeApi({ ...signedIn('inventory.read', 'inventory.stock_out'), ...lookups });
    renderAt('/inventory/operations');

    const tabs = await screen.findByRole('group', { name: 'Operation' });
    expect(
      within(tabs)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Stock out']);
  });

  it('tells a read-only user there is nothing to do', async () => {
    fakeApi(signedIn('inventory.read'));
    renderAt('/inventory/operations');
    expect(await screen.findByText('No stock operations')).toBeDefined();
  });

  it('reads quantities as they are displayed, and shows them back before recording', async () => {
    const api = fakeApi({
      ...signedIn('inventory.read', 'inventory.stock_in'),
      ...lookups,
      'POST /inventory/stock-in': () => ({ status: 201, data: {} }),
    });
    renderAt('/inventory/operations');
    await screen.findByRole('option', { name: 'RM-1 · Steel (kg)' });
    type(/^Item/, 'i1');
    type(/^Warehouse/, 'w1');

    type(/^Quantity/, '1.5');
    fireEvent.click(screen.getByRole('button', { name: 'Record stock in' }));
    expect(await screen.findByText(/Use a comma for decimals, for example/)).toBeDefined();

    type(/^Quantity/, '1.500,25');
    fireEvent.click(screen.getByRole('button', { name: 'Record stock in' }));
    expect(await screen.findByText('1.500,25')).toBeDefined();
    expect(screen.getByText('WH-1 · Main', { selector: 'dd' })).toBeDefined();
    // The dialog opens in an effect, a moment after its content is in the page.
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(api.count('POST /inventory/stock-in')).toBe(1));
    const sent = api.calls.find((call) => call.key === 'POST /inventory/stock-in')!;
    expect(JSON.parse(sent.request.data as string)).toMatchObject({ quantity: '1500.25' });
  });

  it('confirms first, and retries a failed request with the same key', async () => {
    let attempts = 0;
    const api = fakeApi({
      ...signedIn('inventory.read', 'inventory.stock_in'),
      ...lookups,
      'POST /inventory/stock-in': () =>
        ++attempts === 1 ? failure(500, 'Try again') : { status: 201, data: {} },
    });
    renderAt('/inventory/operations');

    await screen.findByRole('option', { name: 'RM-1 · Steel (kg)' });
    type(/^Item/, 'i1');
    type(/^Warehouse/, 'w1');
    type(/^Quantity/, '5');

    for (const attempt of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: 'Record stock in' }));
      expect(api.count('POST /inventory/stock-in')).toBe(attempt - 1);
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(api.count('POST /inventory/stock-in')).toBe(attempt));
    }
    await screen.findByText('Stock updated');

    const bodies = api.calls
      .filter((call) => call.key === 'POST /inventory/stock-in')
      .map((call) => JSON.parse(call.request.data as string) as Record<string, string>);
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[0]).toMatchObject({ itemId: 'i1', warehouseId: 'w1', quantity: '5' });
  });
});
