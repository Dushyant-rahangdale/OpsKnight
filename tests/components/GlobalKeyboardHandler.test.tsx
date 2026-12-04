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

  it('leaves Cmd+C, Ctrl+C and Shift+Cmd+C to the browser', () => {
    const listener = vi.fn();
    window.addEventListener('openQuickCreate', listener);
    render(<GlobalKeyboardHandler onShortcutsToggle={vi.fn()} />);

    fireEvent.keyDown(document.body, { key: 'c', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'C', metaKey: true, shiftKey: true });
    expect(listener).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'c' });
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener('openQuickCreate', listener);
  });

  it('leaves keys to pickers, menus and popovers even before their input has focus', () => {
    const listener = vi.fn();
    window.addEventListener('openQuickCreate', listener);
    render(<GlobalKeyboardHandler onShortcutsToggle={vi.fn()} />);
    for (const html of [
      '<div role="listbox"><div role="option" tabindex="0">Payments</div></div>',
      '<div data-radix-popper-content-wrapper><div tabindex="0">Follow a service</div></div>',
      '<button role="combobox" aria-expanded="true">Assignee</button>',
    ]) {
      document.body.innerHTML = html;
      const el = document.body.querySelector<HTMLElement>('[tabindex], button')!;
      fireEvent.keyDown(el, { key: 'c' });
    }
    // Focus is in a search field while the key event targets the body.
    document.body.innerHTML = '<input type="search" />';
    document.querySelector('input')!.focus();
    fireEvent.keyDown(document.body, { key: 'c' });
    fireEvent.keyDown(document.body, { key: 'c', isComposing: true });

    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener('openQuickCreate', listener);
  });

  it('runs shortcuts again once a picker has closed with focus on its trigger', () => {
    const listener = vi.fn();
    window.addEventListener('openQuickCreate', listener);
    render(<GlobalKeyboardHandler onShortcutsToggle={vi.fn()} />);
    document.body.innerHTML = '<button role="combobox" aria-expanded="false">Assignee</button>';
    const trigger = document.querySelector('button')!;
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'c' });
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener('openQuickCreate', listener);
  });
});
