import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const snapshotByRoute = vi.hoisted(() => vi.fn());
vi.mock('@/lib/status-pages/snapshot', () => ({ getStatusPageSnapshotByRoute: snapshotByRoute }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/components/status-page/StatusPageSnapshotView', () => ({ default: () => null }));

import { renderPublicStatusPage } from '@/app/(public)/status/page';

describe('public status page unavailable state', () => {
  it('reloads itself while the projection is being refreshed', async () => {
    snapshotByRoute.mockResolvedValue({
      pageId: 'sp_1',
      snapshot: null,
      servingState: 'FAIL_CLOSED',
    });
    render(await renderPublicStatusPage('acme'));
    expect(document.querySelector('meta[http-equiv="refresh"]')?.getAttribute('content')).toBe(
      '30'
    );
  });

  it('does not reload a disabled page', async () => {
    snapshotByRoute.mockResolvedValue({ pageId: 'sp_1', snapshot: null, servingState: 'DISABLED' });
    render(await renderPublicStatusPage('acme'));
    expect(document.querySelector('meta[http-equiv="refresh"]')).toBeNull();
  });
});
