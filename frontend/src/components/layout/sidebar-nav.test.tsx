import { render, screen } from '@testing-library/react';
import { Boxes } from 'lucide-react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { SidebarNav } from '@/components/layout/sidebar-nav';

it('renders grouped links and marks the active one', () => {
  render(
    <MemoryRouter initialEntries={['/b']}>
      <SidebarNav
        sections={[
          {
            label: 'Group',
            icon: Boxes,
            items: [
              { label: 'First', to: '/a' },
              { label: 'Second', to: '/b' },
            ],
          },
        ]}
      />
    </MemoryRouter>,
  );

  expect(screen.getByText('Group')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Second' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: 'First' }).getAttribute('aria-current')).toBeNull();
});
