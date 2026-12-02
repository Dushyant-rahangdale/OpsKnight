import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { StatusPageManager } from '@/components/status-page/StatusPageManager';

describe('StatusPageManager slug', () => {
  it('keeps deriving the slug from a name with spaces', () => {
    render(<StatusPageManager />);
    fireEvent.click(screen.getByRole('button', { name: /create status page/i }));
    const name = screen.getByLabelText(/name/i, { selector: '#sp-name' });
    for (const value of ['A', 'Ac', 'Acme', 'Acme ', 'Acme C', 'Acme Corp']) {
      fireEvent.change(name, { target: { value } });
    }
    expect(
      (screen.getByLabelText(/slug/i, { selector: '#sp-slug' }) as HTMLInputElement).value
    ).toBe('acme-corp');
  });
});
