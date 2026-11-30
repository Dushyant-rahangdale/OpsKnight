import { describe, expect, it, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SendTestAlertPage from '@/app/(app)/events/test/page';

describe('Send a test event page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the HTTP status when a proxy returns a non-JSON error page', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('<html>502 Bad Gateway</html>', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SendTestAlertPage />);

    // No render-time dedup key (it would differ between SSR and hydration).
    expect((screen.getByLabelText('Deduplication key') as HTMLInputElement).value).toBe('');

    fireEvent.change(screen.getByLabelText(/Integration key/), { target: { value: 'k1' } });
    fireEvent.click(screen.getByRole('button', { name: /Send test event/ }));

    expect(await screen.findByText(/Rejected \(HTTP 502\)/)).toBeTruthy();
    expect(screen.queryByText(/Unexpected token/)).toBeNull();
    const sentKey = JSON.parse(fetchMock.mock.calls[0][1].body).dedup_key;
    expect(sentKey).toMatch(/^test_alert_\d+$/);
    await waitFor(() =>
      expect((screen.getByLabelText('Deduplication key') as HTMLInputElement).value).toBe(sentKey)
    );
  });
});
