import { describe, expect, it } from 'vitest';
import {
  analyticsFiltersFromSearch,
  describeSquireContext,
  incidentIdFromPath,
  pageContextFromPath,
} from '@/components/squire/page-context';
import { squireRequestSchema } from '@/lib/intelligence/squire/contract';
import { turnContextSchema } from '@/lib/intelligence/conversations/contract';

describe('Squire page context from the URL', () => {
  it.each([
    ['/services/svc_1', { kind: 'service', id: 'svc_1' }],
    ['/m/services/svc_1/automation', { kind: 'service', id: 'svc_1' }],
    ['/teams/t1', { kind: 'team', id: 't1' }],
    ['/schedules/s1', { kind: 'schedule', id: 's1' }],
    ['/m/schedules/s1', { kind: 'schedule', id: 's1' }],
    ['/runbooks/rb1', { kind: 'runbook', id: 'rb1' }],
    ['/runbooks/rb1/compare', { kind: 'runbook', id: 'rb1' }],
    ['/alerts/a1', { kind: 'alert', id: 'a1' }],
    ['/changes/c1', { kind: 'change', id: 'c1' }],
    ['/postmortems/inc1', { kind: 'postmortem', id: 'inc1' }],
    ['/m/postmortems/pm1', { kind: 'postmortem', id: 'pm1' }],
    ['/policies/p1', { kind: 'escalation_policy', id: 'p1' }],
    ['/m/policies/p1', { kind: 'escalation_policy', id: 'p1' }],
    ['/settings/status-pages/sp1', { kind: 'status_page', id: 'sp1' }],
    ['/services/business/bs_1', { kind: 'business_service', id: 'bs_1' }],
    ['/services/business/bs_1/settings', { kind: 'business_service', id: 'bs_1' }],
    ['/reports', { kind: 'analytics', id: 'overview' }],
    ['/reports/dashboards', { kind: 'analytics', id: 'dashboards' }],
    ['/reports/business-impact', { kind: 'analytics', id: 'business-impact' }],
    ['/reports/schedules', { kind: 'analytics', id: 'schedules' }],
    ['/reports/dashboards/cmx123', { kind: 'dashboard', id: 'cmx123' }],
    ['/reports/dashboards/cmx123/print', { kind: 'dashboard', id: 'cmx123' }],
    [
      '/reports/dashboards/templates/executive-overview',
      { kind: 'dashboard', id: 'template:executive-overview' },
    ],
  ])('%s', (path, expected) => {
    expect(pageContextFromPath(path)).toEqual(expected);
    // Every kind the browser sends is accepted by the request contract.
    expect(squireRequestSchema.safeParse({ message: 'hi', pageContext: expected }).success).toBe(
      true
    );
  });

  it.each([
    '/services',
    '/services/new',
    '/services/business',
    '/services/business/new',
    '/services/business/setup',
    '/services/business/templates',
    '/services/graph',
    '/runbooks/agents',
    '/runbooks/executions/x',
    '/runbooks/health',
    '/postmortems/create',
    '/policies/create',
    '/m/settings/status-pages/sp1',
    '/',
    '/settings/x',
  ])('ignores %s', path => expect(pageContextFromPath(path)).toBeUndefined());

  it('reads the incident from desktop and mobile incident pages', () => {
    expect(incidentIdFromPath('/incidents/inc_1/overview')).toBe('inc_1');
    expect(incidentIdFromPath('/m/incidents/inc_1')).toBe('inc_1');
    expect(incidentIdFromPath('/incidents/new')).toBeUndefined();
    expect(incidentIdFromPath('/m/incidents/create')).toBeUndefined();
    expect(incidentIdFromPath('/services/x')).toBeUndefined();
  });

  it('sends the Analytics filters on screen without UI flags', () => {
    expect(analyticsFiltersFromSearch('?range=7d&team=t1&edit=1&present=1')).toBe(
      'range=7d&team=t1'
    );
    expect(analyticsFiltersFromSearch('?edit=1')).toBeUndefined();
    expect(analyticsFiltersFromSearch(`?team=${'x'.repeat(3_000)}`)).toBeUndefined();
    expect(
      squireRequestSchema.safeParse({
        message: 'hi',
        pageContext: { kind: 'dashboard', id: 'cmx1', filters: 'range=7d' },
      }).success
    ).toBe(true);
    expect(describeSquireContext('/reports').label).toBe('Discussing the Analytics on screen');
    expect(describeSquireContext('/reports/dashboards/cmx1').label).toBe(
      'Discussing this dashboard'
    );
  });

  it('saves an Analytics turn with where it was asked, never the on-screen filters', () => {
    // The saved record is strict: turn-record.ts keeps only kind and id (filters made every save fail).
    expect(
      turnContextSchema.safeParse({ kind: 'dashboard', id: 'template:executive-overview' }).success
    ).toBe(true);
    expect(
      turnContextSchema.safeParse({ kind: 'analytics', id: 'overview', filters: 'range=7d' })
        .success
    ).toBe(false);
  });

  it('words multi-word kinds in the context chip', () => {
    expect(describeSquireContext('/policies/p1').label).toBe('Discussing this escalation policy');
    expect(describeSquireContext('/settings/status-pages/sp1').label).toBe(
      'Discussing this status page'
    );
    expect(describeSquireContext('/services/business/bs1').label).toBe(
      'Discussing this business service'
    );
  });
});
