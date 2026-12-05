import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  IncidentCreationModalProvider,
  useCreateIncidentModal,
} from '@/contexts/IncidentCreationModalContext';

function Probe() {
  const { isOpen, openOptions } = useCreateIncidentModal();
  return <output>{isOpen ? JSON.stringify(openOptions) : 'closed'}</output>;
}

describe('IncidentCreationModalProvider deep link', () => {
  it('opens the modal from the /incidents/create redirect params and drops them', () => {
    window.history.replaceState(
      null,
      '',
      '/incidents?create=1&createTemplateId=t1&createServiceId=s1&page=2'
    );
    render(
      <IncidentCreationModalProvider>
        <Probe />
      </IncidentCreationModalProvider>
    );
    expect(JSON.parse(screen.getByRole('status').textContent || '{}')).toEqual({
      templateId: 't1',
      serviceId: 's1',
    });
    expect(window.location.search).toBe('?page=2');
  });

  it('stays closed without the create flag', () => {
    window.history.replaceState(null, '', '/incidents?serviceId=s1');
    render(
      <IncidentCreationModalProvider>
        <Probe />
      </IncidentCreationModalProvider>
    );
    expect(screen.getByRole('status').textContent).toBe('closed');
  });

  it('ignores ?create=1 on directory routes that own their own creation drawer', () => {
    window.history.replaceState(null, '', '/teams?create=1');
    render(
      <IncidentCreationModalProvider>
        <Probe />
      </IncidentCreationModalProvider>
    );
    expect(screen.getByRole('status').textContent).toBe('closed');
    expect(window.location.search).toBe('?create=1');
  });
});
