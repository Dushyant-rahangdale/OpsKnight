import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/components/auth/AuthBrand', () => ({ default: () => null }));

import RecoveryHeader from '@/components/auth/RecoveryHeader';

const header = () =>
  render(<RecoveryHeader accountName="Custodian" expiresAtIso="2026-12-01T15:30:00.000Z" />);

describe('recovery console header', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    replace.mockReset();
  });

  it('shows the expiry in a fixed zone so server and browser render the same text', () => {
    header();
    expect(screen.getByText('Expires at 3:30 PM UTC')).toBeInTheDocument();
  });

  it('stays on the console and says so when sign-out fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    header();
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-out did not complete');
    expect(replace).not.toHaveBeenCalled();
  });

  it('leaves the console once sign-out succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ success: true })));
    header();
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login/emergency'));
  });
});
