import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/page';
import { fetchWithTimeout } from '@/lib/client-timeout';

// The brand panel animation needs ResizeObserver/rAF; it is decoration, not under test.
vi.mock('@/components/auth/LoginAnimation', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ usePathname: () => '/forgot-password' }));
vi.mock('@/lib/client-timeout', () => ({
  fetchWithTimeout: vi.fn().mockRejectedValue(new Error('offline')),
}));
vi.mock('@/components/auth/useCapabilityToken', () => ({
  useCapabilityToken: () => ({ token: 'tok', ready: true, clearToken: vi.fn() }),
}));

describe('auth form error wiring', () => {
  it('forgot-password links the email input to the rendered error', async () => {
    render(<ForgotPasswordPage />);
    const input = screen.getByLabelText('Email address');
    expect(input).toHaveAttribute('aria-describedby', 'email-help');

    fireEvent.change(input, { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));

    const error = await screen.findByText(/Unable to submit the recovery request/);
    expect(error).toHaveAttribute('id', 'email-error');
    expect(input).toHaveAttribute('aria-describedby', 'email-error');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('forgot-password says why when local passwords are disabled', async () => {
    vi.mocked(fetchWithTimeout).mockResolvedValueOnce(
      Response.json({ message: 'Local password authentication is disabled.' }, { status: 403 })
    );
    render(<ForgotPasswordPage />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(
      await screen.findByText(/Local password authentication is disabled\. Sign in with single/)
    ).toBeInTheDocument();
  });

  it('reset-password submits with a timeout and links to the sign-in confirmation', async () => {
    vi.mocked(fetchWithTimeout).mockResolvedValueOnce(Response.json({}, { status: 200 }));
    render(<ResetPasswordPage />);
    for (const label of ['New password', 'Confirm password'])
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: 'Correct-Horse-Battery-9' },
      });
    fireEvent.submit(screen.getByLabelText('New password').closest('form')!);
    const link = await screen.findByRole('link', { name: /continue to sign in/i });
    expect(link).toHaveAttribute('href', '/login?password=1');
    expect(fetchWithTimeout).toHaveBeenCalledWith(
      '/api/auth/reset-password',
      expect.anything(),
      12_000
    );
  });

  it('reset-password links the confirm input to the mismatch message', () => {
    render(<ResetPasswordPage />);
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'one' } });
    const confirm = screen.getByLabelText('Confirm password');
    fireEvent.change(confirm, { target: { value: 'two' } });

    const message = screen.getByText('Passwords do not match');
    expect(confirm.getAttribute('aria-describedby')?.split(' ')).toContain(message.id);
    expect(confirm).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
});
