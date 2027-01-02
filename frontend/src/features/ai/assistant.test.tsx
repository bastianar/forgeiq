import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { adminUser, failure, fakeApi, session } from '@/test-api';

const handlers = {
  'POST /auth/refresh': () => session({ ...adminUser, permissions: ['ai.chat'] }),
  'GET /ai/conversations': () => ({
    data: [],
    meta: { page: 1, limit: 50, totalRecords: 0, totalPages: 0 },
  }),
  'POST /ai/conversations': () => ({ status: 201, data: { id: 'c1', title: null } }),
};
const renderAt = (path: string) =>
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
const question = () => screen.findByLabelText('Your question');
const ask = async (text: string) => {
  fireEvent.change(await question(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

describe('assistant', () => {
  it('shows the answer with its sources', async () => {
    let answered = false;
    fakeApi({
      ...handlers,
      'POST /ai/conversations/c1/messages': () => {
        answered = true;
        return { status: 201, data: {} };
      },
      'GET /ai/conversations/c1': () => ({
        data: {
          id: 'c1',
          title: 'Stock',
          messages: answered
            ? [
                { id: 'm1', role: 'USER', content: 'Low stock?', sourceMetadata: null },
                {
                  id: 'm2',
                  role: 'ASSISTANT',
                  content: 'Steel is low.',
                  sourceMetadata: [
                    {
                      tool: 'get_low_stock_materials',
                      domain: 'inventory',
                      period: null,
                      filters: {},
                      retrievedAt: '2026-03-02T01:00:00.000Z',
                    },
                  ],
                },
              ]
            : [],
        },
      }),
    });
    renderAt('/assistant');
    await ask('Low stock?');

    expect(await screen.findByText('Steel is low.')).toBeDefined();
    expect(screen.getByText('low stock materials')).toBeDefined();
    expect(screen.getByText('Sources (1)')).toBeDefined();
    await waitFor(async () => expect((await question()).textContent).toBe(''));
  });

  it('keeps a follow-up typed while the answer was on its way', async () => {
    fakeApi({
      ...handlers,
      'GET /ai/conversations/c1': () => ({ data: { id: 'c1', title: null, messages: [] } }),
      'POST /ai/conversations/c1/messages': () => ({ status: 201, data: {} }),
    });
    renderAt('/assistant?id=c1');
    await ask('First');
    const box = (await question()) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Second' } });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(box.value).toBe('Second');
  });

  it('keeps the question when the service is unavailable', async () => {
    fakeApi({
      ...handlers,
      'GET /ai/conversations/c1': () => ({ data: { id: 'c1', title: null, messages: [] } }),
      'POST /ai/conversations/c1/messages': () =>
        failure(503, 'The AI service is unavailable. Try again later.'),
    });
    renderAt('/assistant');
    await ask('Low stock?');

    expect((await screen.findByRole('alert')).textContent).toContain('unavailable');
    expect(((await question()) as HTMLTextAreaElement).value).toBe('Low stock?');
  });

  it('is closed without ai.chat', async () => {
    fakeApi({ 'POST /auth/refresh': () => session({ ...adminUser, permissions: [] }) });
    renderAt('/assistant');
    await screen.findByRole('heading', { name: /access|permission/i });
    expect(screen.queryByLabelText('Your question')).toBeNull();
  });
});
