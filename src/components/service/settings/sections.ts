/** The service Settings tab: one section at a time, picked by `?section=`. */
export const SERVICE_SETTINGS_GROUPS = [
  {
    label: 'Service',
    sections: [
      { id: 'general', label: 'General' },
      { id: 'access', label: 'Access & visibility' },
    ],
  },
  {
    label: 'Response',
    sections: [
      { id: 'escalation', label: 'Escalation & on-call' },
      { id: 'response', label: 'SLA & response policy' },
    ],
  },
  {
    label: 'Communication',
    sections: [
      { id: 'notifications', label: 'Notifications' },
      { id: 'war-room', label: 'War room & ChatOps' },
    ],
  },
  {
    label: 'Connections',
    sections: [
      { id: 'integrations', label: 'Ingest integrations' },
      { id: 'webhooks', label: 'Outbound webhooks' },
      { id: 'jira', label: 'Jira' },
    ],
  },
  {
    label: 'Advanced',
    sections: [{ id: 'danger', label: 'Danger zone' }],
  },
] as const;

export type ServiceSettingsSection =
  (typeof SERVICE_SETTINGS_GROUPS)[number]['sections'][number]['id'];

const SECTION_IDS = new Set<string>(
  SERVICE_SETTINGS_GROUPS.flatMap(group => group.sections.map(section => section.id))
);

export function parseServiceSettingsSection(value: string | undefined): ServiceSettingsSection {
  return value && SECTION_IDS.has(value) ? (value as ServiceSettingsSection) : 'general';
}

/** Old top-level tabs that are now settings sections; their links and redirects keep working. */
export const LEGACY_TAB_SECTIONS: Record<string, ServiceSettingsSection> = {
  escalation: 'escalation',
  integrations: 'integrations',
  notifications: 'notifications',
};

export function serviceSettingsHref(serviceId: string, section: ServiceSettingsSection) {
  return `/services/${serviceId}?tab=settings&section=${section}`;
}
