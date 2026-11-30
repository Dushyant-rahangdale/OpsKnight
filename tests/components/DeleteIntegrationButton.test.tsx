import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DeleteIntegrationButton from '@/components/service/DeleteIntegrationButton';

vi.mock('@/lib/toast', () => ({ notify: { error: vi.fn() } }));

describe('DeleteIntegrationButton', () => {
  it('renders the dialog description without block elements inside a paragraph', async () => {
    render(<DeleteIntegrationButton action={vi.fn()} integrationName="Datadog" />);
    fireEvent.click(screen.getByRole('button'));

    await screen.findByText('This action cannot be undone.');
    expect(document.querySelector('p div')).toBeNull();
  });
});
