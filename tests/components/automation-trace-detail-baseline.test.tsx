import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TraceDetail } from '@/components/automation/TraceDetail';

describe('TraceDetail baseline', () => {
  it('labels the no-automation baseline as such, not as current behavior', () => {
    render(
      <TraceDetail
        detail={{
          actual: { priority: 'P3', route: 'SERVICE_DEFAULT' },
          result: { outcome: { type: 'ESCALATION_POLICY' } },
          policyName: 'Payments',
        }}
      />
    );
    expect(screen.getByText('Without automation')).toBeInTheDocument();
    expect(screen.queryByText('Current behavior')).toBeNull();
  });
});
