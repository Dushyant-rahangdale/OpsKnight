import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import IncidentShortcuts from '@/components/incident/IncidentShortcuts';

it('does not acknowledge when "a" is typed into an open assignee picker', () => {
  const acknowledge = vi.fn();
  render(<IncidentShortcuts summary="" />);
  const button = document.createElement('button');
  button.dataset.incidentAction = 'acknowledge';
  button.addEventListener('click', acknowledge);
  // jsdom has no layout; press() skips controls with no offsetParent.
  Object.defineProperty(button, 'offsetParent', { get: () => document.body });
  document.body.appendChild(button);
  const picker = document.createElement('div');
  picker.setAttribute('data-radix-popper-content-wrapper', '');
  picker.innerHTML = '<div role="listbox" tabindex="0"></div>';
  document.body.appendChild(picker);

  fireEvent.keyDown(picker.firstElementChild!, { key: 'a' });
  expect(acknowledge).not.toHaveBeenCalled();

  fireEvent.keyDown(document.body, { key: 'a' });
  expect(acknowledge).toHaveBeenCalledTimes(1);
});
