import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ install: vi.fn(), orgWide: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { slackIntegration: { findFirst: h.orgWide } } }));
vi.mock('@/lib/slack', () => ({ getSlackInstall: h.install }));

import { slackWorkspaceMatches } from '@/lib/slack/workspace-match';

beforeEach(() => {
  vi.clearAllMocks();
  h.orgWide.mockResolvedValue(null);
});

describe('an incident that records no Slack workspace of its own', () => {
  it('belongs to the workspace of the install that delivers for its service (default integration)', async () => {
    h.install.mockResolvedValue({ workspaceId: 'T1' });
    await expect(
      slackWorkspaceMatches({
        teamId: 'T1',
        enterpriseId: null,
        incidentWorkspaceId: null,
        serviceId: 'svc-1',
      })
    ).resolves.toBe(true);
    expect(h.install).toHaveBeenCalledWith('svc-1');
  });

  it('still rejects a click from another workspace', async () => {
    h.install.mockResolvedValue({ workspaceId: 'T1' });
    await expect(
      slackWorkspaceMatches({
        teamId: 'T2',
        enterpriseId: null,
        incidentWorkspaceId: undefined,
        serviceId: 'svc-1',
      })
    ).resolves.toBe(false);
  });

  it('rejects when no install knows a workspace (environment token only) or no service is given', async () => {
    h.install.mockResolvedValue({ workspaceId: null });
    await expect(
      slackWorkspaceMatches({
        teamId: 'T1',
        enterpriseId: null,
        incidentWorkspaceId: null,
        serviceId: 'svc-1',
      })
    ).resolves.toBe(false);
    await expect(
      slackWorkspaceMatches({ teamId: 'T1', enterpriseId: null, incidentWorkspaceId: null })
    ).resolves.toBe(false);
  });

  it('does not look the install up when the incident already has a workspace', async () => {
    await expect(
      slackWorkspaceMatches({
        teamId: 'T1',
        enterpriseId: null,
        incidentWorkspaceId: 'T1',
        serviceId: 'svc-1',
      })
    ).resolves.toBe(true);
    expect(h.install).not.toHaveBeenCalled();
  });
});
