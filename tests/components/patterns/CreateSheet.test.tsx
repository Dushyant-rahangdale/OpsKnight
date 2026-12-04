import { act, fireEvent, render, screen } from '@testing-library/react';
import { useSearchParams, type ReadonlyURLSearchParams } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCreateParamState } from '@/components/patterns/CreateSheet';

vi.mock('next/navigation', () => ({
  useSearchParams: vi.fn(),
}));

function CreateStateProbe({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);

  return (
    <div>
      <output>{open ? 'open' : 'closed'}</output>
      <button type="button" onClick={() => onOpenChange(true)}>
        Open
      </button>
      <button type="button" onClick={() => onOpenChange(false)}>
        Dismiss
      </button>
    </div>
  );
}

describe('useCreateParamState', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/services');
    vi.mocked(useSearchParams).mockImplementation(
      () => new URLSearchParams(window.location.search) as unknown as ReadonlyURLSearchParams
    );
  });

  it('reopens after dismissal when ?create=1 is added again even if defaultOpen remains true', () => {
    window.history.replaceState(null, '', '/services?create=1&status=active');
    const { rerender } = render(<CreateStateProbe defaultOpen={true} />);

    expect(screen.getByRole('status').textContent).toBe('open');

    // Dismissing strips `create` from the URL while preserving existing query params.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(window.location.search).toBe('?status=active');

    // Re-render with updated reactive searchParams and stale server prop defaultOpen=true.
    rerender(<CreateStateProbe defaultOpen={true} />);
    expect(screen.getByRole('status').textContent).toBe('closed');

    // Selecting the creation shortcut again triggers ?create=1 while server defaultOpen stays true.
    act(() => {
      window.history.replaceState(null, '', '/services?status=active&create=1');
    });
    rerender(<CreateStateProbe defaultOpen={true} />);
    expect(screen.getByRole('status').textContent).toBe('open');
  });

  it('ignores stale server defaultOpen=true if the user already dismissed ?create=1', () => {
    window.history.replaceState(null, '', '/teams?create=1');
    const { rerender } = render(<CreateStateProbe defaultOpen={false} />);

    expect(screen.getByRole('status').textContent).toBe('open');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(window.location.search).toBe('');

    // Simulate late RSC payload arriving with defaultOpen=true after dismissal.
    rerender(<CreateStateProbe defaultOpen={true} />);
    expect(screen.getByRole('status').textContent).toBe('closed');
  });

  it('supports manual open and close toggles without modifying unrelated params', () => {
    window.history.replaceState(null, '', '/policies?page=2');
    render(<CreateStateProbe defaultOpen={false} />);

    expect(screen.getByRole('status').textContent).toBe('closed');

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('status').textContent).toBe('open');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByRole('status').textContent).toBe('closed');
    expect(window.location.search).toBe('?page=2');
  });
});
