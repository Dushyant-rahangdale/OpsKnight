import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AutomationRuleTabs } from '@/components/service/automation-rule/AutomationRuleTabs';

vi.mock('next/navigation', () => ({
  usePathname: () => '/services/svc-1/automations/rule-1',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function selectTab(pattern: RegExp) {
  const tab = screen.getByRole('tab', { name: pattern });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

describe('AutomationRuleTabs', () => {
  it('renders unified option bar tabs and switches cleanly between panels', () => {
    render(
      <AutomationRuleTabs
        readinessBlockedCount={2}
        readinessWarningCount={1}
        versionLabel="v2"
        executionsCount={5}
        runContent={<div>Run Panel Content</div>}
        readinessContent={<div>Readiness Panel Content</div>}
        configContent={<div>Config Panel Content</div>}
        historyContent={<div>History Panel Content</div>}
      />
    );

    expect(screen.getByText('Run Panel Content')).toBeVisible();
    expect(screen.getByRole('tab', { name: /Readiness & policy/i })).toHaveTextContent('2');
    expect(screen.getByRole('tab', { name: /Configuration/i })).toHaveTextContent('v2');
    expect(screen.getByRole('tab', { name: /History & audit/i })).toHaveTextContent('5');

    selectTab(/Configuration/i);
    expect(screen.getByText('Config Panel Content')).toBeVisible();
    expect(window.location.search).toBe('?tab=config');

    selectTab(/History & audit/i);
    expect(screen.getByText('History Panel Content')).toBeVisible();
    expect(window.location.search).toBe('?tab=history');
  });
});
