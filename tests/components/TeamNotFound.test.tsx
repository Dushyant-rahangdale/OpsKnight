import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TeamNotFound from '@/app/(app)/teams/[id]/not-found';

describe('team not found', () => {
  it('explains a deleted team and links back to the team list', () => {
    render(<TeamNotFound />);
    expect(screen.getByText('Team not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to teams' }).getAttribute('href')).toBe('/teams');
  });
});
