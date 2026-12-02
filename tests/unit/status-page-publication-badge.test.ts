import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: {} }));

import { publicationBadge } from '@/lib/status-pages/publish-configuration';

describe('status page admin badge', () => {
  it('says Published only while the page is being served', () => {
    expect(publicationBadge('LIVE')).toEqual({ state: 'connected', label: 'Published' });
    expect(publicationBadge('FAILED')).toEqual({ state: 'error', label: 'Publish failed' });
    expect(publicationBadge('PUBLISHING').label).toBe('Publishing');
    expect(publicationBadge('DISABLED').label).toBe('Draft');
  });
});
