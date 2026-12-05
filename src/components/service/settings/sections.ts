import {
  Bell,
  MessagesSquare,
  Plug,
  RefreshCcw,
  Siren,
  SlidersHorizontal,
  Ticket,
  Timer,
  TriangleAlert,
  Webhook,
} from 'lucide-react';

/** The service Settings tab: one section at a time, picked by `?section=`. */
export const SERVICE_SETTINGS_GROUPS = [
  {
    label: 'Service',
    sections: [{ id: 'general', label: 'General & visibility', icon: SlidersHorizontal }],
  },
  {
    label: 'Response',
    sections: [
      { id: 'escalation', label: 'Escalation & on-call', icon: Siren },
      { id: 'response', label: 'SLA & response policy', icon: Timer },
      { id: 'lifecycle', label: 'Incident lifecycle', icon: RefreshCcw },
    ],
  },
  {
    label: 'Communication',
    sections: [
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'war-room', label: 'War room & ChatOps', icon: MessagesSquare },
    ],
  },
  {
    label: 'Connections',
    sections: [
      { id: 'integrations', label: 'Ingest integrations', icon: Plug },
      { id: 'webhooks', label: 'Outbound webhooks', icon: Webhook },
      { id: 'jira', label: 'Jira', icon: Ticket },
    ],
  },
  {
    label: 'Advanced',
    sections: [{ id: 'danger', label: 'Danger zone', icon: TriangleAlert }],
  },
] as const;

export type ServiceSettingsSection =
  (typeof SERVICE_SETTINGS_GROUPS)[number]['sections'][number]['id'] | 'access';

const SECTION_IDS = new Set<string>(
  SERVICE_SETTINGS_GROUPS.flatMap(group => group.sections.map(section => section.id))
);

export function parseServiceSettingsSection(value: string | undefined): ServiceSettingsSection {
  if (value === 'access') return 'general';
  return value && SECTION_IDS.has(value) ? (value as ServiceSettingsSection) : 'general';
}

/** Old top-level tabs that are now settings sections; their links and redirects keep working. */
export const LEGACY_TAB_SECTIONS: Record<string, ServiceSettingsSection> = {
  escalation: 'escalation',
  integrations: 'integrations',
  notifications: 'notifications',
};

export function serviceSettingsHref(serviceId: string, section: ServiceSettingsSection) {
  const target = section === 'access' ? 'general' : section;
  return `/services/${serviceId}?tab=settings&section=${target}`;
}
