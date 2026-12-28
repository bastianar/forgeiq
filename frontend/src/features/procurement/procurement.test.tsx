import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { adminUser, fakeApi, session } from '@/test-api';

const signedIn = (...permissions: string[]) => ({
  'POST /auth/refresh': () => session({ ...adminUser, permissions }),
});
const meta = { page: 1, limit: 100, totalRecords: 1, totalPages: 1 };
const requisition = (requestedById: string) => ({
  'GET /procurement/requisitions/r1': () => ({
    data: {
      id: 'r1',
      requisitionNumber: 'PR-000001',
      status: 'PENDING_APPROVAL',
      notes: null,
      requestedById,
      requestedBy: { id: requestedById, fullName: 'Rina' },
      approvedBy: null,
      department: { name: 'Production' },
      items: [],
      purchaseOrder: null,
    },
  }),
});

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('procurement', () => {
  it('does not offer approval of your own requisition', async () => {
    fakeApi({
      ...signedIn('procurement.read', 'procurement.approve'),
      ...requisition(adminUser.id),
    });
    renderAt('/procurement/requisitions/r1');
    await screen.findByText('Someone else has to approve your requisition.');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('approves only after confirmation', async () => {
    const api = fakeApi({
      ...signedIn('procurement.read', 'procurement.approve'),
      ...requisition('someone-else'),
      'POST /procurement/requisitions/r1/approve': () => ({ data: {} }),
    });
    renderAt('/procurement/requisitions/r1');
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(api.count('POST /procurement/requisitions/r1/approve')).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.count('POST /procurement/requisitions/r1/approve')).toBe(1));
  });

  it('sends typed quantities the way they are displayed', async () => {
    const api = fakeApi({
      ...signedIn('procurement.request'),
      'GET /procurement/material-options': () => ({
        data: [{ id: 'm1', materialCode: 'RM-1', name: 'Steel', unit: 'kg' }],
        meta,
      }),
      'POST /procurement/requisitions': () => ({ status: 201, data: { id: 'r1' } }),
      ...requisition(adminUser.id),
    });
    renderAt('/procurement/requisitions/new');
    await screen.findByRole('option', { name: 'RM-1 · Steel (kg)' });
    fireEvent.change(screen.getByLabelText(/^Material/), { target: { value: 'm1' } });
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '1.500,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(api.count('POST /procurement/requisitions')).toBe(1));
    const sent = api.calls.find((call) => call.key === 'POST /procurement/requisitions')!;
    expect(JSON.parse(sent.request.data as string)).toEqual({
      notes: null,
      items: [{ materialId: 'm1', requestedQuantity: '1500.5', notes: null }],
    });
  });
});
