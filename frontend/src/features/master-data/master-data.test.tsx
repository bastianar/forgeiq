import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { adminUser, fakeApi, session } from '@/test-api';

const signedIn = (...permissions: string[]) => ({
  'POST /auth/refresh': () => session({ ...adminUser, permissions }),
});
const meta = { page: 1, limit: 100, totalRecords: 1, totalPages: 1 };
const supplier = {
  id: 's1',
  supplierCode: 'SUP-1',
  name: 'PT Contoh',
  contactPerson: 'Budi',
  email: null,
  phone: null,
  address: null,
  isActive: true,
};

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const body = (api: ReturnType<typeof fakeApi>, key: string): unknown =>
  JSON.parse(api.calls.find((call) => call.key === key)!.request.data as string);

describe('master data pages', () => {
  it('lists records and hides creation from readers', async () => {
    const api = fakeApi({
      ...signedIn('procurement.read'),
      'GET /procurement/suppliers': () => ({ data: [supplier], meta }),
    });
    renderAt('/procurement/suppliers?isActive=true');

    expect(await screen.findByRole('link', { name: 'SUP-1' })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'New supplier' })).toBeNull();
    expect(api.calls.at(-1)!.request.params).toEqual({ page: 1, isActive: 'true' });
  });

  it('denies a page without the read permission', async () => {
    fakeApi(signedIn('dashboard.read'));
    renderAt('/procurement/suppliers');
    expect(await screen.findByText('Access denied')).toBeDefined();
  });

  it('shows a record read-only without the update permission', async () => {
    fakeApi({
      ...signedIn('procurement.read'),
      'GET /procurement/suppliers/s1': () => ({ data: supplier }),
    });
    renderAt('/procurement/suppliers/s1');

    expect(await screen.findByText('You can view this record but not change it.')).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>(/^Name/).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('validates, then creates without the blank optional fields', async () => {
    const api = fakeApi({
      ...signedIn('procurement.read', 'procurement.create'),
      'POST /procurement/suppliers': () => ({ status: 201, data: supplier }),
      'GET /procurement/suppliers/s1': () => ({ data: supplier }),
    });
    renderAt('/procurement/suppliers/new');

    fireEvent.click(await screen.findByRole('button', { name: 'Create supplier' }));
    expect(await screen.findByText('Enter supplier code')).toBeDefined();
    expect(api.count('POST /procurement/suppliers')).toBe(0);

    type(/^Supplier code/, 'SUP-1');
    type(/^Name/, 'PT Contoh');
    fireEvent.click(screen.getByRole('button', { name: 'Create supplier' }));

    await waitFor(() => expect(api.count('POST /procurement/suppliers')).toBe(1));
    expect(body(api, 'POST /procurement/suppliers')).toEqual({
      supplierCode: 'SUP-1',
      name: 'PT Contoh',
    });
  });

  it('sends only edited fields and clears an emptied one with null', async () => {
    const api = fakeApi({
      ...signedIn('procurement.read', 'procurement.update'),
      'GET /procurement/suppliers/s1': () => ({ data: supplier }),
      'PATCH /procurement/suppliers/s1': () => ({ data: supplier }),
    });
    renderAt('/procurement/suppliers/s1');

    await screen.findByDisplayValue('Budi');
    type('Contact person', '');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.count('PATCH /procurement/suppliers/s1')).toBe(1));
    expect(body(api, 'PATCH /procurement/suppliers/s1')).toEqual({ contactPerson: null });
  });

  it('does not resend a value the server normalised', async () => {
    let stored: object = supplier;
    const api = fakeApi({
      ...signedIn('procurement.read', 'procurement.update'),
      'GET /procurement/suppliers/s1': () => ({ data: stored }),
      // Like the real API, the saved email comes back lower-cased.
      'PATCH /procurement/suppliers/s1': () => {
        stored = { ...supplier, email: 'a@x.com' };
        return { data: stored };
      },
    });
    renderAt('/procurement/suppliers/s1');

    await screen.findByDisplayValue('Budi');
    type('Email', 'A@x.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByDisplayValue('a@x.com');

    type('Phone', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.count('PATCH /procurement/suppliers/s1')).toBe(2));
    const last = api.calls.filter((call) => call.key.startsWith('PATCH')).at(-1)!;
    expect(JSON.parse(last.request.data as string)).toEqual({ phone: '1' });
  });

  it('refuses a BOM that lists a material twice', async () => {
    const api = fakeApi({
      ...signedIn('production.read', 'production.manage_master', 'inventory.read'),
      'GET /inventory/products': () => ({ data: [{ id: 'p1', sku: 'P-1', name: 'Disc' }], meta }),
      'GET /inventory/materials': () => ({
        data: [{ id: 'm1', materialCode: 'M-1', name: 'Steel', unit: 'kg' }],
        meta,
      }),
    });
    renderAt('/production/boms/new');

    await screen.findByRole('option', { name: 'P-1 · Disc' });
    type(/^Product/, 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Add material' }));
    for (const name of ['Material 1', 'Material 2']) {
      const row = within(screen.getByRole('group', { name }));
      fireEvent.change(row.getByLabelText(/^Material/), { target: { value: 'm1' } });
      fireEvent.change(row.getByLabelText(/^Quantity/), { target: { value: '2' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Create BOM' }));

    expect(await screen.findByText('Each material can appear only once')).toBeDefined();
    expect(api.count('POST /production/boms')).toBe(0);
  });
});
