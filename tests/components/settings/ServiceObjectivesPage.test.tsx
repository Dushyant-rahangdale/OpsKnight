import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { getRoleCapabilities } from '@/lib/authorization';
import { SETTINGS_NAV_ITEMS, SETTINGS_NAV_SECTIONS } from '@/components/settings/navConfig';
import ServiceObjectivesPage from '@/app/(app)/settings/service-objectives/page';
const mocks = vi.hoisted(() => ({ actor: vi.fn(), list: vi.fn(), count: vi.fn() }));
vi.mock('@/lib/rbac', () => ({ getCurrentAuthorizationActor: mocks.actor }));
vi.mock('@/lib/prisma', () => ({
  default: { serviceObjective: { findMany: mocks.list, count: mocks.count } },
}));
vi.mock('@/components/settings/ServiceObjectiveForm', () => ({
  ServiceObjectiveForm: ({ archive }: { archive?: boolean }) => (
    <div>{archive ? 'Archive objective' : 'Objective mutation form'}</div>
  ),
}));
beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({ id: 'admin', role: 'ADMIN', status: 'ACTIVE', teamIds: [] });
  mocks.list.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
});
describe('Service objectives management', () => {
  it('makes the supported management page discoverable in settings navigation', () => {
    expect(SETTINGS_NAV_ITEMS.find(item => item.id === 'service-objectives')?.href).toBe(
      '/settings/service-objectives'
    );
    expect(
      SETTINGS_NAV_SECTIONS.flatMap(section => section.items).filter(
        item => item.id === 'service-objectives'
      )
    ).toHaveLength(1);
  });
  it('offers administrators creation and explains measurement limits', async () => {
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('heading', { name: 'Service objectives' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Create New Objective/ }));
    expect(screen.getByText('Objective mutation form')).toBeInTheDocument();
    expect(screen.getByText(/Availability measures uptime/)).toBeInTheDocument();
    expect(screen.getByText(/No measurement is not compliance/)).toBeInTheDocument();
  });
  it('offers creation to a user whose admin rights come from a grant or custom role', async () => {
    mocks.actor.mockResolvedValue({
      id: 'granted',
      role: 'USER',
      status: 'ACTIVE',
      teamIds: [],
      capabilities: new Set(getRoleCapabilities('ADMIN')),
    });
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: /Create New Objective/ })).toBeInTheDocument();
  });
  it('does not offer mutations to scoped users and bounds the service-filtered query', async () => {
    mocks.actor.mockResolvedValue({
      id: 'member',
      role: 'USER',
      status: 'ACTIVE',
      teamIds: ['team'],
    });
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole('button', { name: /Create New Objective/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Objective mutation form')).not.toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 26,
        where: expect.objectContaining({
          activeTo: null,
          serviceId: { not: null },
          service: expect.any(Object),
        }),
      })
    );
  });
  it('keeps unsupported legacy measurements readable and archivable without offering invalid edits', async () => {
    mocks.list.mockResolvedValue([
      {
        id: 'legacy',
        lineageId: 'legacy',
        version: 1,
        name: 'Legacy latency',
        service: null,
        metricType: 'LATENCY_P99',
        target: 250,
        comparator: 'LESS_THAN_OR_EQUAL',
        windowType: 'SEVEN_DAYS',
        description: null,
        windowValue: null,
      },
    ]);
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getAllByText('Legacy latency').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Edit objective/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('Archive objective').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/legacy target; evaluation unavailable/).length).toBeGreaterThan(0);
  });
  it('shows status and error budget from the latest snapshot for global metric readers', async () => {
    mocks.list.mockResolvedValue([
      {
        id: 'up',
        lineageId: 'up',
        version: 2,
        name: 'Checkout uptime',
        service: { name: 'Checkout' },
        metricType: 'UPTIME',
        target: 99,
        comparator: 'GREATER_THAN_OR_EQUAL',
        windowType: 'ROLLING_DAYS',
        windowValue: 14,
        description: 'Customer checkout path',
        snapshots: [
          { value: 99.1, breached: false, dataState: 'AVAILABLE', periodEnd: new Date() },
        ],
      },
    ]);
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({}) }));
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({ snapshots: expect.objectContaining({ take: 1 }) }),
      })
    );
    expect(screen.getAllByText('At risk').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rolling 14 days').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('meter', { name: 'Error budget remaining' })[0]).toHaveAttribute(
      'aria-valuenow',
      '10'
    );
  });
  it('counts every objective and links back to the first page from later pages', async () => {
    mocks.count.mockResolvedValue(60);
    mocks.list.mockResolvedValue(
      Array.from({ length: 26 }, (_, i) => ({
        id: `obj-${String(i).padStart(2, '0')}`,
        lineageId: `obj-${i}`,
        version: 1,
        name: `Objective ${i}`,
        service: { name: 'Checkout' },
        metricType: 'UPTIME',
        target: 99,
        comparator: 'GREATER_THAN_OR_EQUAL',
        windowType: 'SEVEN_DAYS',
        windowValue: null,
        description: null,
        snapshots: [],
      }))
    );
    render(await ServiceObjectivesPage({ searchParams: Promise.resolve({ after: 'obj-prev' }) }));
    expect(screen.getByText('60 objectives')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'First objectives' })).toHaveAttribute(
      'href',
      '/settings/service-objectives'
    );
    expect(screen.getByRole('link', { name: 'Next objectives' })).toHaveAttribute(
      'href',
      '/settings/service-objectives?after=obj-24'
    );
  });
  it('requires authentication before querying objective definitions', async () => {
    mocks.actor.mockRejectedValue(new Error('Authentication required'));
    await expect(ServiceObjectivesPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'Authentication required'
    );
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
