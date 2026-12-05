import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import PostmortemsFilters from '@/components/postmortem/PostmortemsFilters';

const push = vi.fn();
const replace = vi.fn();
let currentSearch = '';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push,
    replace,
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

describe('PostmortemsFilters', () => {
  beforeEach(() => {
    currentSearch = '';
    push.mockClear();
    replace.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('preserves a status filter click while a debounced search is pending even before useSearchParams commits', () => {
    vi.useFakeTimers();
    render(<PostmortemsFilters services={[]} postmortemsData={[]} />);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search postmortems' }), {
      target: { value: 'database' },
    });

    // Click Published before the 250ms debounce fires while searchParams has not updated yet.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(screen.getByRole('button', { name: /Published/i }));
    expect(push).toHaveBeenCalledWith('/postmortems?status=PUBLISHED', { scroll: false });

    // When the search debounce fires mid-transition, status=PUBLISHED must still be preserved.
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(replace).toHaveBeenCalledWith('/postmortems?status=PUBLISHED&search=database', {
      scroll: false,
    });
  });

  it('preserves pending search params when another filter is clicked immediately after debounce fires', () => {
    vi.useFakeTimers();
    render(<PostmortemsFilters services={[]} postmortemsData={[]} />);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search postmortems' }), {
      target: { value: 'database' },
    });

    act(() => {
      vi.advanceTimersByTime(260);
    });
    expect(replace).toHaveBeenCalledWith('/postmortems?search=database', { scroll: false });

    // Click Published before the in-flight router.replace commits new searchParams.
    fireEvent.click(screen.getByRole('button', { name: /Published/i }));
    expect(push).toHaveBeenCalledWith('/postmortems?search=database&status=PUBLISHED', {
      scroll: false,
    });
  });
});
