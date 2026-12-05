import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ServiceOverview, type ServiceOverviewProps } from '@/components/service/ServiceOverview';

function baseProps(overrides: Partial<ServiceOverviewProps> = {}): ServiceOverviewProps {
  return {
    serviceName: 'Payments Gateway',
    canManage: true,
    setup: [
      {
        id: 'escalation',
        label: 'Escalation policy attached',
        description: 'Attach policy',
        done: true,
        href: '/services/svc-1?tab=settings&section=escalation',
      },
      {
        id: 'integrations',
        label: 'Alert source connected',
        description: 'Connect alert source',
        done: false,
        href: '/services/svc-1?tab=settings&section=integrations',
      },
    ],
    incidents: [],
    activeIncidentCount: 0,
    incidentsHref: '/services/svc-1?tab=incidents',
    escalationHref: '/services/svc-1?tab=settings&section=escalation',
    policy: {
      href: '/policies/pol-1',
      name: 'Primary SRE Policy',
      liveResponders: [{ id: 'usr-1', name: 'Alice Chen' }],
      steps: [
        { id: 'step-1', target: 'Primary On-Call', kind: 'on-call schedule', delayMinutes: 0 },
        { id: 'step-2', target: 'SRE Leads', kind: 'team', delayMinutes: 5 },
      ],
    },
    about: [
      { label: 'Tier', value: 'Gold' },
      { label: 'Ack target', value: '15 min' },
    ],
    ...overrides,
  };
}

describe('ServiceOverview', () => {
  it('prioritizes setup checklist on mobile only when there are zero active incidents and setup is incomplete', () => {
    const { container, rerender } = render(<ServiceOverview {...baseProps()} />);

    const asideClear = container.querySelector('aside');
    expect(asideClear?.className).toContain('order-1');

    rerender(
      <ServiceOverview
        {...baseProps({
          activeIncidentCount: 2,
          incidents: [
            {
              id: 'inc-1',
              title: '5xx spike in eu-west',
              status: 'OPEN',
              urgency: 'HIGH',
              openedLabel: '5m ago',
              assignee: { id: 'usr-1', name: 'Alice Chen' },
            },
          ],
          incidentSummary: { highCount: 2, mediumCount: 0, lowCount: 0 },
        })}
      />
    );

    const asideBurning = container.querySelector('aside');
    expect(asideBurning?.className).toContain('order-2');
    expect(asideBurning?.className).not.toContain('order-1');
    expect(screen.getByText('5xx spike in eu-west')).toBeInTheDocument();
    expect(screen.getByText('2 High')).toBeInTheDocument();
  });

  it('renders readiness strip wiring telemetry, maintenance safeguards, and SLO budget meter', () => {
    render(
      <ServiceOverview
        {...baseProps({
          wiring: {
            integrations: {
              totalCount: 2,
              activeCount: 2,
              items: [
                { id: 'int-1', name: 'GitHub', typeLabel: 'GitHub', enabled: true },
                { id: 'int-2', name: 'Events', typeLabel: 'Events API v2', enabled: true },
              ],
              href: '/services/svc-1?tab=settings&section=integrations',
            },
            notifications: {
              channelCount: 2,
              slackCount: 1,
              teamsCount: 0,
              webhookCount: 1,
              jiraConnected: false,
              href: '/services/svc-1?tab=settings&section=notifications',
            },
            safeguards: {
              runbookCount: 3,
              canReadRunbooks: true,
              runbooksHref: '/services/svc-1?tab=runbooks',
              supportHoursDefined: true,
              supportHoursHref: '/services/svc-1?tab=settings&section=response',
              maintenance: null,
              maintenanceHref: '/services/svc-1?tab=maintenance',
              autoWarRoom: false,
              ackTimeoutMinutes: null,
              autoResolveAfterMinutes: null,
            },
          },
          objectives: {
            manageHref: '/settings/service-objectives',
            items: [
              {
                id: 'obj-1',
                name: 'API Availability',
                targetLabel: '>= 99.9%',
                windowLabel: '30d rolling',
                currentLabel: '99.95%',
                healthLabel: 'Meeting',
                healthTone: 'ok',
                budgetRemainingPct: 50,
              },
            ],
          },
          serviceMeta: {
            serviceId: 'svc-1',
            team: { id: 'team-1', name: 'Platform Core' },
            visibilityLabel: 'Public (workspace)',
            settingsHref: '/services/svc-1?tab=settings&section=general',
          },
        })}
      />
    );

    expect(screen.getByText('2 active sources')).toBeInTheDocument();
    expect(screen.getByText('2 channels active')).toBeInTheDocument();
    expect(screen.getByText('3 runbook rules')).toBeInTheDocument();
    expect(screen.getByText('50% error budget remaining')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Platform Core' })).toHaveAttribute(
      'href',
      '/teams/team-1'
    );
    expect(screen.getByRole('button', { name: 'Copy service ID' })).toBeInTheDocument();
  });

  it('shows compact completed readiness summary when every setup step is complete', () => {
    render(
      <ServiceOverview
        {...baseProps({
          setup: [
            {
              id: 'escalation',
              label: 'Escalation policy attached',
              description: 'Attach policy',
              done: true,
              href: '/services/svc-1?tab=settings&section=escalation',
            },
          ],
        })}
      />
    );

    expect(screen.getByText('100% ready')).toBeInTheDocument();
    expect(screen.getByText('All 1 operational checks are configured.')).toBeInTheDocument();
  });

  it('renders upstream, downstream, business capabilities, and recent deploys when populated', () => {
    render(
      <ServiceOverview
        {...baseProps({
          dependencies: {
            graphHref: '/services/graph?focus=svc:svc-1',
            upstream: [
              {
                id: 'db-1',
                name: 'Primary Postgres',
                status: 'OPERATIONAL',
                dependencyType: 'HARD',
              },
            ],
            downstream: [
              { id: 'web-1', name: 'Checkout Web', status: 'DEGRADED', dependencyType: 'SOFT' },
            ],
            businessServices: [
              { id: 'bs-1', name: 'Storefront Checkout', critical: true, criticality: 'HIGH' },
            ],
          },
          changes: {
            href: '/changes?serviceId=svc-1',
            items: [
              {
                id: 'chg-1',
                kind: 'DEPLOYMENT',
                summary: 'Rollout payment-router v2.14.0',
                version: 'v2.14.0',
                source: 'GitHub Actions',
                occurredLabel: '12m ago',
                canOpen: true,
              },
            ],
          },
        })}
      />
    );

    expect(screen.getByText('Primary Postgres')).toBeInTheDocument();
    expect(screen.getByText('Checkout Web')).toBeInTheDocument();
    expect(screen.getByText('Storefront Checkout')).toBeInTheDocument();
    expect(screen.getByText('Rollout payment-router v2.14.0')).toBeInTheDocument();
    expect(screen.getByText('v2.14.0')).toBeInTheDocument();
  });
});
