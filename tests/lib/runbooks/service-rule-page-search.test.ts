import { describe, expect, it, vi } from 'vitest';
import { getServiceRulePage } from '@/lib/runbooks/service-rule-page';

describe('getServiceRulePage search filter', () => {
  it('searches rule name, runbook name/description, target agent name/hostname, and pool name', async () => {
    const count = vi.fn().mockResolvedValue(1);
    const findMany = vi.fn().mockResolvedValue([]);
    const db = { serviceAutomationRule: { count, findMany } };

    await getServiceRulePage(
      'svc-1',
      undefined,
      db as unknown as Parameters<typeof getServiceRulePage>[2],
      { search: 'prod-agent' }
    );

    const call = findMany.mock.calls[0]?.[0];
    expect(call?.where?.AND).toEqual([
      {
        OR: [
          { name: { contains: 'prod-agent', mode: 'insensitive' } },
          { runbook: { name: { contains: 'prod-agent', mode: 'insensitive' } } },
          { runbook: { description: { contains: 'prod-agent', mode: 'insensitive' } } },
          { defaultAgent: { name: { contains: 'prod-agent', mode: 'insensitive' } } },
          { defaultAgent: { hostname: { contains: 'prod-agent', mode: 'insensitive' } } },
          { defaultAgentPool: { name: { contains: 'prod-agent', mode: 'insensitive' } } },
        ],
      },
    ]);
  });
});
