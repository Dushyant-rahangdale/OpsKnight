import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import GlobalKeyboardHandler, { isTypingTarget } from '@/components/GlobalKeyboardHandler';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/contexts/IncidentCreationModalContext', () => ({
  useCreateIncidentModal: () => ({ openCreateIncident: vi.fn() }),
}));

const input = (type: string) => Object.assign(document.createElement('input'), { type });

describe('GlobalKeyboardHandler', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('treats text fields as typing targets but not checkboxes or radios', () => {
    expect(isTypingTarget(input('text'))).toBe(true);
    expect(isTypingTarget(input('search'))).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(input('checkbox'))).toBe(false);
    expect(isTypingTarget(input('radio'))).toBe(false);
  });

  it('opens the shortcuts help from a focused row checkbox', () => {
    const onShortcutsToggle = vi.fn();
    render(<GlobalKeyboardHandler onShortcutsToggle={onShortcutsToggle} />);
    const checkbox = input('checkbox');
    document.body.appendChild(checkbox);

    fireEvent.keyDown(checkbox, { key: '?' });

    expect(onShortcutsToggle).toHaveBeenCalledTimes(1);
  });

  it('leaves Shift+Cmd+C to the browser', () => {
    const listener = vi.fn();
    window.addEventListener('openQuickCreate', listener);
    render(<GlobalKeyboardHandler onShortcutsToggle={vi.fn()} />);

    fireEvent.keyDown(document.body, { key: 'C', metaKey: true, shiftKey: true });
    expect(listener).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'c' });
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener('openQuickCreate', listener);
  });
});
