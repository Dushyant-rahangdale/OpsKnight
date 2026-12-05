import type { ReactNode } from 'react';

export type SetupStep = {
  id: string;
  label: string;
  description: string;
  done: boolean;
  href: string;
};

export type OverviewResponder = {
  id: string;
  name: string | null;
  avatarUrl?: string | null;
  gender?: string | null;
};

export type OverviewIncident = {
  id: string;
  title: string;
  status: string;
  urgency: string | null;
  openedLabel: string;
  assignee?: OverviewResponder | null;
};

export type OverviewIncidentSummary = {
  highCount: number;
  mediumCount: number;
  lowCount: number;
};

export type OverviewEscalationStep = {
  id: string;
  target: string;
  kind: string;
  delayMinutes: number;
};

export type OverviewDependencyNode = {
  id: string;
  name: string;
  status: string;
  dependencyType: string;
};

export type OverviewBusinessService = {
  id: string;
  name: string;
  critical: boolean;
  criticality: string | null;
};

export type OverviewChangeEvent = {
  id: string;
  kind: string;
  summary: string;
  version: string | null;
  source: string;
  occurredLabel: string;
  canOpen: boolean;
};

export type OverviewObjective = {
  id: string;
  name: string;
  targetLabel: string;
  windowLabel: string;
  currentLabel: string | null;
  healthLabel: string;
  healthTone: 'ok' | 'elevated' | 'critical' | 'neutral';
  budgetRemainingPct?: number | null;
};

export type OverviewIntegrationItem = {
  id: string;
  name: string;
  typeLabel: string;
  enabled: boolean;
};

export type OverviewWiringSummary = {
  integrations: {
    totalCount: number;
    activeCount: number;
    items: OverviewIntegrationItem[];
    href: string;
  };
  notifications: {
    channelCount: number;
    slackCount: number;
    teamsCount: number;
    webhookCount: number;
    jiraConnected: boolean;
    href: string;
  };
  safeguards: {
    runbookCount: number;
    canReadRunbooks: boolean;
    runbooksHref: string;
    supportHoursDefined: boolean;
    supportHoursHref: string;
    maintenance: {
      title: string;
      endsLabel: string;
      href: string;
    } | null;
    maintenanceHref: string;
    autoWarRoom: boolean;
    ackTimeoutMinutes: number | null;
    autoResolveAfterMinutes: number | null;
  };
};

export type OverviewServiceMeta = {
  serviceId: string;
  team: { id: string; name: string } | null;
  visibilityLabel: string;
  settingsHref: string;
};

export type ServiceOverviewProps = {
  serviceName: string;
  setup: SetupStep[];
  canManage: boolean;
  incidents: OverviewIncident[];
  activeIncidentCount: number;
  incidentsHref: string;
  incidentSummary?: OverviewIncidentSummary;
  policy: {
    href: string;
    name: string;
    steps: OverviewEscalationStep[];
    liveResponders?: OverviewResponder[];
  } | null;
  escalationHref: string;
  about: { label: string; value: string }[];
  dependencies?: {
    upstream: OverviewDependencyNode[];
    downstream: OverviewDependencyNode[];
    businessServices: OverviewBusinessService[];
    graphHref: string;
  };
  changes?: {
    items: OverviewChangeEvent[];
    href: string;
  };
  objectives?: {
    items: OverviewObjective[];
    manageHref: string;
  };
  wiring?: OverviewWiringSummary;
  serviceMeta?: OverviewServiceMeta;
  insight?: ReactNode;
  insightAction?: ReactNode;
  setupSuggest?: ReactNode;
};
