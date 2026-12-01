import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ServiceResponsePolicyHub from '@/components/service/ServiceResponsePolicyHub';

vi.mock('@/app/(app)/settings/incident-sla/actions', () => ({
  saveIncidentSlaPolicyAction: vi.fn(),
  saveScopedClassificationPolicyAction: vi.fn(),
  saveWorkspaceClassificationPolicyAction: vi.fn(),
  saveSupportHoursPolicyAction: vi.fn(),
}));

describe('ServiceResponsePolicyHub', () => {
  const mockSlaPolicy = {
    version: 1,
    inheritWorkspace: true,
    baseAckTargetMs: null,
    baseResolveTargetMs: null,
    rules: [],
  };

  const mockWorkspaceSla = {
    version: 3,
    inheritWorkspace: false,
    baseAckTargetMs: 15 * 60000,
    baseResolveTargetMs: 120 * 60000,
    rules: [],
  };

  const mockClassification = {
    version: 1,
    derivePriorityFromUrgency: false,
    priorityFallbackMode: 'INHERIT' as const,
    rules: [
      { matchValue: 'critical' as const, priority: null, urgency: 'HIGH' as const },
      { matchValue: 'error' as const, priority: null, urgency: 'MEDIUM' as const },
      { matchValue: 'warning' as const, priority: null, urgency: 'MEDIUM' as const },
      { matchValue: 'info' as const, priority: null, urgency: 'LOW' as const },
    ],
  };

  const mockSupportHours = {
    version: 1,
    timezone: 'UTC',
    mode: 'ALWAYS' as const,
    windows: [],
    exceptions: [],
  };

  it('renders the SLA, classification and support-hours sections together with their status', () => {
    render(
      <ServiceResponsePolicyHub
        serviceId="svc-123"
        incidentSlaPolicy={mockSlaPolicy}
        workspaceIncidentSlaPolicy={mockWorkspaceSla}
        incidentClassificationPolicy={mockClassification}
        responseSupportHoursPolicy={mockSupportHours}
        canManage={true}
        canManageSla={true}
      />
    );

    expect(screen.getByRole('heading', { name: 'Incident response SLA' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Alert classification' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Support hours' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    expect(screen.getByText('Workspace SLA')).toBeInTheDocument();
    expect(screen.getAllByText('24×7 coverage').length).toBeGreaterThan(0);
    expect(screen.getByRole('radio', { name: /24×7 coverage/i })).toBeChecked();
  });

  it('keeps unsaved edits in one section while another is edited', () => {
    render(
      <ServiceResponsePolicyHub
        serviceId="svc-123"
        incidentSlaPolicy={mockSlaPolicy}
        workspaceIncidentSlaPolicy={mockWorkspaceSla}
        incidentClassificationPolicy={mockClassification}
        responseSupportHoursPolicy={mockSupportHours}
        canManage={true}
        canManageSla={true}
      />
    );

    const inherit = screen.getByRole('checkbox', { name: /inherit workspace defaults/i });
    fireEvent.click(inherit);
    expect(inherit).not.toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: /custom schedule/i }));
    expect(screen.getByRole('heading', { name: 'Weekly hours' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /inherit workspace defaults/i })).not.toBeChecked();
    expect(screen.getByRole('heading', { name: 'Priority overrides' })).toBeInTheDocument();
    expect(screen.getByText(/urgency fallback/i, { selector: 'h3' })).toBeInTheDocument();
  });

  it('leaves SLA targets read-only for a team operator who may still manage the other policies', () => {
    render(
      <ServiceResponsePolicyHub
        serviceId="svc-123"
        incidentSlaPolicy={mockSlaPolicy}
        workspaceIncidentSlaPolicy={mockWorkspaceSla}
        incidentClassificationPolicy={mockClassification}
        responseSupportHoursPolicy={mockSupportHours}
        canManage={true}
        canManageSla={false}
      />
    );

    expect(screen.getByRole('checkbox', { name: /inherit workspace defaults/i })).toBeDisabled();
  });
});
