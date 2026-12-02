import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/toast', () => ({ notify: { error: vi.fn(), success: vi.fn() } }));

import PolicyStepCreateForm from '@/components/PolicyStepCreateForm';

it('starts the new step with no target and keeps Add disabled until one is chosen', () => {
  render(
    <PolicyStepCreateForm
      policyId="pol-1"
      users={[{ id: 'u1', name: 'Akshat Sharma', email: 'akshat@example.com' }]}
      teams={[]}
      schedules={[]}
      addStep={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Add Escalation Step/ }));

  expect(screen.queryByText('Akshat Sharma')).toBeNull();
  expect(screen.getByRole('button', { name: 'Add Step' })).toBeDisabled();
  expect((document.querySelector('input[name="targetUserId"]') as HTMLInputElement).value).toBe('');
});
