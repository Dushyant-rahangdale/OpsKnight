import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ServiceSettingsNav } from '@/components/service/settings/ServiceSettingsNav';
import { parseServiceSettingsSection } from '@/components/service/settings/sections';

describe('ServiceSettingsNav', () => {
  it('renders status badges and attention markers cleanly', () => {
    render(
      <ServiceSettingsNav
        serviceId="svc-1"
        active="general"
        attention={{ escalation: 'No escalation policy attached' }}
        statuses={{
          integrations: { label: '2', tone: 'positive' },
          notifications: { label: '2 on', tone: 'positive' },
          jira: { label: 'Linked', tone: 'positive' },
        }}
      />
    );

    expect(screen.getByText('Set up')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('2 on')).toBeInTheDocument();
    expect(screen.getByText('Linked')).toBeInTheDocument();
  });

  it('filters settings sections live and resets cleanly on Escape', () => {
    render(<ServiceSettingsNav serviceId="svc-1" active="general" />);

    const input = screen.getByRole('searchbox', { name: 'Filter service settings' });
    fireEvent.change(input, { target: { value: 'Jira' } });

    expect(screen.getByRole('link', { name: /Jira/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Danger zone/i })).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    expect(screen.getByRole('link', { name: /Danger zone/i })).toBeInTheDocument();
  });

  it('normalizes legacy access section query links cleanly to general', () => {
    expect(parseServiceSettingsSection('access')).toBe('general');
    expect(parseServiceSettingsSection('webhooks')).toBe('webhooks');
    expect(parseServiceSettingsSection(undefined)).toBe('general');
  });
});
