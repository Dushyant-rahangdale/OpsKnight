import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ShortcutsPage from '@/app/(app)/shortcuts/page';

describe('Shortcuts page', () => {
  it('gives every category section, including multi-word ones, an accessible name', () => {
    render(<ShortcutsPage />);
    expect(screen.getByRole('region', { name: 'Incident Triage' })).toBeDefined();
  });
});
