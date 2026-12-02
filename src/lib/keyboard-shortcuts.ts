export type KeyboardShortcutCategory = 'Incident Triage' | 'Navigation' | 'Actions';

export type KeyboardShortcutDefinition = {
  id: string;
  keys: string[];
  description: string;
  category: KeyboardShortcutCategory;
  scope: 'global' | 'incidents' | 'incident';
  runtimeOwner:
    | 'GlobalKeyboardHandler'
    | 'SidebarSearch'
    | 'IncidentsListTable'
    | 'SquireLauncher'
    | 'InsightsInspectorHost'
    | 'IncidentShortcuts';
};

export const GLOBAL_NAVIGATION_SHORTCUTS = [
  { key: 'd', href: '/', description: 'Go to Dashboard' },
  { key: 'i', href: '/incidents', description: 'Go to Incidents' },
  { key: 's', href: '/services', description: 'Go to Services' },
  { key: 't', href: '/teams', description: 'Go to Teams' },
  { key: 'u', href: '/users', description: 'Go to Users' },
  { key: 'c', href: '/schedules', description: 'Go to Schedules' },
  { key: 'p', href: '/policies', description: 'Go to Policies' },
  { key: 'a', href: '/reports', description: 'Go to Analytics' },
] as const;

export const KEYBOARD_SHORTCUTS: KeyboardShortcutDefinition[] = [
  {
    id: 'squire-toggle',
    keys: ['⌘/Ctrl', 'J'],
    description: 'Open or close Squire',
    category: 'Actions',
    scope: 'global',
    runtimeOwner: 'SquireLauncher',
  },
  ...GLOBAL_NAVIGATION_SHORTCUTS.map(item => ({
    id: `navigate-${item.key}`,
    keys: ['G', item.key.toUpperCase()],
    description: item.description,
    category: 'Navigation' as const,
    scope: 'global' as const,
    runtimeOwner: 'GlobalKeyboardHandler' as const,
  })),
  {
    id: 'global-search',
    keys: ['⌘/Ctrl', 'K'],
    description: 'Open global search',
    category: 'Actions',
    scope: 'global',
    runtimeOwner: 'SidebarSearch',
  },
  {
    id: 'shortcut-help',
    keys: ['?'],
    description: 'Toggle keyboard shortcuts',
    category: 'Actions',
    scope: 'global',
    runtimeOwner: 'GlobalKeyboardHandler',
  },
  {
    id: 'quick-create',
    keys: ['C'],
    description: 'Open Quick Create',
    category: 'Actions',
    scope: 'global',
    runtimeOwner: 'GlobalKeyboardHandler',
  },
  {
    id: 'new-incident',
    keys: ['N'],
    description: 'Create incident from an Incidents page',
    category: 'Actions',
    scope: 'incidents',
    runtimeOwner: 'GlobalKeyboardHandler',
  },
  {
    id: 'incident-next',
    keys: ['J', '↓'],
    description: 'Next incident in list',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-previous',
    keys: ['K', '↑'],
    description: 'Previous incident in list',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-select',
    keys: ['X'],
    description: 'Select or deselect focused incident',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-ack',
    keys: ['A'],
    description: 'Acknowledge focused incident',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-resolve',
    keys: ['R', 'E'],
    description: 'Resolve focused incident',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-open',
    keys: ['Enter', 'O'],
    description: 'Open focused incident',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-search',
    keys: ['/'],
    description: 'Focus incident-list search',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-clear',
    keys: ['Esc'],
    description: 'Clear incident selection or focus',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'IncidentsListTable',
  },
  {
    id: 'incident-insights',
    keys: ['I'],
    description: 'Open or close insights on an incident',
    category: 'Incident Triage',
    scope: 'incidents',
    runtimeOwner: 'InsightsInspectorHost',
  },
  {
    id: 'incident-page-ack',
    keys: ['A'],
    description: 'Acknowledge this incident (incident page)',
    category: 'Incident Triage',
    scope: 'incident',
    runtimeOwner: 'IncidentShortcuts',
  },
  {
    id: 'incident-page-resolve',
    keys: ['R'],
    description: 'Resolve this incident (incident page)',
    category: 'Incident Triage',
    scope: 'incident',
    runtimeOwner: 'IncidentShortcuts',
  },
  {
    id: 'incident-page-note',
    keys: ['W'],
    description: 'Write a note (incident page)',
    category: 'Incident Triage',
    scope: 'incident',
    runtimeOwner: 'IncidentShortcuts',
  },
  {
    id: 'incident-page-timeline',
    keys: ['T'],
    description: 'Open the timeline (incident page)',
    category: 'Incident Triage',
    scope: 'incident',
    runtimeOwner: 'IncidentShortcuts',
  },
  {
    id: 'incident-page-summary',
    keys: ['S'],
    description: 'Copy a summary to paste in Slack or Teams (incident page)',
    category: 'Incident Triage',
    scope: 'incident',
    runtimeOwner: 'IncidentShortcuts',
  },
];

const NON_TEXT_INPUTS = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
  'image',
]);

/** Pickers, menus, dialogs and open popovers own their keys (typeahead, search) even before their input has focus. */
const KEY_OWNING_REGIONS = [
  // A closed picker trigger keeps focus after a choice; only an open one owns the keys.
  '[role="combobox"][aria-expanded="true"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-radix-popper-content-wrapper]',
  '[aria-haspopup][aria-expanded="true"]',
].join(',');

/** A field that takes typed text (checkboxes, radios and buttons do not). */
export function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !NON_TEXT_INPUTS.has((el as HTMLInputElement).type);
}

/** True when a key on this element belongs to a text field, picker, menu or dialog rather than a page shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (isTextField(target)) return true;
  const el = target as HTMLElement | null;
  return typeof el?.closest === 'function' && el.closest(KEY_OWNING_REGIONS) !== null;
}

/**
 * Single-key shortcuts must skip this event: IME composition, or the target or focused element is a typing target.
 * Callers still reject Ctrl/Cmd/Alt themselves, since some shortcuts (Cmd+C quick create) use them on purpose.
 * `textFieldsOnly` is for a panel's own close key, which must work from inside that panel's dialog.
 */
export function isShortcutBlocked(event: KeyboardEvent, { textFieldsOnly = false } = {}): boolean {
  const check = textFieldsOnly ? isTextField : isTypingTarget;
  return (
    event.isComposing ||
    check(event.target) ||
    (typeof document !== 'undefined' && check(document.activeElement))
  );
}
