import 'dotenv/config';
import {
  IncidentUrgency as PrismaIncidentUrgency,
  IncidentEventType,
  type Prisma,
} from '@prisma/client';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { createPrismaClient } from '../src/lib/db/create-client';
import { seedIntelligenceAndAiDefaults } from './seed-ai';

const prisma = createPrismaClient();

const seedConfig = {
  teams: 6,
  servicesPerTeam: 3,
  incidents: 36,
  usersPerTeam: 4,
  incidentHistoryDays: 120,
  slaSnapshotDays: 7,
};

const urgencyLevels = ['HIGH', 'MEDIUM', 'LOW'] as const;
type IncidentUrgency = (typeof urgencyLevels)[number];

const incidentStatuses = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'SNOOZED', 'SUPPRESSED'] as const;
type IncidentStatus = (typeof incidentStatuses)[number];

const serviceStatuses = ['OPERATIONAL', 'DEGRADED', 'PARTIAL_OUTAGE', 'MAJOR_OUTAGE'] as const;
type ServiceStatus = (typeof serviceStatuses)[number];

const notificationChannels = ['EMAIL', 'SMS', 'PUSH', 'SLACK', 'WEBHOOK', 'WHATSAPP'] as const;

const firstNames = [
  'Ava',
  'Noah',
  'Maya',
  'Leo',
  'Zoe',
  'Owen',
  'Nina',
  'Kai',
  'Ivy',
  'Jude',
  'Riya',
  'Miles',
];

const lastNames = [
  'Patel',
  'Nguyen',
  'Garcia',
  'Smith',
  'Khan',
  'Bose',
  'Kim',
  'Brown',
  'Lee',
  'Martinez',
];

const teamNames = [
  'Platform Engineering',
  'Security Operations',
  'Payments',
  'Customer Success',
  'Data & AI',
  'Mobile Reliability',
];

const serviceCatalog = [
  { name: 'API Gateway', tier: 'Gold' },
  { name: 'Auth Service', tier: 'Gold' },
  { name: 'Payment Processor', tier: 'Gold' },
  { name: 'Email Worker', tier: 'Silver' },
  { name: 'Search Indexer', tier: 'Silver' },
  { name: 'Analytics Pipeline', tier: 'Silver' },
  { name: 'User Profile DB', tier: 'Gold' },
  { name: 'Frontend CDN', tier: 'Gold' },
  { name: 'Backoffice UI', tier: 'Bronze' },
  { name: 'Inventory System', tier: 'Silver' },
  { name: 'Recommendation Engine', tier: 'Silver' },
  { name: 'Notification Service', tier: 'Gold' },
];

const incidentScenarios = [
  { title: 'High Latency', desc: 'Response times exceeding 500ms SLA' },
  { title: 'Database Connection Timeout', desc: 'Connection pool exhausted' },
  { title: '5xx Error Spike', desc: 'Elevated 500/502 errors detected' },
  { title: 'Memory Leak', desc: 'Container memory usage > 90%' },
  { title: 'Certificate Expiration', desc: 'SSL certificate expiring in 24h' },
  { title: 'Disk Space Low', desc: 'Root partition above 95% capacity' },
  { title: 'Queue Backlog', desc: 'Message processing lag > 5 minutes' },
  { title: 'Third-party API Down', desc: 'Payment provider API returning 503' },
  { title: 'Frontend Crash', desc: 'JS error rate spike in production' },
  { title: 'Login Failure', desc: 'Users unable to authenticate via OAuth' },
];

const tags = [
  { name: 'network', color: '#2563eb' },
  { name: 'database', color: '#16a34a' },
  { name: 'latency', color: '#f59e0b' },
  { name: 'security', color: '#dc2626' },
  { name: 'third-party', color: '#7c3aed' },
];

let seedState = 20250109;
function seededRandom() {
  seedState = (seedState * 48271) % 2147483647;
  return seedState / 2147483647;
}

function randomInt(max: number) {
  return Math.floor(seededRandom() * max);
}

function randomPick<T>(items: readonly T[]): T {
  return items[randomInt(items.length)];
}

function daysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

function hoursAgo(hours: number) {
  const d = new Date();
  d.setHours(d.getHours() - hours);
  return d;
}

function minutesFrom(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60000);
}

function clampToNow(date: Date) {
  const now = new Date();
  if (date > now) return new Date(now.getTime() - 1000);
  return date;
}

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashSecret(value: string) {
  // Use bcrypt for credential-like values to increase computational effort.
  const saltRounds = 10;
  return bcrypt.hashSync(value, saltRounds);
}

async function createPublicCatalogIncident(input: {
  serviceId: string;
  teamId: string;
  adminId: string;
  title: string;
  description: string;
  status: IncidentStatus;
  urgency: IncidentUrgency;
  createdHoursAgo: number;
  visibility?: 'PUBLIC' | 'PRIVATE';
  withPostmortem?: boolean;
}) {
  const createdAt = hoursAgo(input.createdHoursAgo);
  const acknowledgedAt =
    input.status === 'OPEN'
      ? null
      : clampToNow(minutesFrom(createdAt, input.urgency === 'HIGH' ? 4 : 18));
  const resolvedAt =
    input.status === 'RESOLVED'
      ? clampToNow(minutesFrom(acknowledgedAt ?? createdAt, input.urgency === 'HIGH' ? 95 : 180))
      : null;
  const incident = await prisma.incident.create({
    data: {
      title: input.title,
      description: input.description,
      status: input.status,
      urgency: input.urgency,
      visibility: input.visibility ?? 'PUBLIC',
      priority: input.urgency === 'HIGH' ? 'P1' : input.urgency === 'MEDIUM' ? 'P2' : 'P3',
      serviceId: input.serviceId,
      teamId: input.teamId,
      dedupKey: `status-catalog-${input.serviceId}-${input.title}`,
      slaAckTargetMs: input.urgency === 'HIGH' ? 5 * 60_000 : 15 * 60_000,
      slaResolveTargetMs: input.urgency === 'HIGH' ? 60 * 60_000 : 240 * 60_000,
      slaTargetSource: 'service',
      slaTargetCapturedAt: createdAt,
      createdAt,
      updatedAt: resolvedAt ?? acknowledgedAt ?? createdAt,
      acknowledgedAt,
      resolvedAt,
    },
  });
  await prisma.incidentEvent.create({
    data: {
      incidentId: incident.id,
      type: IncidentEventType.STATUS_CHANGE,
      message: 'Incident triggered from monitoring',
      createdAt,
    },
  });
  if (acknowledgedAt) {
    await prisma.incidentEvent.create({
      data: {
        incidentId: incident.id,
        type: IncidentEventType.ACKNOWLEDGED,
        message: 'On-call acknowledged and started mitigation',
        createdAt: acknowledgedAt,
      },
    });
  }
  if (resolvedAt) {
    await prisma.incidentEvent.create({
      data: {
        incidentId: incident.id,
        type: IncidentEventType.MANUAL_RESOLVED,
        message: 'Service recovered; monitoring is green',
        createdAt: resolvedAt,
      },
    });
    await prisma.incidentEvent.create({
      data: {
        incidentId: incident.id,
        type: IncidentEventType.COMMENT,
        message: 'Customer-facing update: impact contained to a single region.',
        createdAt: minutesFrom(resolvedAt, -20),
      },
    });
  }
  if (input.withPostmortem && resolvedAt) {
    await prisma.postmortem.create({
      data: {
        incidentId: incident.id,
        title: `Post-incident review: ${input.title}`,
        summary: 'Public review of customer impact, detection, and recovery.',
        rootCause: 'Saturated connection pool in the primary region during a traffic spike.',
        resolution: 'Scaled the pool and added saturation alerts.',
        impact: { customers: '8%', durationMinutes: 95, regions: ['us-east-1'] },
        lessons: 'Saturation alerts must fire before checkout error rate climbs.',
        status: 'PUBLISHED',
        isPublic: true,
        publishedAt: minutesFrom(resolvedAt, 30),
        createdById: input.adminId,
      },
    });
  }
  return incident;
}

async function seedPublicStatusSurface(input: {
  adminId: string;
  teams: Array<{ id: string }>;
  policies: Array<{ id: string; teamId: string }>;
  services: Array<{ id: string; name: string; teamId: string }>;
}) {
  const showcaseSpecs = [
    {
      name: 'Checkout API',
      description: 'Card authorization and order capture.',
      region: 'us-east-1',
      slaTier: 'Gold',
      teamIndex: 0,
    },
    {
      name: 'Identity Gateway',
      description: 'SSO, session minting, and MFA challenges.',
      region: 'eu-west-1',
      slaTier: 'Gold',
      teamIndex: 1,
    },
    {
      name: 'Payments Ledger',
      description: 'Ledger writes replicated across two continents.',
      region: 'us-west-2, eu-central-1',
      slaTier: 'Gold',
      teamIndex: 2,
    },
    {
      name: 'Global CDN',
      description: 'Static assets and edge cache.',
      region: 'ap-south-1',
      slaTier: 'Gold',
      teamIndex: 3,
    },
    {
      name: 'Search Cluster',
      description: 'Product and knowledge-base search.',
      region: 'us-east-1, eu-west-1',
      slaTier: 'Silver',
      teamIndex: 4,
    },
    {
      name: 'Notification Hub',
      description: 'Email, SMS, and push fan-out.',
      region: 'ap-northeast-1',
      slaTier: 'Bronze',
      teamIndex: 5,
    },
  ] as const;

  const showcase: Array<{ id: string; name: string; teamId: string }> = [];
  for (const spec of showcaseSpecs) {
    const team = input.teams[spec.teamIndex] ?? input.teams[0];
    const policy = input.policies.find(item => item.teamId === team.id);
    const service = await prisma.service.create({
      data: {
        name: spec.name,
        description: spec.description,
        status: 'OPERATIONAL',
        region: spec.region,
        slaTier: spec.slaTier,
        teamId: team.id,
        escalationPolicyId: policy?.id,
        targetAckMinutes: spec.slaTier === 'Gold' ? 5 : spec.slaTier === 'Silver' ? 15 : 30,
        targetResolveMinutes: spec.slaTier === 'Gold' ? 60 : spec.slaTier === 'Silver' ? 240 : 480,
        defaultIncidentVisibility: 'PUBLIC',
      },
    });
    showcase.push({ id: service.id, name: service.name, teamId: team.id });
  }

  const checkout = showcase[0];
  const identity = showcase[1];
  const payments = showcase[2];
  const search = showcase[4];
  const notifications = showcase[5];

  const major = await createPublicCatalogIncident({
    serviceId: checkout.id,
    teamId: checkout.teamId,
    adminId: input.adminId,
    title: 'Checkout API: card authorization timeouts',
    description:
      'Customers in us-east-1 cannot complete payment. Authorization calls to the card network are timing out after 8s.',
    status: 'OPEN',
    urgency: 'HIGH',
    createdHoursAgo: 2,
  });
  await createPublicCatalogIncident({
    serviceId: checkout.id,
    teamId: checkout.teamId,
    adminId: input.adminId,
    title: 'Internal: payment-provider secret rotation',
    description: 'Must not appear on the public status page.',
    status: 'OPEN',
    urgency: 'HIGH',
    createdHoursAgo: 1,
    visibility: 'PRIVATE',
  });
  await createPublicCatalogIncident({
    serviceId: identity.id,
    teamId: identity.teamId,
    adminId: input.adminId,
    title: 'Identity Gateway: slower MFA challenge delivery',
    description:
      'SMS MFA codes are delayed by 20–40 seconds in eu-west-1. Password login is unaffected.',
    status: 'ACKNOWLEDGED',
    urgency: 'LOW',
    createdHoursAgo: 5,
  });
  await createPublicCatalogIncident({
    serviceId: payments.id,
    teamId: payments.teamId,
    adminId: input.adminId,
    title: 'Payments Ledger: elevated write latency in us-west-2',
    description: 'P95 ledger writes are above the regional SLO. eu-central-1 remains healthy.',
    status: 'OPEN',
    urgency: 'MEDIUM',
    createdHoursAgo: 3,
  });
  await createPublicCatalogIncident({
    serviceId: search.id,
    teamId: search.teamId,
    adminId: input.adminId,
    title: 'Search Cluster: index rebuild caused empty results',
    description: 'A rolling reindex briefly returned zero hits for catalog queries.',
    status: 'RESOLVED',
    urgency: 'HIGH',
    createdHoursAgo: 40,
    withPostmortem: true,
  });

  const statusPage = await prisma.statusPage.create({
    data: {
      name: 'OpsKnight Public Status',
      slug: 'status',
      organizationName: 'OpsKnight Labs',
      subdomain: 'status-opsknight',
      enabled: true,
      isDefault: true,
      showServices: true,
      showIncidents: true,
      showMetrics: true,
      showSubscribe: true,
      showServicesByRegion: true,
      showRegionHeatmap: true,
      showServiceDescriptions: true,
      showServiceRegions: true,
      showServiceOwners: true,
      showServiceSlaTier: true,
      showTeamInformation: true,
      showUptimeHistory: true,
      showChangelog: true,
      showPostIncidentReview: true,
      enableUptimeExports: true,
      showIncidentUrgency: true,
      showIncidentDetails: true,
      showIncidentDescriptions: true,
      showIncidentTimestamps: true,
      showAffectedServices: true,
      showRecentIncidents: true,
      showCustomFields: false,
      incidentHistoryDays: 90,
      maxIncidentsToShow: 50,
      uptimeExcellentThreshold: 99.9,
      uptimeGoodThreshold: 99.0,
      footerText: 'All systems are actively monitored.',
      contactEmail: 'status@example.com',
      contactUrl: 'https://opsknight.com/',
      branding: {
        logoUrl: '/logo.png',
        primaryColor: '#e11d48',
        backgroundColor: '#ffffff',
        textColor: '#0f172a',
        layout: 'wide',
        showHeader: true,
        showFooter: true,
        autoRefresh: true,
        refreshInterval: 60,
        showApiLink: true,
        showRssLink: true,
        metaTitle: 'OpsKnight Status',
        metaDescription: 'Live operational status for OpsKnight Labs services.',
      },
    },
  });

  const ordered = [...showcase, ...input.services];
  for (const [index, service] of ordered.entries()) {
    await prisma.statusPageService.create({
      data: {
        statusPageId: statusPage.id,
        serviceId: service.id,
        displayName: service.name,
        order: index,
        showOnPage: true,
      },
    });
  }

  const announcements: Prisma.StatusPageAnnouncementCreateManyInput[] = [
    {
      statusPageId: statusPage.id,
      title: 'Checkout disruption',
      message:
        'We are mitigating card-authorization timeouts in us-east-1. Alternate payment methods may still succeed.',
      type: 'INCIDENT',
      incidentId: major.id,
      affectedServiceIds: [checkout.id],
      startDate: hoursAgo(2),
      endDate: hoursAgo(-6),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Elevated API latency',
      message: 'A subset of requests may take longer than usual while mitigation is in progress.',
      type: 'WARNING',
      affectedServiceIds: [identity.id, payments.id],
      startDate: hoursAgo(1),
      endDate: hoursAgo(-5),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Office network maintenance notice',
      message:
        'This informational banner does not change service health. VPN users may see brief reconnects.',
      type: 'INFO',
      startDate: hoursAgo(3),
      endDate: hoursAgo(-12),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Notification Hub database failover',
      message:
        'In-progress maintenance on the notification datastore. Delivery delays of up to 10 minutes are expected.',
      type: 'MAINTENANCE',
      affectedServiceIds: [notifications.id],
      startDate: hoursAgo(1),
      endDate: hoursAgo(-3),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Global CDN certificate rotation',
      message: 'Upcoming edge certificate rotation. No customer impact is expected.',
      type: 'MAINTENANCE',
      affectedServiceIds: [showcase[3].id],
      startDate: hoursAgo(-6),
      endDate: hoursAgo(-10),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Search Cluster storage expansion',
      message: 'Completed capacity expansion in us-east-1 and eu-west-1.',
      type: 'MAINTENANCE',
      affectedServiceIds: [search.id],
      startDate: hoursAgo(96),
      endDate: hoursAgo(90),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Withdrawn Payments window',
      message: 'This maintenance was cancelled and must not affect current health.',
      type: 'MAINTENANCE',
      affectedServiceIds: [payments.id],
      startDate: hoursAgo(1),
      endDate: hoursAgo(-4),
      isActive: false,
    },
    {
      statusPageId: statusPage.id,
      title: 'Reliability improvements shipped',
      message:
        'Expanded regional capacity, tighter SLA cards, and more precise status-history segments.',
      type: 'UPDATE',
      affectedServiceIds: showcase.slice(0, 4).map(service => service.id),
      startDate: hoursAgo(18),
      endDate: hoursAgo(-72),
      isActive: true,
    },
    {
      statusPageId: statusPage.id,
      title: 'Status subscriptions: RSS and JSON API',
      message: 'Public RSS and JSON feeds are enabled on this page for status automation.',
      type: 'UPDATE',
      startDate: hoursAgo(72),
      endDate: hoursAgo(-24),
      isActive: true,
    },
  ];
  await prisma.statusPageAnnouncement.createMany({ data: announcements });

  const statusTokenRaw = `status-token-${Date.now()}`;
  await prisma.statusPageApiToken.create({
    data: {
      statusPageId: statusPage.id,
      name: 'Status API',
      prefix: statusTokenRaw.slice(0, 8),
      tokenHash: sha256(statusTokenRaw),
    },
  });

  await prisma.statusPageSubscription.create({
    data: {
      statusPageId: statusPage.id,
      email: 'status-updates@example.com',
      token: sha256('status-subscription'),
      verified: true,
      state: 'ACTIVE',
      verificationToken: sha256('status-verify'),
      preferences: { incidents: 'all' },
    },
  });

  await prisma.statusPageWebhook.create({
    data: {
      statusPageId: statusPage.id,
      url: 'https://example.com/status/webhook',
      secret: sha256('status-webhook-secret'),
      events: ['incident.created', 'incident.updated', 'incident.resolved'],
      enabled: true,
    },
  });

  await publishSeededStatusPage(statusPage.id, 'default');

  await seedHealthyStatusPage({
    adminId: input.adminId,
    teams: input.teams,
    policies: input.policies,
  });
  await seedDegradedStatusPage({
    adminId: input.adminId,
    teams: input.teams,
    policies: input.policies,
  });

  return statusPage;
}

const seedStatusPagePresentation = {
  enabled: true,
  showServices: true,
  showIncidents: true,
  showMetrics: true,
  showSubscribe: true,
  showServicesByRegion: true,
  showRegionHeatmap: true,
  showServiceDescriptions: true,
  showServiceRegions: true,
  showServiceOwners: true,
  showServiceSlaTier: true,
  showTeamInformation: true,
  showUptimeHistory: true,
  showChangelog: true,
  showPostIncidentReview: true,
  enableUptimeExports: true,
  showIncidentUrgency: true,
  showIncidentDetails: true,
  showIncidentDescriptions: true,
  showIncidentTimestamps: true,
  showAffectedServices: true,
  showRecentIncidents: true,
  showCustomFields: false,
  incidentHistoryDays: 90,
  maxIncidentsToShow: 50,
  uptimeExcellentThreshold: 99.9,
  uptimeGoodThreshold: 99.0,
} as const;

async function publishSeededStatusPage(statusPageId: string, label: string) {
  try {
    const { rebuildStatusPageSnapshot } = await import('../src/lib/status-pages/snapshot');
    const published = await rebuildStatusPageSnapshot(statusPageId);
    process.stdout.write(
      published
        ? `Published ${label} status snapshot.\n`
        : `Status snapshot for ${label} was not published; open the page after the app starts.\n`
    );
  } catch (error) {
    process.stdout.write(
      `Could not publish ${label} status snapshot from seed: ${error instanceof Error ? error.message : String(error)}\n`
    );
  }
}

async function createDedicatedCatalogServices(
  specs: ReadonlyArray<{
    name: string;
    description: string;
    region: string;
    slaTier: 'Gold' | 'Silver' | 'Bronze';
    teamIndex: number;
  }>,
  teams: Array<{ id: string }>,
  policies: Array<{ id: string; teamId: string }>
) {
  const created: Array<{ id: string; name: string; teamId: string }> = [];
  for (const spec of specs) {
    const team = teams[spec.teamIndex] ?? teams[0];
    const policy = policies.find(item => item.teamId === team.id);
    const service = await prisma.service.create({
      data: {
        name: spec.name,
        description: spec.description,
        status: 'OPERATIONAL',
        region: spec.region,
        slaTier: spec.slaTier,
        teamId: team.id,
        escalationPolicyId: policy?.id,
        targetAckMinutes: spec.slaTier === 'Gold' ? 5 : spec.slaTier === 'Silver' ? 15 : 30,
        targetResolveMinutes: spec.slaTier === 'Gold' ? 60 : spec.slaTier === 'Silver' ? 240 : 480,
        defaultIncidentVisibility: 'PUBLIC',
      },
    });
    created.push({ id: service.id, name: service.name, teamId: team.id });
  }
  return created;
}

async function attachServicesToStatusPage(
  statusPageId: string,
  services: Array<{ id: string; name: string }>
) {
  for (const [index, service] of services.entries()) {
    await prisma.statusPageService.create({
      data: {
        statusPageId,
        serviceId: service.id,
        displayName: service.name,
        order: index,
        showOnPage: true,
      },
    });
  }
}

/** Isolated all-green page so the public strip can be reviewed without the mixed outage catalog. */
async function seedHealthyStatusPage(input: {
  adminId: string;
  teams: Array<{ id: string }>;
  policies: Array<{ id: string; teamId: string }>;
}) {
  const services = await createDedicatedCatalogServices(
    [
      {
        name: 'Docs Portal',
        description: 'Public documentation and changelog.',
        region: 'us-east-1',
        slaTier: 'Gold',
        teamIndex: 0,
      },
      {
        name: 'Billing Portal',
        description: 'Invoices, plans, and payment methods.',
        region: 'us-west-2',
        slaTier: 'Gold',
        teamIndex: 2,
      },
      {
        name: 'Image Pipeline',
        description: 'Asset transcoding and CDN origin.',
        region: 'eu-west-1',
        slaTier: 'Silver',
        teamIndex: 1,
      },
      {
        name: 'Audit Export',
        description: 'Compliance log export jobs.',
        region: 'eu-central-1',
        slaTier: 'Silver',
        teamIndex: 4,
      },
    ],
    input.teams,
    input.policies
  );

  const statusPage = await prisma.statusPage.create({
    data: {
      name: 'OpsKnight Healthy Status',
      slug: 'healthy',
      organizationName: 'OpsKnight Labs',
      subdomain: 'status-healthy',
      isDefault: false,
      footerText: 'All monitored services are operating normally.',
      contactEmail: 'status@example.com',
      contactUrl: 'https://opsknight.com/',
      branding: {
        logoUrl: '/logo.png',
        primaryColor: '#059669',
        backgroundColor: '#ffffff',
        textColor: '#0f172a',
        layout: 'wide',
        showHeader: true,
        showFooter: true,
        autoRefresh: true,
        refreshInterval: 60,
        showApiLink: true,
        showRssLink: true,
        metaTitle: 'OpsKnight Healthy Status',
        metaDescription: 'All-green demo status page for OpsKnight Labs.',
      },
      ...seedStatusPagePresentation,
    },
  });

  await attachServicesToStatusPage(statusPage.id, services);
  await prisma.statusPageAnnouncement.create({
    data: {
      statusPageId: statusPage.id,
      title: 'Reliability improvements shipped',
      message: 'Capacity and failover work is complete. No customer impact.',
      type: 'UPDATE',
      startDate: hoursAgo(26),
      endDate: hoursAgo(-48),
      isActive: true,
    },
  });
  await publishSeededStatusPage(statusPage.id, 'healthy');
}

/**
 * Isolated elevated page: one public MEDIUM incident.
 * V3 maps MEDIUM → partial outage (LOW is degraded, HIGH is major).
 */
async function seedDegradedStatusPage(input: {
  adminId: string;
  teams: Array<{ id: string }>;
  policies: Array<{ id: string; teamId: string }>;
}) {
  const services = await createDedicatedCatalogServices(
    [
      {
        name: 'Catalog Browse',
        description: 'Product listing and filters.',
        region: 'us-east-1',
        slaTier: 'Gold',
        teamIndex: 0,
      },
      {
        name: 'Recommendation Ranker',
        description: 'Personalized ranking and similar-item lookup.',
        region: 'us-east-1, eu-west-1',
        slaTier: 'Silver',
        teamIndex: 4,
      },
      {
        name: 'Account Settings',
        description: 'Profile, sessions, and notification preferences.',
        region: 'eu-west-1',
        slaTier: 'Gold',
        teamIndex: 1,
      },
      {
        name: 'Support Inbox',
        description: 'Ticket intake and agent console.',
        region: 'ap-south-1',
        slaTier: 'Bronze',
        teamIndex: 3,
      },
    ],
    input.teams,
    input.policies
  );

  const ranker = services[1];
  await createPublicCatalogIncident({
    serviceId: ranker.id,
    teamId: ranker.teamId,
    adminId: input.adminId,
    title: 'Recommendation Ranker: elevated ranking latency',
    description:
      'Personalized ranking P95 is above SLO in us-east-1. Browse and checkout are unaffected; similar-item widgets may load slowly.',
    status: 'OPEN',
    urgency: 'MEDIUM',
    createdHoursAgo: 4,
  });

  const statusPage = await prisma.statusPage.create({
    data: {
      name: 'OpsKnight Degraded Status',
      slug: 'degraded',
      organizationName: 'OpsKnight Labs',
      subdomain: 'status-degraded',
      isDefault: false,
      footerText: 'One service is operating below target.',
      contactEmail: 'status@example.com',
      contactUrl: 'https://opsknight.com/',
      branding: {
        logoUrl: '/logo.png',
        primaryColor: '#d97706',
        backgroundColor: '#ffffff',
        textColor: '#0f172a',
        layout: 'wide',
        showHeader: true,
        showFooter: true,
        autoRefresh: true,
        refreshInterval: 60,
        showApiLink: true,
        showRssLink: true,
        metaTitle: 'OpsKnight Degraded Status',
        metaDescription: 'Medium-urgency demo status page for OpsKnight Labs.',
      },
      ...seedStatusPagePresentation,
    },
  });

  await attachServicesToStatusPage(statusPage.id, services);
  await prisma.statusPageAnnouncement.create({
    data: {
      statusPageId: statusPage.id,
      title: 'Slower recommendations',
      message:
        'Ranking latency is elevated. Catalog browse remains available while we tune the ranker.',
      type: 'WARNING',
      affectedServiceIds: [ranker.id],
      startDate: hoursAgo(4),
      endDate: hoursAgo(-8),
      isActive: true,
    },
  });
  await publishSeededStatusPage(statusPage.id, 'degraded');
}

type SeedUserRef = { id: string; name: string; email: string; status: string };
type SeedTeamRef = { id: string; name: string; leadId: string };
type SeedScheduleRef = { id: string; teamId: string; layerUserIds: string[] };
type SeedPolicyRef = { id: string; teamId: string };
type SeedServiceRef = { id: string; name: string; teamId: string; status: ServiceStatus };
type SeedIncidentRef = {
  id: string;
  title: string;
  urgency: IncidentUrgency;
  status: IncidentStatus;
  serviceId: string;
  serviceName: string;
  createdAt: Date;
  resolvedAt: Date | null;
  priority: string;
};

const SEED_POSTMORTEM_VARIANTS = [
  {
    status: 'PUBLISHED',
    isPublic: true,
    titlePrefix: 'Postmortem',
    summary:
      'Traffic surge exhausted primary connection pools; mitigation held after scaling read replicas.',
    rootCause: 'Connection pool limit did not scale proportionally during regional failover.',
    resolution: 'Raised pool ceiling, added circuit breaking, and rebalanced read traffic.',
  },
  {
    status: 'PUBLISHED',
    isPublic: false,
    titlePrefix: 'Internal Review',
    summary: 'Internal token-signing key rotation missed one edge cluster node during rollout.',
    rootCause: 'Key propagation cron exited quietly when Vault lease renewal hit rate limits.',
    resolution:
      'Added jittered backoff and pre-flight key parity checks before activating new keys.',
  },
  {
    status: 'DRAFT',
    isPublic: true,
    titlePrefix: 'Draft Postmortem',
    summary: 'Initial draft covering regional cache cold-start latency spike after config reload.',
    rootCause:
      'Eviction batch cleared hot shard keys simultaneously across two availability zones.',
    resolution: 'Rolled back cache TTL adjustment and enabled staggered warmup jobs.',
  },
  {
    status: 'DRAFT',
    isPublic: false,
    titlePrefix: 'Private Draft',
    summary: 'Confidential security & rate-limiter tuning follow-up from webhook replay storm.',
    rootCause: 'Retry amplification in third-party webhook worker saturated ingress workers.',
    resolution: 'Enforced per-tenant token bucket limits and dead-letter queue isolation.',
  },
  {
    status: 'ARCHIVED',
    isPublic: false,
    titlePrefix: 'Archived Postmortem',
    summary:
      'Historical investigation preserved after deprecating legacy synchronous batch exporter.',
    rootCause: 'Single-threaded CSV serializer blocked worker event loop on large exports.',
    resolution: 'Replaced with streaming export pipeline and archived legacy worker.',
  },
  {
    status: 'PUBLISHED',
    isPublic: true,
    titlePrefix:
      'Comprehensive Multi-Region EdgeFailover & Control Plane Recovery Postmortem — Customer SLA, Failback Verification, and Backlog Remediation',
    summary:
      'End-to-end review of control-plane failover latency and automated health probe tuning.',
    rootCause:
      'DNS health probe threshold triggered asymmetric draining under transient packet loss.',
    resolution: 'Calibrated quorum probe requirements and verified automated failback in staging.',
  },
] as const;

async function seedPostmortemEcosystem(input: {
  adminId: string;
  activeUsers: SeedUserRef[];
  incidents: SeedIncidentRef[];
}) {
  const resolvedIncidents = input.incidents.filter(item => item.resolvedAt !== null);
  const createdPostmortems: Array<{
    id: string;
    incidentId: string;
    title: string;
    status: string;
  }> = [];

  for (const [idx, incident] of resolvedIncidents.entries()) {
    const variant =
      SEED_POSTMORTEM_VARIANTS.at(idx % SEED_POSTMORTEM_VARIANTS.length) ??
      SEED_POSTMORTEM_VARIANTS[0];
    const resolvedAt = incident.resolvedAt ?? incident.createdAt;
    const isPublished = variant.status === 'PUBLISHED';
    const isArchived = variant.status === 'ARCHIVED';
    const title = `${variant.titlePrefix}: ${incident.title}`;

    const postmortem = await prisma.postmortem.create({
      data: {
        incidentId: incident.id,
        title,
        summary: variant.summary,
        rootCause: variant.rootCause,
        resolution: variant.resolution,
        lessons:
          'Add synthetic failover checks and rehearse runbook approvals before peak release windows.',
        timeline: [
          { time: '00:00', event: `Alert triggered on ${incident.serviceName}` },
          { time: '00:06', event: 'On-call responder acknowledged and opened war room' },
          { time: '00:24', event: variant.resolution },
        ],
        impact: {
          durationMinutes: 24 + (idx % 3) * 15,
          servicesAffected: [incident.serviceName],
          severity: incident.priority,
        },
        contributingFactors: ['Burst traffic above baseline', 'Delayed cache invalidation'],
        fiveWhys: [
          { why: 'Requests timed out', answer: 'Backend connection pool saturated' },
          { why: 'Pool saturated', answer: 'Slow downstream query plan regression' },
        ],
        actionItems: [
          { owner: 'Platform SRE', action: 'Tune pool limits and alerts', dueDate: '2026-12-20' },
          { owner: 'Core API', action: 'Add canary latency gate', dueDate: '2026-12-28' },
        ],
        status: variant.status,
        isPublic: variant.isPublic,
        publishedAt: isPublished || isArchived ? minutesFrom(resolvedAt, 15) : null,
        createdById: input.adminId,
      },
    });

    createdPostmortems.push({
      id: postmortem.id,
      incidentId: incident.id,
      title: postmortem.title,
      status: postmortem.status,
    });

    const author = input.activeUsers.at(idx % input.activeUsers.length)?.id ?? input.adminId;
    const reviewer =
      input.activeUsers.at((idx + 1) % input.activeUsers.length)?.id ?? input.adminId;
    await prisma.postmortemContributor.createMany({
      data: [
        { postmortemId: postmortem.id, userId: author, role: 'AUTHOR' },
        ...(reviewer !== author
          ? [{ postmortemId: postmortem.id, userId: reviewer, role: 'REVIEWER' as const }]
          : []),
      ],
    });

    await prisma.postmortemVersion.createMany({
      data: [
        {
          postmortemId: postmortem.id,
          revision: 1,
          snapshot: {
            title,
            summary: variant.summary,
            status: 'DRAFT',
            isPublic: variant.isPublic,
          },
          createdAt: resolvedAt,
        },
        ...(isPublished
          ? [
              {
                postmortemId: postmortem.id,
                revision: 2,
                snapshot: {
                  title,
                  summary: variant.summary,
                  rootCause: variant.rootCause,
                  resolution: variant.resolution,
                  status: variant.status,
                  isPublic: variant.isPublic,
                },
                createdAt: minutesFrom(resolvedAt, 15),
              },
            ]
          : []),
      ],
    });

    const itemStatuses = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED'] as const;
    const itemPriorities = ['HIGH', 'MEDIUM', 'LOW'] as const;
    for (let itemIdx = 0; itemIdx < 2; itemIdx++) {
      const actionStatus = itemStatuses.at((idx + itemIdx) % itemStatuses.length) ?? 'OPEN';
      const actionPriority = itemPriorities.at((idx + itemIdx) % itemPriorities.length) ?? 'MEDIUM';
      const isOverdue = actionStatus !== 'COMPLETED' && idx % 2 === 0 && itemIdx === 0;
      const dueDate = isOverdue
        ? daysAgo(3)
        : minutesFrom(new Date(), 60 * 24 * (5 + idx + itemIdx));

      const actionItem = await prisma.actionItem.create({
        data: {
          postmortemId: postmortem.id,
          incidentId: incident.id,
          title:
            itemIdx === 0
              ? `Automate safeguard for ${incident.serviceName}`
              : `Update ${incident.serviceName} operational runbook`,
          description: 'Follow-up tracked in OpsKnight and synced for sprint triage.',
          ownerId: reviewer,
          dueDate,
          status: actionStatus,
          priority: actionPriority,
          source: itemIdx === 0 ? 'POSTMORTEM' : 'MANUAL',
          completedAt: actionStatus === 'COMPLETED' ? hoursAgo(6) : null,
        },
      });

      if (idx === 0 && itemIdx === 0) {
        await prisma.externalIssueLink.create({
          data: {
            provider: 'JIRA',
            incidentId: incident.id,
            actionItemId: actionItem.id,
            externalId: `jira-ops-${1042 + idx}`,
            externalKey: `OPS-${1042 + idx}`,
            externalUrl: `https://jira.example.com/browse/OPS-${1042 + idx}`,
            externalStatus: 'In Progress',
            syncState: 'SYNCED',
            lastSyncedAt: hoursAgo(2),
          },
        });
      }
    }
  }

  return createdPostmortems;
}

async function seedBusinessAndDependencyCatalog(input: {
  adminId: string;
  teams: SeedTeamRef[];
  policies: SeedPolicyRef[];
  services: SeedServiceRef[];
  incidents: SeedIncidentRef[];
}) {
  const specs = [
    {
      name: 'Checkout & Payments',
      description: 'End-to-end storefront checkout, card authorization, and settlement pipelines.',
      statusPageSummary: 'Order checkout, card tokenization, and settlement webhooks.',
      criticality: 'TIER_0' as const,
      lifecycle: 'ACTIVE' as const,
      sloTarget: 99.95,
      sloWindowDays: 30,
      quorumPartialPct: 25,
      quorumMajorPct: 60,
      tags: ['revenue', 'pci', 'tier-0'],
      impactMinUrgency: PrismaIncidentUrgency.MEDIUM,
      impactMaxPriority: 'P2',
    },
    {
      name: 'Customer Identity & SSO',
      description: 'OIDC federation, session tokens, SCIM provisioning, and MFA verification.',
      statusPageSummary: 'Single sign-on, session refresh, and API token verification.',
      criticality: 'TIER_1' as const,
      lifecycle: 'ACTIVE' as const,
      sloTarget: 99.9,
      sloWindowDays: 30,
      quorumPartialPct: 33,
      quorumMajorPct: 66,
      tags: ['identity', 'security'],
      impactMinUrgency: PrismaIncidentUrgency.HIGH,
      impactMaxPriority: 'P1',
    },
    {
      name: 'Merchant Analytics Portal',
      description:
        'Live settlement dashboards, latency histograms, and scheduled executive exports.',
      statusPageSummary: 'Merchant reporting UI and scheduled analytics exports.',
      criticality: 'TIER_2' as const,
      lifecycle: 'BETA' as const,
      sloTarget: 99.5,
      sloWindowDays: 30,
      quorumPartialPct: null,
      quorumMajorPct: null,
      tags: ['analytics', 'portal'],
      impactMinUrgency: PrismaIncidentUrgency.HIGH,
      impactMaxPriority: 'P2',
    },
    {
      name: 'Legacy CSV Batch Exporter',
      description: 'Scheduled nightly reconciliation archive maintained during migration window.',
      statusPageSummary: 'Nightly CSV reconciliation archives.',
      criticality: 'TIER_3' as const,
      lifecycle: 'DEPRECATED' as const,
      sloTarget: 98.0,
      sloWindowDays: 90,
      quorumPartialPct: null,
      quorumMajorPct: null,
      tags: ['legacy', 'batch'],
      impactMinUrgency: PrismaIncidentUrgency.LOW,
      impactMaxPriority: 'P3',
    },
  ];

  const businessServices: Array<{ id: string; name: string }> = [];

  for (const [idx, spec] of specs.entries()) {
    const team = input.teams.at(idx % input.teams.length);
    const policy = input.policies.at(idx % input.policies.length);
    const bs = await prisma.businessService.create({
      data: {
        name: spec.name,
        description: spec.description,
        statusPageSummary: spec.statusPageSummary,
        tier: spec.criticality,
        criticality: spec.criticality,
        lifecycle: spec.lifecycle,
        sloTarget: spec.sloTarget,
        sloWindowDays: spec.sloWindowDays,
        impactMinUrgency: spec.impactMinUrgency,
        impactMaxPriority: spec.impactMaxPriority,
        quorumPartialPct: spec.quorumPartialPct,
        quorumMajorPct: spec.quorumMajorPct,
        dependencyHopDepth: 3,
        environment: 'production',
        ownerTeamId: team?.id ?? null,
        ownerUserId: team?.leadId ?? input.adminId,
        escalationPolicyId: policy?.id ?? null,
        contactChannel: '#ops-business-services',
        tags: spec.tags,
        links: [
          { label: 'Architecture Runbook', url: 'https://docs.opsknight.local/architecture' },
        ],
        customAttributes: { costCenter: `CC-${100 + idx}`, customerFacing: idx < 3 },
        lastReviewedAt: daysAgo(10 + idx * 5),
      },
    });
    businessServices.push({ id: bs.id, name: bs.name });

    const firstSvc = input.services.at((idx * 2) % input.services.length);
    const secondSvc = input.services.at((idx * 2 + 1) % input.services.length);
    if (firstSvc) {
      await prisma.businessServiceMember.create({
        data: { businessServiceId: bs.id, serviceId: firstSvc.id, critical: true },
      });
    }
    if (secondSvc && secondSvc.id !== firstSvc?.id) {
      await prisma.businessServiceMember.create({
        data: { businessServiceId: bs.id, serviceId: secondSvc.id, critical: false },
      });
    }

    await prisma.businessServiceFollower.create({
      data: { businessServiceId: bs.id, userId: input.adminId },
    });
  }

  for (const [idx, incident] of input.incidents.slice(0, 3).entries()) {
    const bs = businessServices.at(idx % businessServices.length);
    if (!bs) continue;
    await prisma.incidentBusinessServiceImpact.create({
      data: {
        incidentId: incident.id,
        businessServiceId: bs.id,
        source: idx === 0 ? 'DIRECT' : idx === 1 ? 'DEPENDENCY' : 'MANUAL',
        startedAt: incident.createdAt,
        endedAt: incident.resolvedAt,
        createdById: input.adminId,
      },
    });
  }

  await prisma.businessServiceReviewRun.create({
    data: {
      period: new Date().toISOString().slice(0, 7),
      kind: 'SUMMARY',
      recipientKey: input.adminId,
      status: 'SENT',
      serviceCount: businessServices.length,
    },
  });

  // Service dependency topology graph
  const edgePairs: Array<
    [number, number, 'DECLARED' | 'OBSERVED', 'ACTIVE' | 'SUGGESTED', 'HARD' | 'SOFT']
  > = [
    [0, 1, 'DECLARED', 'ACTIVE', 'HARD'],
    [0, 2, 'DECLARED', 'ACTIVE', 'HARD'],
    [1, 3, 'DECLARED', 'ACTIVE', 'SOFT'],
    [2, 4, 'OBSERVED', 'ACTIVE', 'HARD'],
    [3, 5, 'OBSERVED', 'SUGGESTED', 'SOFT'],
    [4, 6, 'DECLARED', 'ACTIVE', 'HARD'],
    [5, 7, 'OBSERVED', 'SUGGESTED', 'SOFT'],
  ];

  const windowStart = hoursAgo(1);
  for (const [upIdx, downIdx, origin, status, dependencyType] of edgePairs) {
    const upstream = input.services.at(upIdx);
    const downstream = input.services.at(downIdx);
    if (!upstream || !downstream || upstream.id === downstream.id) continue;

    await prisma.serviceDependency.create({
      data: {
        upstreamServiceId: upstream.id,
        downstreamServiceId: downstream.id,
        origin,
        status,
        confidence: origin === 'DECLARED' ? 1 : 0.87,
        evidence: {
          source: origin === 'DECLARED' ? 'service-catalog' : 'otel-span-graph',
          sampleCount: 1420,
        },
        dependencyType,
        criticality: dependencyType === 'HARD' ? 'HIGH' : 'MEDIUM',
        note: `${upstream.name} -> ${downstream.name}`,
      },
    });

    if (status === 'ACTIVE') {
      await prisma.serviceDependencyEdgeStats.create({
        data: {
          upstreamServiceId: upstream.id,
          downstreamServiceId: downstream.id,
          source: 'otel-gateway',
          windowStart,
          windowSeconds: 3600,
          requestCount: 12400 + upIdx * 800,
          errorCount: upIdx % 2 === 0 ? 18 : 3,
        },
      });
    }
  }

  if (input.services[0]) {
    await prisma.savedGraphView.createMany({
      data: [
        {
          name: 'Production Critical Path',
          ownerId: input.adminId,
          teamId: input.teams[0]?.id ?? null,
          visibility: 'ORG',
          config: {
            focus: `svc:${input.services[0].id}`,
            hops: 2,
            filters: { origins: ['DECLARED', 'OBSERVED'], includeSuggested: true },
            mode: 'graph',
            pinned: [],
          },
        },
        {
          name: 'Declared Hard Dependencies',
          ownerId: input.adminId,
          teamId: input.teams[0]?.id ?? null,
          visibility: 'TEAM',
          config: {
            focus: `svc:${input.services[0].id}`,
            hops: 3,
            filters: { origins: ['DECLARED'], includeSuggested: false },
            mode: 'graph',
            pinned: [],
          },
        },
      ],
    });
  }

  return businessServices;
}

async function seedNoiseAndChangeIntelligence(input: {
  adminId: string;
  services: SeedServiceRef[];
  incidents: SeedIncidentRef[];
}) {
  const activeWindow = await prisma.maintenanceWindow.create({
    data: {
      title: 'US-East Read Replica Index Rebuild',
      description: 'Rolling non-blocking B-tree reindex across payment read replicas.',
      startsAt: hoursAgo(1),
      endsAt: minutesFrom(new Date(), 180),
      endBehavior: 'RESUME_FIRING',
      publishToStatusPage: false,
      createdById: input.adminId,
    },
  });

  const upcomingWindow = await prisma.maintenanceWindow.create({
    data: {
      title: 'Core Gateway TLS Certificate Rotation',
      description: 'Planned zero-downtime edge TLS rotation across North America POPs.',
      startsAt: minutesFrom(new Date(), 60 * 24),
      endsAt: minutesFrom(new Date(), 60 * 26),
      endBehavior: 'RESOLVE_HELD',
      publishToStatusPage: true,
      createdById: input.adminId,
    },
  });

  for (const [idx, service] of input.services.slice(0, 3).entries()) {
    const win = idx < 2 ? activeWindow : upcomingWindow;
    await prisma.maintenanceWindowService.create({
      data: {
        windowId: win.id,
        serviceId: service.id,
        startsAt: win.startsAt,
        endsAt: win.endsAt,
      },
    });
  }

  const suppressedIncident = input.incidents.find(item => item.status === 'SUPPRESSED');
  if (suppressedIncident) {
    await prisma.incident.update({
      where: { id: suppressedIncident.id },
      data: { maintenanceWindowId: activeWindow.id },
    });
  }

  const defaultNoiseDef = { schemaVersion: 1 };
  const globalVersion = await prisma.noiseControlPolicyVersion.create({
    data: {
      scopeKey: 'GLOBAL',
      serviceId: null,
      versionNumber: 1,
      schemaVersion: 1,
      mode: 'ON',
      definition: defaultNoiseDef,
      pipelineOrder: 'ON',
      checksum: sha256(JSON.stringify({ mode: 'ON', definition: defaultNoiseDef })),
      policyRevision: 1,
      origin: 'PUBLISH',
      publishedById: input.adminId,
    },
  });

  await prisma.noiseControlPolicy.create({
    data: {
      scopeKey: 'GLOBAL',
      serviceId: null,
      mode: 'ON',
      pipelineOrder: 'ON',
      definition: defaultNoiseDef,
      revision: 1,
      updatedById: input.adminId,
      activeVersionId: globalVersion.id,
    },
  });

  if (input.services[0]) {
    const svcScope = `SERVICE:${input.services[0].id}`;
    const svcVersion = await prisma.noiseControlPolicyVersion.create({
      data: {
        scopeKey: svcScope,
        serviceId: input.services[0].id,
        versionNumber: 1,
        schemaVersion: 1,
        mode: 'SHADOW',
        definition: defaultNoiseDef,
        pipelineOrder: 'SHADOW',
        checksum: sha256(JSON.stringify({ mode: 'SHADOW', definition: defaultNoiseDef })),
        policyRevision: 1,
        origin: 'PUBLISH',
        publishedById: input.adminId,
      },
    });

    await prisma.noiseControlPolicy.create({
      data: {
        scopeKey: svcScope,
        serviceId: input.services[0].id,
        mode: 'SHADOW',
        pipelineOrder: 'SHADOW',
        definition: defaultNoiseDef,
        revision: 1,
        updatedById: input.adminId,
        activeVersionId: svcVersion.id,
      },
    });
  }

  await prisma.suppressionRule.createMany({
    data: [
      {
        name: 'Suppress Staging Synthetic Probes',
        description: 'Silence ephemeral Canary probes firing inside staging clusters.',
        serviceId: input.services[0]?.id ?? null,
        matchers: [{ field: 'label', key: 'env', op: 'eq', value: 'staging' }],
        effect: 'SUPPRESS',
        coversCritical: false,
        ownerId: input.adminId,
        enabled: true,
        origin: 'MANUAL',
        createdById: input.adminId,
      },
      {
        name: 'Downgrade Info-Only Disk Telemetry',
        description: 'Reduce informational disk watermark warnings to LOW urgency.',
        serviceId: input.services[1]?.id ?? null,
        matchers: [{ field: 'severity', op: 'eq', value: 'info' }],
        effect: 'DOWNGRADE',
        downgradeUrgency: 'LOW',
        coversCritical: false,
        ownerId: input.adminId,
        enabled: true,
        origin: 'SUGGESTED',
        suggestion: { matchedAlertsLast30d: 42, incidentResolutionRate: 0.96 },
        createdById: input.adminId,
      },
    ],
  });

  if (input.services[0] && input.services[1] && input.services[2]) {
    await prisma.heartbeatMonitor.createMany({
      data: [
        {
          name: 'Settlement Reconciliation Cron',
          description: 'Expects ping every 5 minutes from nightly/hourly settlement worker.',
          serviceId: input.services[0].id,
          tokenHash: sha256('seed-hb-settlement-token'),
          tokenPrefix: 'hb_settl',
          intervalSeconds: 300,
          graceSeconds: 60,
          urgency: 'HIGH',
          enabled: true,
          state: 'HEALTHY',
          lastPingAt: minutesFrom(new Date(), -2),
          createdById: input.adminId,
        },
        {
          name: 'Audit Log Compaction Job',
          description: 'Monitors hourly archive compaction heartbeat.',
          serviceId: input.services[1].id,
          tokenHash: sha256('seed-hb-audit-token'),
          tokenPrefix: 'hb_audit',
          intervalSeconds: 3600,
          graceSeconds: 300,
          urgency: 'MEDIUM',
          enabled: true,
          state: 'LATE',
          lastPingAt: minutesFrom(new Date(), -68),
          missingSince: minutesFrom(new Date(), -3),
          createdById: input.adminId,
        },
        {
          name: 'Search Reindex Scheduler',
          description: 'Missing heartbeat sample triggering alert detection.',
          serviceId: input.services[2].id,
          tokenHash: sha256('seed-hb-search-token'),
          tokenPrefix: 'hb_srch1',
          intervalSeconds: 600,
          graceSeconds: 120,
          urgency: 'HIGH',
          enabled: true,
          state: 'MISSING',
          lastPingAt: hoursAgo(2),
          missingSince: minutesFrom(new Date(), -108),
          lastIncidentId: input.incidents[0]?.id ?? null,
          createdById: input.adminId,
        },
      ],
    });
  }

  const decisionSpecs = [
    {
      control: 'SUPPRESSION',
      action: 'SUPPRESS',
      mode: 'ON',
      applied: true,
      reason: 'Matched staging synthetic probe suppression rule',
    },
    {
      control: 'CONTENT_DEDUP',
      action: 'APPEND',
      mode: 'ON',
      applied: true,
      reason: 'Folded duplicate latency alert into active incident',
    },
    {
      control: 'FLAPPING',
      action: 'DOWNGRADE',
      mode: 'SHADOW',
      applied: false,
      reason: 'Observed 4 open/resolve transitions within 20 minutes',
    },
    {
      control: 'MAINTENANCE',
      action: 'HOLD',
      mode: 'ON',
      applied: true,
      reason: 'Held alert inside active database maintenance window',
    },
  ] as const;

  for (const [idx, spec] of decisionSpecs.entries()) {
    const svc = input.services.at(idx % input.services.length);
    const inc = input.incidents.at(idx % input.incidents.length);
    if (!svc) continue;
    await prisma.prePagingDecision.create({
      data: {
        serviceId: svc.id,
        incidentId: inc?.id ?? null,
        control: spec.control,
        action: spec.action,
        mode: spec.mode,
        applied: spec.applied,
        sourceName: 'Prometheus Alertmanager',
        reason: spec.reason,
        evidence: { signalCount: 3 + idx, windowMinutes: 15 },
        createdAt: hoursAgo(idx * 2 + 1),
      },
    });
  }

  // Unattached / suppressed alerts for Alert Explorer and noise analysis
  for (const [idx, svc] of input.services.slice(0, 4).entries()) {
    await prisma.alert.create({
      data: {
        serviceId: svc.id,
        incidentId: null,
        status: idx % 2 === 0 ? 'SUPPRESSED' : 'RESOLVED',
        severity: idx % 2 === 0 ? 'warning' : 'info',
        resourceKey: `pod/${svc.name.toLowerCase().replace(/\s+/g, '-')}-canary-${idx + 1}`,
        labels: { env: idx % 2 === 0 ? 'staging' : 'production', region: 'us-east-1' },
        fingerprintHash: sha256(`unattached-alert-${svc.id}-${idx}`).slice(0, 32),
        dedupKey: `suppressed-canary-${svc.id}-${idx}`,
        payload: {
          source: 'prometheus',
          alertname: 'CanaryLatencyProbe',
          summary: `Suppressed noisy probe on ${svc.name}`,
        },
        createdAt: hoursAgo(idx + 1),
      },
    });
  }

  const changeSpecs = [
    {
      kind: 'DEPLOY',
      summary: 'Deploy api-gateway v2.48.0 (connection pool tuning)',
      version: 'v2.48.0',
      component: 'api-gateway',
      riskScore: 0.72,
    },
    {
      kind: 'CONFIG',
      summary: 'Raise Redis maxclients & circuit-breaker timeout',
      version: 'cfg-918',
      component: 'cache-cluster',
      riskScore: 0.44,
    },
    {
      kind: 'FEATURE_FLAG',
      summary: 'Enable adaptive_retry_backoff to 25% traffic',
      version: 'ff-v12',
      component: 'checkout-service',
      riskScore: 0.35,
    },
    {
      kind: 'INFRA',
      summary: 'Migrate us-east-1 NAT gateway egress pool',
      version: 'tf-2026.12',
      component: 'network-edge',
      riskScore: 0.84,
    },
    {
      kind: 'DEPLOY',
      summary: 'Deploy auth-worker v4.11.2 (JWT leeway fix)',
      version: 'v4.11.2',
      component: 'auth-worker',
      riskScore: 0.18,
    },
    {
      kind: 'CONFIG',
      summary: 'Update Kafka consumer prefetch buffer size',
      version: 'cfg-920',
      component: 'event-ingestor',
      riskScore: 0.56,
    },
  ] as const;

  for (const [idx, spec] of changeSpecs.entries()) {
    const svc = input.services.at(idx % input.services.length);
    if (!svc) continue;
    await prisma.changeEvent.create({
      data: {
        serviceId: svc.id,
        source: idx % 2 === 0 ? 'github-actions' : 'terraform-cloud',
        kind: spec.kind,
        summary: spec.summary,
        version: spec.version,
        component: spec.component,
        labels: { env: 'production', actor: 'ci-bot' },
        url: `https://github.com/opsknight-demo/platform/releases/tag/${spec.version}`,
        dedupKey: `seed-change-${idx}-${spec.version}`,
        occurredAt: hoursAgo(idx * 3 + 1),
        riskScore: spec.riskScore,
        riskEvidence: { recentIncidentsOnService: 2, blastRadiusServices: 3 },
        riskComputedAt: hoursAgo(idx * 3 + 1),
      },
    });
  }
}

async function seedRunbookAutomation(input: {
  adminId: string;
  teams: SeedTeamRef[];
  services: SeedServiceRef[];
  incidents: SeedIncidentRef[];
}) {
  const now = new Date();
  const prodUs = await prisma.runbookAgent.create({
    data: {
      name: 'prod-runner-us-east-1',
      hostname: 'runner-use1-01.internal',
      status: 'ONLINE',
      enrolledAt: daysAgo(14),
      lastHeartbeatAt: minutesFrom(now, -1),
      version: '1.14.2',
      platform: 'linux/amd64',
      labels: { env: 'prod', region: 'us-east-1', runtime: 'systemd' },
      capabilities: ['systemd', 'linux_diagnostics', 'docker', 'kubernetes', 'http'],
      capabilityReport: ['systemd', 'linux_diagnostics', 'docker', 'kubernetes'],
      createdById: input.adminId,
    },
  });

  const prodEu = await prisma.runbookAgent.create({
    data: {
      name: 'prod-runner-eu-west-1',
      hostname: 'runner-euw1-01.internal',
      status: 'ONLINE',
      enrolledAt: daysAgo(10),
      lastHeartbeatAt: minutesFrom(now, -2),
      version: '1.14.2',
      platform: 'linux/amd64',
      labels: { env: 'prod', region: 'eu-west-1', runtime: 'kubernetes' },
      capabilities: ['kubernetes', 'linux_diagnostics', 'http'],
      createdById: input.adminId,
    },
  });

  const stagingAgent = await prisma.runbookAgent.create({
    data: {
      name: 'staging-runner-01',
      hostname: 'runner-stg-01.internal',
      status: 'DEGRADED',
      enrolledAt: daysAgo(7),
      lastHeartbeatAt: minutesFrom(now, -9),
      version: '1.13.9',
      platform: 'linux/amd64',
      labels: { env: 'staging', region: 'us-east-1' },
      capabilities: ['docker', 'linux_diagnostics'],
      spoolDepth: 2,
      lastError: 'Intermittent Docker socket latency (>1200ms)',
      createdById: input.adminId,
    },
  });

  await prisma.runbookAgent.create({
    data: {
      name: 'dr-standby-runner',
      hostname: 'runner-dr-01.internal',
      status: 'OFFLINE',
      enrolledAt: daysAgo(30),
      lastHeartbeatAt: hoursAgo(6),
      version: '1.13.5',
      platform: 'linux/arm64',
      labels: { env: 'dr', region: 'us-west-2' },
      capabilities: ['systemd', 'http'],
      createdById: input.adminId,
    },
  });

  const corePool = await prisma.runbookAgentPool.create({
    data: {
      name: 'Production Core Runners',
      description: 'Highly available regional runners for automated triage and approved recovery.',
      mode: 'SHARED_TARGET',
      matchLabels: { env: 'prod' },
      createdById: input.adminId,
      members: {
        create: [
          { agentId: prodUs.id, source: 'EXPLICIT' },
          { agentId: prodEu.id, source: 'LABEL_MATCH' },
        ],
      },
    },
  });

  await prisma.runbookAgentPool.create({
    data: {
      name: 'Edge & Staging Hosts',
      description: 'Targeted host diagnostics pool.',
      mode: 'LOCAL_HOSTS',
      matchLabels: { region: 'us-east-1' },
      createdById: input.adminId,
      members: {
        create: [
          { agentId: prodUs.id, source: 'EXPLICIT' },
          { agentId: stagingAgent.id, source: 'EXPLICIT' },
        ],
      },
    },
  });

  await prisma.runbookSecret.create({
    data: {
      name: 'K8S_READONLY_TOKEN',
      valueEncrypted: sha256('seed-secret-placeholder'),
      description: 'Scoped service-account token used for read-only pod & deployment inspection.',
      createdById: input.adminId,
    },
  });

  const recoveryDef = {
    steps: [
      {
        key: 'baseline',
        name: 'Capture baseline diagnostics',
        type: 'LINUX_DIAGNOSTICS',
        riskClass: 'READ_ONLY',
        config: { diagnostic: 'summary' },
      },
      {
        key: 'status',
        name: 'Check systemd unit status',
        type: 'SYSTEMD',
        riskClass: 'READ_ONLY',
        config: { action: 'status', unit: '${{ inputs.unit_name }}' },
      },
      {
        key: 'restart',
        name: 'Restart degraded service',
        type: 'SYSTEMD',
        riskClass: 'NON_IDEMPOTENT',
        requiresApproval: true,
        config: { action: 'restart', unit: '${{ inputs.unit_name }}' },
      },
      {
        key: 'verify',
        name: 'Verify unit health',
        type: 'SYSTEMD',
        riskClass: 'READ_ONLY',
        config: { action: 'status', unit: '${{ inputs.unit_name }}' },
      },
    ],
  };

  const k8sDef = {
    steps: [
      {
        key: 'inspect',
        name: 'Inspect deployment rollout',
        type: 'KUBERNETES',
        riskClass: 'READ_ONLY',
        config: { action: 'get', namespace: '${{ inputs.namespace }}', resource: 'deployment' },
      },
      {
        key: 'restart',
        name: 'Rollout restart deployment',
        type: 'KUBERNETES',
        riskClass: 'NON_IDEMPOTENT',
        requiresApproval: true,
        config: { action: 'rollout-restart', namespace: '${{ inputs.namespace }}' },
      },
    ],
  };

  const diagDef = {
    steps: [
      {
        key: 'summary',
        name: 'Collect host CPU, memory, and socket snapshot',
        type: 'LINUX_DIAGNOSTICS',
        riskClass: 'READ_ONLY',
        config: { diagnostic: 'summary' },
      },
      {
        key: 'probe',
        name: 'Verify downstream HTTPS health endpoint',
        type: 'HTTP',
        riskClass: 'READ_ONLY',
        config: { method: 'GET', url: 'https://status.opsknight.local/healthz' },
      },
    ],
  };

  const rbRecovery = await prisma.runbook.create({
    data: {
      name: 'Linux Service Safe Recovery',
      slug: 'linux-service-safe-recovery',
      description:
        'Captures host diagnostics, waits for responder approval, and restarts the affected unit.',
      createdById: input.adminId,
      ownerTeamId: input.teams[0]?.id ?? null,
      tags: ['linux', 'systemd', 'remediation'],
    },
  });

  const rbRecoveryPub = await prisma.runbookVersion.create({
    data: {
      runbookId: rbRecovery.id,
      version: 1,
      state: 'PUBLISHED',
      definition: recoveryDef,
      checksum: sha256(JSON.stringify(recoveryDef)),
      createdById: input.adminId,
      publishedById: input.adminId,
      publishedAt: daysAgo(8),
      inputs: {
        create: [
          {
            key: 'unit_name',
            label: 'Systemd unit name',
            type: 'STRING',
            required: true,
            defaultValue: 'api-gateway.service',
            description: 'Target Linux systemd service unit to inspect and restart.',
            sequence: 0,
          },
        ],
      },
    },
  });

  await prisma.runbook.update({
    where: { id: rbRecovery.id },
    data: { publishedVersionId: rbRecoveryPub.id },
  });

  const rbK8s = await prisma.runbook.create({
    data: {
      name: 'Kubernetes Deployment Restart',
      slug: 'kubernetes-deployment-restart',
      description:
        'Inspects pod readiness and triggers a controlled rollout restart after approval.',
      createdById: input.adminId,
      ownerTeamId: input.teams[1]?.id ?? null,
      tags: ['kubernetes', 'rollout'],
    },
  });

  const rbK8sPub = await prisma.runbookVersion.create({
    data: {
      runbookId: rbK8s.id,
      version: 1,
      state: 'PUBLISHED',
      definition: k8sDef,
      checksum: sha256(JSON.stringify(k8sDef)),
      createdById: input.adminId,
      publishedById: input.adminId,
      publishedAt: daysAgo(5),
      inputs: {
        create: [
          {
            key: 'namespace',
            label: 'Kubernetes namespace',
            type: 'STRING',
            required: true,
            defaultValue: 'production',
            sequence: 0,
          },
        ],
      },
    },
  });

  await prisma.runbook.update({
    where: { id: rbK8s.id },
    data: { publishedVersionId: rbK8sPub.id },
  });

  const rbDiag = await prisma.runbook.create({
    data: {
      name: 'Auto-Triage Host & HTTP Diagnostics',
      slug: 'auto-triage-host-http-diagnostics',
      description: 'Read-only evidence gathering executed automatically on P1/high-urgency alerts.',
      createdById: input.adminId,
      ownerTeamId: input.teams[0]?.id ?? null,
      tags: ['diagnostics', 'auto-triage'],
    },
  });

  const rbDiagPub = await prisma.runbookVersion.create({
    data: {
      runbookId: rbDiag.id,
      version: 1,
      state: 'PUBLISHED',
      definition: diagDef,
      checksum: sha256(JSON.stringify(diagDef)),
      createdById: input.adminId,
      publishedById: input.adminId,
      publishedAt: daysAgo(6),
    },
  });

  await prisma.runbook.update({
    where: { id: rbDiag.id },
    data: { publishedVersionId: rbDiagPub.id },
  });

  // Draft-only runbook to populate Draft filter state
  const rbDraft = await prisma.runbook.create({
    data: {
      name: 'Database Replica Promotion Drill',
      slug: 'database-replica-promotion-drill',
      description: 'Draft failover procedure awaiting peer review before publishing.',
      createdById: input.adminId,
      ownerTeamId: input.teams[2]?.id ?? null,
      tags: ['postgres', 'failover'],
    },
  });

  const rbDraftVer = await prisma.runbookVersion.create({
    data: {
      runbookId: rbDraft.id,
      version: 1,
      state: 'DRAFT',
      definition: diagDef,
      checksum: sha256(JSON.stringify(diagDef)),
      createdById: input.adminId,
    },
  });

  await prisma.runbook.update({
    where: { id: rbDraft.id },
    data: { draftVersionId: rbDraftVer.id },
  });

  const svc0 = input.services[0];
  let bindingId: string | null = null;
  let triggerId: string | null = null;
  if (svc0) {
    const binding = await prisma.serviceAutomationRule.create({
      data: {
        name: 'Auto-collect P1 diagnostics',
        serviceId: svc0.id,
        runbookId: rbDiag.id,
        runbookVersionId: rbDiagPub.id,
        enabled: true,
        mode: 'AUTOMATIC',
        versionStrategy: 'LATEST_PUBLISHED',
        defaultAgentPoolId: corePool.id,
        createdById: input.adminId,
      },
    });
    bindingId = binding.id;

    const trigger = await prisma.runbookTrigger.create({
      data: {
        bindingId: binding.id,
        event: 'INCIDENT_CREATED',
        conditionLogic: 'AND',
        enabled: true,
        createdById: input.adminId,
        conditions: {
          create: [{ field: 'incident.urgency', operator: 'EQUALS', value: 'HIGH', sequence: 0 }],
        },
      },
    });
    triggerId = trigger.id;
  }

  // Seed diverse executions across SUCCEEDED, WAITING_APPROVAL, FAILED, RUNNING
  if (input.incidents[0] && svc0) {
    await prisma.runbookExecution.create({
      data: {
        runbookId: rbDiag.id,
        runbookVersionId: rbDiagPub.id,
        incidentId: input.incidents[0].id,
        serviceId: svc0.id,
        bindingId,
        triggerId,
        status: 'SUCCEEDED',
        startedAt: hoursAgo(5),
        completedAt: minutesFrom(hoursAgo(5), 2),
        deadlineAt: hoursAgo(4),
        triggeredByType: 'TRIGGER',
        triggeredByUserId: input.adminId,
        definitionChecksum: rbDiagPub.checksum,
        resolvedTargetAgentId: prodUs.id,
        resolvedTargetAgentPoolId: corePool.id,
        steps: {
          create: [
            {
              stepKey: 'summary',
              sequence: 0,
              name: 'Collect host CPU, memory, and socket snapshot',
              type: 'LINUX_DIAGNOSTICS',
              riskClass: 'READ_ONLY',
              status: 'SUCCEEDED',
              startedAt: hoursAgo(5),
              completedAt: minutesFrom(hoursAgo(5), 1),
              outputPreview: 'loadavg=4.12 mem_used=71% tcp_time_wait=1840',
              attemptCount: 1,
            },
            {
              stepKey: 'probe',
              sequence: 1,
              name: 'Verify downstream HTTPS health endpoint',
              type: 'HTTP',
              riskClass: 'READ_ONLY',
              status: 'SUCCEEDED',
              startedAt: minutesFrom(hoursAgo(5), 1),
              completedAt: minutesFrom(hoursAgo(5), 2),
              outputPreview: 'HTTP 200 OK (42ms)',
              attemptCount: 1,
            },
          ],
        },
      },
    });

    await prisma.runbookExecution.create({
      data: {
        runbookId: rbRecovery.id,
        runbookVersionId: rbRecoveryPub.id,
        incidentId: input.incidents[0].id,
        serviceId: svc0.id,
        status: 'WAITING_APPROVAL',
        startedAt: minutesFrom(now, -8),
        deadlineAt: minutesFrom(now, 52),
        triggeredByType: 'USER',
        triggeredByUserId: input.adminId,
        inputValues: { unit_name: 'api-gateway.service' },
        definitionChecksum: rbRecoveryPub.checksum,
        resolvedTargetAgentId: prodUs.id,
        resolvedTargetAgentPoolId: corePool.id,
        steps: {
          create: [
            {
              stepKey: 'baseline',
              sequence: 0,
              name: 'Capture baseline diagnostics',
              type: 'LINUX_DIAGNOSTICS',
              riskClass: 'READ_ONLY',
              status: 'SUCCEEDED',
              startedAt: minutesFrom(now, -8),
              completedAt: minutesFrom(now, -7),
              outputPreview: 'api-gateway RSS=1.84GB open_fds=4012/4096',
              attemptCount: 1,
            },
            {
              stepKey: 'status',
              sequence: 1,
              name: 'Check systemd unit status',
              type: 'SYSTEMD',
              riskClass: 'READ_ONLY',
              status: 'SUCCEEDED',
              startedAt: minutesFrom(now, -7),
              completedAt: minutesFrom(now, -6),
              outputPreview: 'active (running) — memory high watermark warning',
              attemptCount: 1,
            },
            {
              stepKey: 'restart',
              sequence: 2,
              name: 'Restart degraded service',
              type: 'SYSTEMD',
              riskClass: 'NON_IDEMPOTENT',
              status: 'WAITING_APPROVAL',
              requiresApproval: true,
            },
            {
              stepKey: 'verify',
              sequence: 3,
              name: 'Verify unit health',
              type: 'SYSTEMD',
              riskClass: 'READ_ONLY',
              status: 'PENDING',
            },
          ],
        },
      },
    });
  }

  if (input.incidents[1] && input.services[1]) {
    await prisma.runbookExecution.create({
      data: {
        runbookId: rbK8s.id,
        runbookVersionId: rbK8sPub.id,
        incidentId: input.incidents[1].id,
        serviceId: input.services[1].id,
        status: 'FAILED',
        startedAt: hoursAgo(10),
        completedAt: minutesFrom(hoursAgo(10), 4),
        deadlineAt: hoursAgo(9),
        triggeredByType: 'USER',
        triggeredByUserId: input.adminId,
        failureCode: 'COMMAND_TIMEOUT',
        failureMessage: 'kubectl rollout status exceeded 180s deadline waiting on pod readiness.',
        inputValues: { namespace: 'production' },
        definitionChecksum: rbK8sPub.checksum,
        resolvedTargetAgentId: prodEu.id,
        resolvedTargetAgentPoolId: corePool.id,
        steps: {
          create: [
            {
              stepKey: 'inspect',
              sequence: 0,
              name: 'Inspect deployment rollout',
              type: 'KUBERNETES',
              riskClass: 'READ_ONLY',
              status: 'SUCCEEDED',
              startedAt: hoursAgo(10),
              completedAt: minutesFrom(hoursAgo(10), 1),
              outputPreview: '2/4 replicas ready',
              attemptCount: 1,
            },
            {
              stepKey: 'restart',
              sequence: 1,
              name: 'Rollout restart deployment',
              type: 'KUBERNETES',
              riskClass: 'NON_IDEMPOTENT',
              status: 'FAILED',
              requiresApproval: true,
              approvedById: input.adminId,
              approvedAt: minutesFrom(hoursAgo(10), 1),
              startedAt: minutesFrom(hoursAgo(10), 1),
              completedAt: minutesFrom(hoursAgo(10), 4),
              errorCode: 'COMMAND_TIMEOUT',
              errorMessage: 'Pod readiness probe failed after 3 attempts.',
              attemptCount: 1,
            },
          ],
        },
      },
    });
  }

  if (input.incidents[2] && input.services[2]) {
    await prisma.runbookExecution.create({
      data: {
        runbookId: rbDiag.id,
        runbookVersionId: rbDiagPub.id,
        incidentId: input.incidents[2].id,
        serviceId: input.services[2].id,
        status: 'RUNNING',
        startedAt: minutesFrom(now, -2),
        deadlineAt: minutesFrom(now, 58),
        triggeredByType: 'API',
        triggeredByUserId: input.adminId,
        definitionChecksum: rbDiagPub.checksum,
        resolvedTargetAgentId: prodUs.id,
        steps: {
          create: [
            {
              stepKey: 'summary',
              sequence: 0,
              name: 'Collect host CPU, memory, and socket snapshot',
              type: 'LINUX_DIAGNOSTICS',
              riskClass: 'READ_ONLY',
              status: 'RUNNING',
              startedAt: minutesFrom(now, -2),
              attemptCount: 1,
            },
          ],
        },
      },
    });
  }

  return { rbRecovery, rbK8s, rbDiag, corePool, prodUs };
}

async function seedGovernanceAndInsights(input: {
  adminId: string;
  activeUsers: SeedUserRef[];
  teams: SeedTeamRef[];
  schedules: SeedScheduleRef[];
  services: SeedServiceRef[];
  incidents: SeedIncidentRef[];
  businessServiceIds: string[];
}) {
  // Major incident & incident command roles
  const primaryIncident =
    input.incidents.find(item => item.status !== 'RESOLVED') ?? input.incidents[0];
  if (primaryIncident) {
    await prisma.incident.update({
      where: { id: primaryIncident.id },
      data: {
        majorDeclaredAt: hoursAgo(2),
        majorDeclaredById: input.adminId,
      },
    });
  }

  for (const [idx, incident] of input.incidents.slice(0, 4).entries()) {
    const cmdUser = input.activeUsers.at(idx % input.activeUsers.length)?.id ?? input.adminId;
    const opsUser = input.activeUsers.at((idx + 1) % input.activeUsers.length)?.id ?? input.adminId;
    const commsUser =
      input.activeUsers.at((idx + 2) % input.activeUsers.length)?.id ?? input.adminId;

    await prisma.incidentRoleAssignment.createMany({
      data: [
        {
          incidentId: incident.id,
          roleKey: 'COMMANDER',
          userId: cmdUser,
          assignedById: input.adminId,
        },
        {
          incidentId: incident.id,
          roleKey: 'OPS_LEAD',
          userId: opsUser,
          assignedById: input.adminId,
        },
        ...(idx === 0
          ? [
              {
                incidentId: incident.id,
                roleKey: 'COMMS_LEAD',
                userId: commsUser,
                assignedById: input.adminId,
              },
            ]
          : []),
      ],
    });
  }

  if (input.services[0]) {
    await prisma.userIncidentSubscription.create({
      data: {
        userId: input.adminId,
        scope: 'SERVICE',
        serviceId: input.services[0].id,
        urgencies: ['HIGH', 'MEDIUM'],
        events: ['TRIGGERED', 'ACKNOWLEDGED', 'RESOLVED'],
        channels: ['EMAIL', 'SLACK'],
      },
    });
  }

  // On-call cover requests
  const sched0 = input.schedules[0];
  if (sched0 && sched0.layerUserIds.length >= 2) {
    const reqUser = sched0.layerUserIds[0] ?? input.adminId;
    const targetUser = sched0.layerUserIds[1] ?? input.adminId;
    await prisma.onCallCoverRequest.createMany({
      data: [
        {
          scheduleId: sched0.id,
          requesterId: reqUser,
          targetUserId: targetUser,
          start: minutesFrom(new Date(), 60 * 48),
          end: minutesFrom(new Date(), 60 * 60),
          note: 'Doctor appointment — requesting evening primary shift swap.',
          status: 'REQUESTED',
        },
        {
          scheduleId: sched0.id,
          requesterId: targetUser,
          targetUserId: reqUser,
          start: hoursAgo(48),
          end: hoursAgo(36),
          note: 'Travel window cover — thank you!',
          status: 'ACCEPTED',
          acceptedById: reqUser,
          respondedAt: hoursAgo(50),
        },
      ],
    });
  }

  // Custom Roles, Access Grants & Access Requests
  const commanderRole = await prisma.customRole.create({
    data: {
      name: 'Incident Commander',
      description: 'Cross-service responder permissions plus runbook execution and reports.',
      capabilities: [
        'incident.create.all',
        'incident.read.all',
        'incident.acknowledge.scoped',
        'incident.resolve.scoped',
        'runbook.execute',
        'report.read',
      ],
      createdById: input.adminId,
    },
  });

  await prisma.customRole.create({
    data: {
      name: 'Compliance & Audit Reviewer',
      description: 'Read-only access to compliance checks, audit history, and privacy exports.',
      capabilities: [
        'audit.read',
        'audit.export',
        'compliance.read',
        'compliance.evidence.read',
        'privacy.read',
        'report.read',
      ],
      createdById: input.adminId,
    },
  });

  const requester = input.activeUsers.at(1) ?? input.activeUsers[0];
  if (requester) {
    await prisma.user.update({
      where: { id: requester.id },
      data: { customRoleId: commanderRole.id },
    });

    await prisma.accessGrant.create({
      data: {
        userId: requester.id,
        source: 'REQUEST',
        role: 'RESPONDER',
        teamId: input.teams[0]?.id ?? null,
        teamRole: 'ADMIN',
        reason: 'Primary release captain coverage during Q4 migration week.',
        grantedById: input.adminId,
        expiresAt: minutesFrom(new Date(), 60 * 24 * 3),
      },
    });
  }

  const pendingUser = input.activeUsers.at(2) ?? input.activeUsers[0];
  if (pendingUser && input.teams[0]) {
    await prisma.accessRequest.create({
      data: {
        requesterId: pendingUser.id,
        kind: 'TEAM_ROLE',
        teamId: input.teams[0].id,
        requestedTeamRole: 'ADMIN',
        reason: 'Need elevated team escalation edit access while covering on-call rotation.',
        durationMinutes: 720,
        originPath: '/settings/escalation-policies',
        requiredCapability: 'operations.manage',
        status: 'PENDING',
        expiresAt: minutesFrom(new Date(), 60 * 24 * 7),
      },
    });
  }

  // Dashboards, Widgets & Report Schedule
  const execDashboard = await prisma.dashboard.create({
    data: {
      name: 'Executive Reliability Overview',
      description: 'Service SLO posture, incident volume, and SLA attainment across tiers.',
      visibility: 'PUBLIC',
      isDefault: true,
      layout: { metricsVersion: 2 },
      config: { filters: 'range=30d', refreshSeconds: 300, metricsVersion: 2 },
      userId: input.adminId,
      teamId: input.teams[0]?.id ?? null,
      widgets: {
        create: [
          {
            widgetType: 'number',
            metricKey: 'openNow',
            title: 'Open incidents',
            position: { x: 0, y: 0, w: 3, h: 2 },
            config: {},
          },
          {
            widgetType: 'number',
            metricKey: 'incidents',
            title: 'Total incidents (30d)',
            position: { x: 3, y: 0, w: 3, h: 2 },
            config: {},
          },
          {
            widgetType: 'gauge',
            metricKey: 'ackSla',
            title: 'Ack SLA attainment',
            position: { x: 6, y: 0, w: 3, h: 2 },
            config: { viz: 'gauge', target: 95 },
          },
          {
            widgetType: 'gauge',
            metricKey: 'resolveSla',
            title: 'Resolve SLA attainment',
            position: { x: 9, y: 0, w: 3, h: 2 },
            config: { viz: 'gauge', target: 95 },
          },
          {
            widgetType: 'area',
            metricKey: 'incidentVolume',
            title: 'Incident trend',
            position: { x: 0, y: 2, w: 8, h: 4 },
            config: { viz: 'area' },
          },
          {
            widgetType: 'number',
            metricKey: 'bizImpactedServices',
            title: 'Impacted business services',
            position: { x: 8, y: 2, w: 4, h: 4 },
            config: {},
          },
          {
            widgetType: 'table',
            metricKey: 'serviceTable',
            title: 'Service breakdown',
            position: { x: 0, y: 6, w: 12, h: 4 },
            config: { viz: 'table' },
          },
        ],
      },
    },
  });

  await prisma.dashboard.create({
    data: {
      name: 'Operations Command Center',
      description: 'Live on-call load, escalation depth, and noisy alert sources.',
      visibility: 'TEAM',
      isDefault: false,
      layout: { metricsVersion: 2 },
      config: { filters: 'range=7d', refreshSeconds: 60, metricsVersion: 2 },
      userId: input.adminId,
      teamId: input.teams[0]?.id ?? null,
      widgets: {
        create: [
          {
            widgetType: 'number',
            metricKey: 'escalationRate',
            position: { x: 0, y: 0, w: 4, h: 2 },
            config: {},
          },
          {
            widgetType: 'number',
            metricKey: 'afterHoursRate',
            position: { x: 4, y: 0, w: 4, h: 2 },
            config: {},
          },
          {
            widgetType: 'number',
            metricKey: 'changeLinkedRate',
            position: { x: 8, y: 0, w: 4, h: 2 },
            config: {},
          },
          {
            widgetType: 'hbar',
            metricKey: 'noisyServices',
            position: { x: 0, y: 2, w: 12, h: 4 },
            config: { viz: 'hbar' },
          },
        ],
      },
    },
  });

  await prisma.reportSchedule.create({
    data: {
      dashboardId: execDashboard.id,
      ownerId: input.adminId,
      cadence: 'WEEKLY',
      hour: 9,
      weekday: 1,
      timeZone: 'UTC',
      filters: 'range=7d',
      recipientUserIds: [input.adminId],
      enabled: true,
      nextRunAt: minutesFrom(new Date(), 60 * 24 * 3),
      lastRunAt: daysAgo(4),
      lastStatus: 'SENT',
      aiSummary: true,
    },
  });

  // Auto-Investigation Policy & Decisions + Squire Service Policies
  const autoInvDef = {
    rules: [
      {
        id: 'p1-p2',
        label: 'P1 or P2 critical triage',
        enabled: true,
        match: { priority: { in: ['P1', 'P2'] } },
        action: {
          depth: 'INVESTIGATE',
          startDelaySeconds: 20,
          onlyIfStillOpen: true,
          delivery: {
            targets: ['ALERT_THREAD', 'WAR_ROOM'],
            content: 'VERDICT',
            updates: 'EDIT_IN_PLACE',
            minConfidence: 0,
            suppressInconclusive: false,
            suppressIfResolved: true,
            maxPostsPerHour: 6,
          },
        },
      },
      {
        id: 'high-urgency',
        label: 'High urgency escalation summary',
        enabled: true,
        match: { urgency: { in: ['HIGH'] } },
        action: {
          depth: 'ESCALATING',
          startDelaySeconds: 20,
          onlyIfStillOpen: true,
          delivery: {
            targets: ['ALERT_THREAD'],
            content: 'VERDICT',
            updates: 'EDIT_IN_PLACE',
            minConfidence: 0,
            suppressInconclusive: true,
            suppressIfResolved: true,
            maxPostsPerHour: 6,
          },
        },
      },
    ],
    extraction: [],
    stormCap: { maxRuns: 30, windowMinutes: 10 },
  };

  const autoInvPolicy = await prisma.autoInvestigationPolicy.create({
    data: {
      scopeKey: 'WORKSPACE',
      mode: 'ON',
      inheritParent: false,
      definition: autoInvDef,
      revision: 1,
      updatedById: input.adminId,
    },
  });

  for (const [idx, incident] of input.incidents.slice(0, 3).entries()) {
    await prisma.autoInvestigationDecision.create({
      data: {
        incidentId: incident.id,
        policyId: autoInvPolicy.id,
        policyRevision: 1,
        scopeKey: 'WORKSPACE',
        ruleId: idx === 0 ? 'p1-p2' : 'high-urgency',
        mode: 'ON',
        trigger: 'OPENED',
        depth: idx === 0 ? 'INVESTIGATE' : 'ESCALATING',
        ranDepth: idx === 0 ? 'INVESTIGATE' : 'SUMMARY',
        urgency: incident.urgency,
        priority: incident.priority,
        facts: {
          incidentId: incident.id,
          urgency: incident.urgency,
          priority: incident.priority,
          severity: 'critical',
          rawSeverity: 'critical',
          source: 'prometheus',
          serviceId: incident.serviceId,
          teamId: input.teams[0]?.id ?? null,
          environment: 'production',
          labels: { env: 'production' },
          trigger: 'OPENED',
          storm: 'NONE',
          inMaintenance: false,
          visibility: 'PUBLIC',
          businessServiceIds: input.businessServiceIds.slice(0, 1),
        },
        estimatedCostMicros: 42000,
        costMicros: 36500 + idx * 4000,
        outcome: idx === 2 ? 'SKIPPED_BUDGET' : 'RAN',
        serviceId: incident.serviceId,
        teamId: input.teams[0]?.id ?? null,
        evidenceMs: 1850 + idx * 420,
        inputTokens: 6400 + idx * 900,
        cacheReadTokens: 3100,
        feedback: idx === 0 ? 'HELPFUL' : null,
        feedbackById: idx === 0 ? input.adminId : null,
        feedbackAt: idx === 0 ? hoursAgo(1) : null,
        createdAt: incident.createdAt,
        completedAt: minutesFrom(incident.createdAt, 1),
      },
    });
  }

  for (const svc of input.services.slice(0, 3)) {
    await prisma.squireServicePolicy.create({
      data: {
        serviceId: svc.id,
        briefingEnabled: true,
        nudgeAfterMinutes: 30,
        postmortemDraftEnabled: true,
        investigationEnabled: true,
      },
    });
  }

  if (sched0) {
    await prisma.squireHeadsUp.create({
      data: {
        userId: input.adminId,
        shiftKey: `${sched0.id}:${hoursAgo(24).toISOString().slice(0, 13)}`,
        channels: ['IN_APP', 'SLACK'],
        deliveredAt: hoursAgo(2),
      },
    });
  }

  // System Health Samples across last 12 hours
  for (let h = 11; h >= 0; h--) {
    const isDegraded = h === 4;
    await prisma.systemHealthSample.create({
      data: {
        at: hoursAgo(h),
        overall: isDegraded ? 'degraded' : 'healthy',
        scorePercent: isDegraded ? 87.5 : 100,
        failingCheckIds: isDegraded ? ['notification-worker-lag'] : [],
      },
    });
  }

  return { execDashboard, commanderRole };
}

async function clearDatabase() {
  const deleteOperations: Prisma.PrismaPromise<unknown>[] = [
    prisma.statusPageWebhook.deleteMany(),
    prisma.statusPageSubscriptionToken.deleteMany(),
    prisma.statusPageSubscription.deleteMany(),
    prisma.statusPageApiToken.deleteMany(),
    prisma.statusPageAnnouncement.deleteMany(),
    prisma.statusPageRouteOperation.deleteMany(),
    prisma.statusPageAsset.deleteMany(),
    prisma.statusPageSnapshot.deleteMany(),
    prisma.statusPageService.deleteMany(),
    prisma.statusPage.deleteMany(),
    prisma.serviceObjectiveSnapshot.deleteMany(),
    // Revisions are immutable: a DELETE trigger raises, and TRUNCATE does not fire it.
    prisma.$executeRaw`TRUNCATE TABLE "ServiceObjective" CASCADE`,
    prisma.sLASnapshot.deleteMany(),
    prisma.sLADefinition.deleteMany(),
    prisma.sLAPerformanceLog.deleteMany(),
    prisma.incidentMetricRollup.deleteMany(),
    prisma.metricRollup.deleteMany(),
    prisma.logEntry.deleteMany(),
    prisma.backgroundJob.deleteMany(),
    prisma.customFieldValue.deleteMany(),
    prisma.customField.deleteMany(),
    prisma.inAppNotification.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.incidentWatcher.deleteMany(),
    prisma.incidentTag.deleteMany(),
    prisma.tag.deleteMany(),
    prisma.incidentNote.deleteMany(),
    prisma.incidentEvent.deleteMany(),
    prisma.externalIssueLink.deleteMany(),
    prisma.actionItem.deleteMany(),
    prisma.postmortemVersion.deleteMany(),
    prisma.postmortemContributor.deleteMany(),
    prisma.postmortem.deleteMany(),
    prisma.incidentRoleAssignment.deleteMany(),
    prisma.userIncidentSubscription.deleteMany(),
    prisma.incidentBusinessServiceImpact.deleteMany(),
    prisma.businessServiceFollower.deleteMany(),
    prisma.businessServiceMember.deleteMany(),
    prisma.businessServiceReviewRun.deleteMany(),
    prisma.businessService.deleteMany(),
    prisma.serviceDependencyEdgeStats.deleteMany(),
    prisma.serviceDependency.deleteMany(),
    prisma.savedGraphView.deleteMany(),
    prisma.prePagingDecision.deleteMany(),
    prisma.correlationDecisionEvent.deleteMany(),
    prisma.correlationMember.deleteMany(),
    prisma.correlationGroup.deleteMany(),
    prisma.intelligencePolicyVersion.deleteMany(),
    prisma.intelligencePolicy.deleteMany(),
    prisma.intelligenceEvaluationRun.deleteMany(),
    prisma.intelligenceFeedback.deleteMany(),
    prisma.intelligenceFinding.deleteMany(),
    prisma.intelligencePattern.deleteMany(),
    prisma.intelligenceWorkItem.deleteMany(),
    prisma.intelligenceCursor.deleteMany(),
    prisma.intelligenceAnalysisSnapshot.deleteMany(),
    prisma.intelligenceDigestRun.deleteMany(),
    prisma.intelligenceDigestSettings.deleteMany(),
    prisma.intelligenceSettings.deleteMany(),
    prisma.squireProactiveNote.deleteMany(),
    prisma.squireChannelMessage.deleteMany(),
    prisma.squireBackgroundTurn.deleteMany(),
    prisma.squireMessage.deleteMany(),
    prisma.squireDialogueState.deleteMany(),
    prisma.squireConversation.deleteMany(),
    prisma.squireUserMemory.deleteMany(),
    prisma.squireUserSettings.deleteMany(),
    prisma.squireMemorySettings.deleteMany(),
    prisma.squireFeedback.deleteMany(),
    prisma.squireActionReceipt.deleteMany(),
    prisma.squireMcpInvestigation.deleteMany(),
    prisma.aiTokenReservation.deleteMany(),
    prisma.aiUsageBreakdownDay.deleteMany(),
    prisma.aiUsageUserDay.deleteMany(),
    prisma.aiUsageDay.deleteMany(),
    prisma.aiPromptGuidance.deleteMany(),
    prisma.aiResultCache.deleteMany(),
    prisma.aiBudget.deleteMany(),
    prisma.aiProviderBreaker.deleteMany(),
    prisma.aiProvider.deleteMany(),
    prisma.aiSettings.deleteMany(),
    prisma.noiseControlPolicy.deleteMany(),
    prisma.noiseControlPolicyVersion.deleteMany(),
    prisma.suppressionRule.deleteMany(),
    prisma.heartbeatMonitor.deleteMany(),
    prisma.changeServiceMapping.deleteMany(),
    prisma.changeEvent.deleteMany(),
    prisma.autoInvestigationDecision.deleteMany(),
    prisma.autoInvestigationPolicy.deleteMany(),
    prisma.squireServicePolicy.deleteMany(),
    prisma.squireHeadsUp.deleteMany(),
    prisma.systemHealthSample.deleteMany(),
    prisma.reportSchedule.deleteMany(),
    prisma.dashboardShareLink.deleteMany(),
    prisma.dashboardWidget.deleteMany(),
    prisma.dashboard.deleteMany(),
    prisma.runbookStepAttempt.deleteMany(),
    prisma.runbookExecutionStep.deleteMany(),
    prisma.runbookExecution.deleteMany(),
    prisma.runbookTriggerCondition.deleteMany(),
    prisma.runbookTrigger.deleteMany(),
    prisma.serviceAutomationRule.deleteMany(),
    prisma.runbookInput.deleteMany(),
    prisma.runbookAgentPoolMember.deleteMany(),
    prisma.runbookSecret.deleteMany(),
    prisma.runbook.updateMany({ data: { draftVersionId: null, publishedVersionId: null } }),
    prisma.$executeRaw`TRUNCATE TABLE "RunbookVersion" CASCADE`,
    prisma.runbook.deleteMany(),
    prisma.runbookAgentPool.deleteMany(),
    prisma.runbookAgent.deleteMany(),
    prisma.alert.deleteMany(),
    prisma.incident.deleteMany(),
    prisma.maintenanceWindowService.deleteMany(),
    prisma.maintenanceWindow.deleteMany(),
    prisma.onCallCoverRequest.deleteMany(),
    prisma.accessRequest.deleteMany(),
    prisma.accessGrant.deleteMany(),
    prisma.integration.deleteMany(),
    prisma.webhookIntegration.deleteMany(),
    prisma.slackIntegration.deleteMany(),
    prisma.incidentTemplate.deleteMany(),
    prisma.service.deleteMany(),
    prisma.escalationRule.deleteMany(),
    prisma.escalationPolicy.deleteMany(),
    prisma.onCallShift.deleteMany(),
    prisma.onCallOverride.deleteMany(),
    prisma.onCallLayerUser.deleteMany(),
    prisma.onCallLayer.deleteMany(),
    prisma.onCallSchedule.deleteMany(),
    prisma.teamMember.deleteMany(),
    prisma.team.deleteMany(),
    prisma.apiKey.deleteMany(),
    prisma.userDevice.deleteMany(),
    prisma.userToken.deleteMany(),
    prisma.notificationProvider.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.oidcIdentity.deleteMany(),
    prisma.oidcConfig.deleteMany(),
    prisma.slackOAuthConfig.deleteMany(),
    prisma.systemSettings.deleteMany(),
    prisma.systemConfig.deleteMany(),
    prisma.user.deleteMany(),
    prisma.customRole.deleteMany(),
  ];

  await prisma.$transaction(deleteOperations);
}

async function main() {
  process.stdout.write('Seeding OpsKnight demo data...\n');

  await clearDatabase();

  const passwordHash = await bcrypt.hash('Password123!', 10);

  const admin = await prisma.user.create({
    data: {
      name: 'System Admin',
      email: 'admin@example.com',
      role: 'ADMIN',
      status: 'ACTIVE',
      passwordHash,
      timeZone: 'UTC',
      emailNotificationsEnabled: true,
    },
  });

  const seededUsers: Array<{ id: string; name: string; email: string; status: string }> = [
    { id: admin.id, name: admin.name, email: admin.email, status: admin.status },
  ];

  for (let i = 0; i < seedConfig.teams * seedConfig.usersPerTeam; i++) {
    const firstName = randomPick(firstNames);
    const lastName = randomPick(lastNames);
    const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}${randomInt(99)}@example.com`;
    const isInvited = i % 9 === 0 && i !== 0;

    const user = await prisma.user.create({
      data: {
        name: `${firstName} ${lastName}`,
        email,
        role: i % 5 === 0 ? 'RESPONDER' : 'USER',
        status: isInvited ? 'INVITED' : 'ACTIVE',
        passwordHash: isInvited ? null : passwordHash,
        timeZone: i % 2 === 0 ? 'UTC' : 'America/New_York',
        emailNotificationsEnabled: i % 2 === 0,
        smsNotificationsEnabled: i % 4 === 0,
        pushNotificationsEnabled: i % 3 === 0,
        phoneNumber: i % 4 === 0 ? `+1555${randomInt(9000000) + 1000000}` : null,
        department: i % 3 === 0 ? 'Engineering' : 'Operations',
        jobTitle: i % 4 === 0 ? 'On-Call Lead' : 'SRE',
        avatarUrl: i % 5 === 0 ? `https://i.pravatar.cc/150?img=${i + 1}` : null,
      },
    });

    seededUsers.push({ id: user.id, name: user.name, email: user.email, status: user.status });
  }

  function encryptWithKey(text: string, keyHex: string) {
    const algorithm = 'aes-256-cbc';
    const key = Buffer.from(keyHex, 'hex');
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(algorithm, key, iv);
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + encrypted;
  }

  const seedKey = sha256('seed-encryption-key').slice(0, 64);
  const canaryValue = 'OPS_KNIGHT_CRYPTO_CHECK';
  const encryptedCanary = encryptWithKey(canaryValue, seedKey);

  await prisma.slackOAuthConfig.create({
    data: {
      clientId: '1234567890.1234567890',
      clientSecret: encryptWithKey('slack-oauth-secret', seedKey),
      redirectUri: 'https://localhost:3000/api/slack/callback',
      enabled: true,
      updatedBy: admin.id,
    },
  });

  await prisma.oidcConfig.create({
    data: {
      issuer: 'https://login.example.com',
      clientId: 'opsknight-demo',
      clientSecret: encryptWithKey('oidc-secret', seedKey),
      enabled: true,
      autoProvision: true,
      allowedDomains: ['example.com'],
      roleMapping: [{ claim: 'role', value: 'admin', role: 'ADMIN' }],
      customScopes: 'openid profile email groups',
      providerType: 'okta',
      providerLabel: 'Example Okta',
      profileMapping: { department: 'dept', jobTitle: 'title', avatarUrl: 'picture' },
      updatedBy: admin.id,
    },
  });

  await prisma.notificationProvider.createMany({
    data: [
      {
        provider: 'resend',
        enabled: true,
        config: {
          apiKey: encryptWithKey('resend-key', seedKey),
          sender: 'OpsKnight <noreply@example.com>',
        },
        updatedBy: admin.id,
      },
      {
        provider: 'twilio',
        enabled: true,
        config: {
          accountSid: 'ACXXXXX',
          authToken: encryptWithKey('twilio-token', seedKey),
          from: '+15551234567',
        },
        updatedBy: admin.id,
      },
    ],
  });

  await prisma.systemSettings.create({
    data: {
      appUrl: 'https://opsknight.local',
      encryptionKey: seedKey,
      incidentRetentionDays: 365,
      alertRetentionDays: 180,
      metricsRetentionDays: 180,
      realTimeWindowDays: 60,
    },
  });

  await prisma.systemConfig.createMany({
    data: [
      {
        key: 'encryption_fingerprint',
        value: { fingerprint: sha256('seed-key') },
        updatedBy: admin.id,
      },
      {
        key: 'encryption_canary',
        value: { encrypted: encryptedCanary },
        updatedBy: admin.id,
      },
      {
        key: 'feature_flags',
        value: { statusPageV2: true, pagerRotation: true },
        updatedBy: admin.id,
      },
    ],
  });

  const teams: Array<{ id: string; name: string; leadId: string }> = [];
  const teamMembers: Array<{ teamId: string; userId: string }> = [];

  for (let i = 0; i < seedConfig.teams; i++) {
    const team = await prisma.team.create({
      data: {
        name: teamNames.at(i) ?? `Team ${i + 1}`,
        description: `Responsible for ${teamNames.at(i) ?? `Team ${i + 1}`} services`,
      },
    });

    const teamUsers = seededUsers.slice(
      1 + i * seedConfig.usersPerTeam,
      1 + (i + 1) * seedConfig.usersPerTeam
    );
    const lead = teamUsers[0];

    for (const [index, member] of teamUsers.entries()) {
      teamMembers.push({ teamId: team.id, userId: member.id });
      await prisma.teamMember.create({
        data: {
          teamId: team.id,
          userId: member.id,
          role: index === 0 ? 'OWNER' : index === 1 ? 'ADMIN' : 'MEMBER',
        },
      });
    }

    await prisma.team.update({ where: { id: team.id }, data: { teamLeadId: lead.id } });
    teams.push({ id: team.id, name: team.name, leadId: lead.id });
  }

  await prisma.oidcIdentity.create({
    data: {
      issuer: 'https://login.example.com',
      subject: 'user-001',
      email: seededUsers[1]?.email ?? 'user@example.com',
      userId: seededUsers[1]?.id ?? admin.id,
    },
  });

  const schedules: Array<{ id: string; teamId: string; layerUserIds: string[] }> = [];

  for (const team of teams) {
    const members = teamMembers
      .filter(member => member.teamId === team.id)
      .map(member => member.userId);
    const schedule = await prisma.onCallSchedule.create({
      data: {
        name: `${team.name} Primary On-Call`,
        timeZone: 'UTC',
        layers: {
          create: [
            {
              name: 'Primary',
              start: daysAgo(30),
              rotationLengthHours: 24,
              users: {
                create: members.map((userId, index) => ({ userId, position: index })),
              },
            },
            {
              name: 'Secondary',
              start: daysAgo(30),
              rotationLengthHours: 24,
              users: {
                create: members.map((userId, index) => ({ userId, position: index })),
              },
            },
          ],
        },
      },
      include: { layers: { include: { users: true } } },
    });

    const layerUserIds = schedule.layers.flatMap(layer => layer.users.map(user => user.userId));
    schedules.push({ id: schedule.id, teamId: team.id, layerUserIds });

    for (let day = 0; day < 14; day++) {
      const start = minutesFrom(daysAgo(14 - day), 0);
      const end = minutesFrom(start, 24 * 60);
      const userId = members[day % members.length] ?? team.leadId;
      await prisma.onCallShift.create({ data: { scheduleId: schedule.id, userId, start, end } });
    }

    await prisma.onCallOverride.create({
      data: {
        scheduleId: schedule.id,
        userId: members[1] ?? team.leadId,
        replacesUserId: members[0] ?? team.leadId,
        start: hoursAgo(6),
        end: hoursAgo(-6),
      },
    });
  }

  const policies: Array<{ id: string; teamId: string }> = [];

  for (const schedule of schedules) {
    const team = teams.find(item => item.id === schedule.teamId);
    if (!team) continue;

    const policy = await prisma.escalationPolicy.create({
      data: {
        name: `${team.name} Escalation Policy`,
        description: `Standard escalation policy for ${team.name}`,
        steps: {
          create: [
            {
              stepOrder: 0,
              delayMinutes: 0,
              targetType: 'SCHEDULE',
              targetScheduleId: schedule.id,
              notificationChannels: ['SLACK', 'EMAIL'],
            },
            {
              stepOrder: 1,
              delayMinutes: 10,
              targetType: 'USER',
              targetUserId: team.leadId,
              notificationChannels: ['SMS', 'PUSH'],
            },
            {
              stepOrder: 2,
              delayMinutes: 20,
              targetType: 'TEAM',
              targetTeamId: team.id,
              notificationChannels: ['EMAIL'],
              notifyOnlyTeamLead: false,
            },
          ],
        },
      },
    });

    policies.push({ id: policy.id, teamId: team.id });
  }

  const services: Array<{ id: string; name: string; teamId: string; status: ServiceStatus }> = [];
  const demoRegions = ['us-east-1', 'eu-west-1', 'ap-south-1'] as const;
  const slackIntegration = await prisma.slackIntegration.create({
    data: {
      workspaceId: 'T00000001',
      workspaceName: 'OpsKnight Demo',
      botToken: encryptWithKey('xoxb-demo-token', seedKey),
      signingSecret: encryptWithKey('slack-signing-secret', seedKey),
      installedBy: admin.id,
      scopes: ['chat:write', 'channels:read', 'users:read'],
      enabled: true,
    },
  });

  let slackAttached = false;
  for (const team of teams) {
    const policy = policies.find(item => item.teamId === team.id);
    for (let index = 0; index < seedConfig.servicesPerTeam; index++) {
      const template = randomPick(serviceCatalog);
      const name = `${team.name.split(' ')[0]} ${template.name} ${index + 1}`;
      const status = randomPick(serviceStatuses);
      const attachSlack = !slackAttached;
      const service = await prisma.service.create({
        data: {
          name,
          description: `Managed by ${team.name}`,
          status,
          region:
            index === 2
              ? 'us-east-1, eu-west-1'
              : (demoRegions.at(teams.indexOf(team) % demoRegions.length) ?? 'us-east-1'),
          slaTier: template.tier,
          teamId: team.id,
          escalationPolicyId: policy?.id,
          targetAckMinutes: template.tier === 'Gold' ? 10 : 45,
          targetResolveMinutes: template.tier === 'Gold' ? 90 : 240,
          serviceNotificationChannels: ['EMAIL', 'SLACK'],
          serviceNotifyOnTriggered: true,
          serviceNotifyOnAck: true,
          serviceNotifyOnResolved: true,
          serviceNotifyOnSlaBreach: true,
          slackIntegrationId: attachSlack ? slackIntegration.id : null,
          slackChannel: attachSlack ? '#incidents' : null,
          slackWebhookUrl: attachSlack ? 'https://hooks.slack.com/services/T000/B000/XXXX' : null,
          webhookUrl: index === 1 ? 'https://webhook.site/opsknight-demo' : null,
        },
      });

      services.push({ id: service.id, name: service.name, teamId: team.id, status });
      if (attachSlack) slackAttached = true;

      await prisma.integration.create({
        data: {
          name: `${service.name} Events API`,
          type: 'EVENTS_API_V2',
          key: `${service.name.toLowerCase().replace(/\s+/g, '-')}-key`,
          serviceId: service.id,
        },
      });

      await prisma.webhookIntegration.create({
        data: {
          serviceId: service.id,
          name: `${service.name} Teams Webhook`,
          type: 'TEAMS',
          url: 'https://example.com/webhook/teams',
          secret: encryptWithKey(`${service.id}-teams`, seedKey),
          channel: 'incident-room',
          enabled: true,
        },
      });

      const objectiveId = `so_${crypto.randomUUID()}`;
      await prisma.serviceObjective.create({
        data: {
          id: objectiveId,
          lineageId: objectiveId,
          name: `${service.name} MTTA`,
          description: `MTTA objective for ${service.name}`,
          serviceId: service.id,
          target: template.tier === 'Gold' ? 15 : 30,
          metricType: 'MTTA',
          comparator: 'LESS_THAN_OR_EQUAL',
          windowType: 'THIRTY_DAYS',
        },
      });
    }
  }

  for (const tag of tags) {
    await prisma.tag.create({ data: tag });
  }

  const templates = [
    {
      name: 'Database Incident',
      description: 'Standard database degradation template',
      title: 'Database latency elevated',
      descriptionText: 'Database latency and error rates elevated across read replicas.',
      defaultUrgency: PrismaIncidentUrgency.HIGH,
      defaultPriority: 'P1',
    },
    {
      name: 'API Performance',
      description: 'API performance regression template',
      title: 'API latency regression',
      descriptionText: 'Latency regression detected in API Gateway.',
      defaultUrgency: PrismaIncidentUrgency.MEDIUM,
      defaultPriority: 'P2',
    },
  ] satisfies Array<{
    name: string;
    description: string;
    title: string;
    descriptionText: string;
    defaultUrgency: PrismaIncidentUrgency;
    defaultPriority: string;
  }>;

  for (const template of templates) {
    await prisma.incidentTemplate.create({
      data: {
        name: template.name,
        description: template.description,
        title: template.title,
        descriptionText: template.descriptionText,
        defaultUrgency: template.defaultUrgency,
        defaultPriority: template.defaultPriority,
        defaultServiceId: services[0]?.id ?? null,
        createdById: admin.id,
        isPublic: true,
      },
    });
  }

  const incidents: SeedIncidentRef[] = [];
  const activeUsers = seededUsers.filter(u => u.status === 'ACTIVE');

  for (let i = 0; i < seedConfig.incidents; i++) {
    const service = services[i % services.length];
    const scenario = randomPick(incidentScenarios);
    const urgency = urgencyLevels[i % urgencyLevels.length];
    const status = incidentStatuses[i % incidentStatuses.length];
    const daysBack = randomInt(seedConfig.incidentHistoryDays);
    const createdAt = minutesFrom(daysAgo(daysBack), randomInt(1440));

    const ackDelay =
      urgency === 'HIGH'
        ? randomInt(15) + 1
        : urgency === 'MEDIUM'
          ? randomInt(45) + 5
          : randomInt(90) + 10;
    const resolveDelay =
      urgency === 'HIGH'
        ? randomInt(180) + 10
        : urgency === 'MEDIUM'
          ? randomInt(360) + 30
          : randomInt(1440) + 60;

    const acknowledgedAt = status === 'OPEN' ? null : clampToNow(minutesFrom(createdAt, ackDelay));
    const resolvedAt =
      status === 'RESOLVED'
        ? clampToNow(minutesFrom(acknowledgedAt ?? createdAt, resolveDelay))
        : null;

    const assignedUser = activeUsers[(i % (activeUsers.length - 1)) + 1] ?? admin;
    const isUserAssigned = i % 3 === 0;
    const priority = urgency === 'HIGH' ? 'P1' : urgency === 'MEDIUM' ? 'P2' : 'P3';
    const title = `${service.name}: ${scenario.title}`;

    const incident = await prisma.incident.create({
      data: {
        title,
        description: scenario.desc,
        status,
        urgency,
        priority,
        serviceId: service.id,
        teamId: isUserAssigned ? null : service.teamId,
        assigneeId: isUserAssigned ? assignedUser.id : null,
        visibility: i % 7 === 0 ? 'PRIVATE' : 'PUBLIC',
        slaAckTargetMs:
          urgency === 'HIGH' ? 5 * 60_000 : urgency === 'MEDIUM' ? 15 * 60_000 : 30 * 60_000,
        slaResolveTargetMs:
          urgency === 'HIGH' ? 60 * 60_000 : urgency === 'MEDIUM' ? 240 * 60_000 : 480 * 60_000,
        slaTargetSource: 'service',
        slaTargetCapturedAt: createdAt,
        dedupKey: `seed-${service.id}-${i}`,
        createdAt,
        updatedAt: resolvedAt ?? acknowledgedAt ?? createdAt,
        acknowledgedAt,
        resolvedAt,
        snoozedUntil: status === 'SNOOZED' ? minutesFrom(createdAt, 90) : null,
        snoozeReason: status === 'SNOOZED' ? 'Maintenance window' : null,
        currentEscalationStep: status === 'OPEN' ? 1 : null,
        escalationStatus: status === 'OPEN' ? 'ESCALATING' : null,
        nextEscalationAt: status === 'OPEN' ? minutesFrom(createdAt, 20) : null,
      },
    });

    incidents.push({
      id: incident.id,
      title,
      urgency,
      status,
      serviceId: service.id,
      serviceName: service.name,
      createdAt,
      resolvedAt,
      priority,
    });

    await prisma.incidentEvent.create({
      data: { incidentId: incident.id, message: 'Incident triggered', createdAt },
    });

    if (acknowledgedAt) {
      await prisma.incidentEvent.create({
        data: {
          incidentId: incident.id,
          message: 'Incident acknowledged',
          createdAt: acknowledgedAt,
        },
      });
    }

    if (resolvedAt) {
      await prisma.incidentEvent.create({
        data: { incidentId: incident.id, message: 'Incident resolved', createdAt: resolvedAt },
      });
    }

    await prisma.incidentNote.create({
      data: {
        incidentId: incident.id,
        userId: activeUsers[2]?.id ?? admin.id,
        content: 'Investigating root cause and mitigations.',
        createdAt: minutesFrom(createdAt, 15),
      },
    });

    await prisma.incidentWatcher.create({
      data: {
        incidentId: incident.id,
        userId: activeUsers[3]?.id ?? admin.id,
        role: 'STAKEHOLDER',
      },
    });

    const tagList = await prisma.tag.findMany({ take: 2, skip: i % 3 });
    for (const tag of tagList) {
      await prisma.incidentTag.create({
        data: { incidentId: incident.id, tagId: tag.id },
      });
    }

    await prisma.alert.create({
      data: {
        incidentId: incident.id,
        serviceId: service.id,
        status: resolvedAt ? 'RESOLVED' : 'TRIGGERED',
        severity: urgency === 'HIGH' ? 'critical' : urgency === 'MEDIUM' ? 'warning' : 'info',
        resourceKey: `svc/${service.name.toLowerCase().replace(/\s+/g, '-')}`,
        labels: { env: 'production', region: i % 2 === 0 ? 'us-east-1' : 'eu-west-1' },
        fingerprintHash: sha256(`alert-${incident.id}`).slice(0, 32),
        dedupKey: `alert-${incident.id}`,
        payload: {
          source: 'cloudwatch',
          metric: 'latency',
          thresholdMs: 500,
          observedMs: 820,
        },
        createdAt,
      },
    });

    await prisma.notification.create({
      data: {
        incidentId: incident.id,
        userId: activeUsers[4]?.id ?? admin.id,
        channel: randomPick(notificationChannels),
        status: resolvedAt ? 'DELIVERED' : 'SENT',
        message: `Incident update for ${service.name}`,
        sentAt: minutesFrom(createdAt, 5),
        deliveredAt: resolvedAt ? minutesFrom(createdAt, 8) : null,
        attempts: 1,
      },
    });
  }

  const customFields = await prisma.customField.createMany({
    data: [
      {
        name: 'Customer Tier',
        key: 'customer_tier',
        type: 'SELECT',
        required: false,
        defaultValue: 'enterprise',
        options: ['enterprise', 'mid-market', 'startup'],
        order: 1,
        showInList: true,
      },
      {
        name: 'Region',
        key: 'region',
        type: 'TEXT',
        required: false,
        defaultValue: 'us-east-1',
        order: 2,
        showInList: true,
      },
    ],
  });

  if (customFields.count > 0) {
    const fields = await prisma.customField.findMany();
    for (const incident of incidents.slice(0, 6)) {
      for (const field of fields) {
        await prisma.customFieldValue.create({
          data: {
            incidentId: incident.id,
            customFieldId: field.id,
            value: field.key === 'customer_tier' ? 'enterprise' : 'us-east-1',
          },
        });
      }
    }
  }

  await prisma.inAppNotification.create({
    data: {
      userId: admin.id,
      type: 'INCIDENT',
      title: 'Incident escalated',
      message: 'Payment Processor latency has escalated to high urgency.',
      entityType: 'incident',
      entityId: incidents[0]?.id,
      readAt: null,
    },
  });

  await prisma.userDevice.create({
    data: {
      userId: admin.id,
      deviceId: 'device-admin-1',
      token: hashSecret('fcm-token-admin'),
      platform: 'web',
      userAgent: 'Seed Script',
    },
  });

  const apiKeySeed = `admin-${Date.now()}`;
  await prisma.apiKey.create({
    data: {
      name: 'Admin CLI Key',
      prefix: apiKeySeed.slice(0, 8),
      tokenHash: hashSecret(apiKeySeed),
      scopes: ['incidents:read', 'incidents:write', 'services:read'],
      userId: admin.id,
    },
  });

  await prisma.userToken.create({
    data: {
      type: 'INVITE',
      identifier: seededUsers[2]?.email ?? 'invite@example.com',
      tokenHash: hashSecret('invite-token'),
      expiresAt: minutesFrom(new Date(), 60 * 24),
      metadata: { source: 'seed' },
    },
  });

  const _statusPage = await seedPublicStatusSurface({
    adminId: admin.id,
    teams,
    policies,
    services,
  });

  for (const service of services.slice(0, 4)) {
    await prisma.metricRollup.create({
      data: {
        name: 'http.request.duration',
        bucket: daysAgo(1),
        serviceId: service.id,
        count: 1200,
        sum: 48000,
        min: 80,
        max: 900,
        tags: { status: '200', method: 'GET' },
      },
    });
  }

  for (const team of teams.slice(0, 3)) {
    await prisma.incidentMetricRollup.create({
      data: {
        date: daysAgo(1),
        granularity: 'daily',
        teamId: team.id,
        totalIncidents: 5,
        openIncidents: 1,
        acknowledgedIncidents: 2,
        resolvedIncidents: 2,
        highUrgencyIncidents: 1,
        mediumUrgencyIncidents: 2,
        lowUrgencyIncidents: 2,
        mttaSum: BigInt(360000),
        mttaCount: 5,
        mttrSum: BigInt(540000),
        mttrCount: 5,
        ackSlaMet: 4,
        ackSlaBreached: 1,
        resolveSlaMet: 4,
        resolveSlaBreached: 1,
        escalationCount: 1,
        reopenCount: 0,
        autoResolveCount: 0,
        alertCount: 5,
        afterHoursCount: 1,
      },
    });
  }

  for (let day = 0; day < seedConfig.slaSnapshotDays; day++) {
    const periodStart = daysAgo(day + 1);
    const periodEnd = daysAgo(day);
    const objective = await prisma.serviceObjective.findFirst();
    if (objective) {
      await prisma.serviceObjectiveSnapshot.create({
        data: {
          objectiveId: objective.id,
          periodStart,
          periodEnd,
          value: 12,
          sampleCount: BigInt(12),
          target: objective.target,
          breached: false,
          dataState: 'AVAILABLE',
          definitionVersion: objective.version,
        },
      });
    }
  }

  await prisma.sLAPerformanceLog.create({
    data: {
      timestamp: new Date(),
      serviceId: services[0]?.id ?? null,
      teamId: teams[0]?.id ?? null,
      windowDays: 30,
      durationMs: 1200,
      incidentCount: 42,
    },
  });

  await prisma.backgroundJob.create({
    data: {
      type: 'ESCALATION',
      status: 'PENDING',
      scheduledAt: minutesFrom(new Date(), 30),
      payload: {
        incidentId: incidents[0]?.id,
        step: 1,
      },
    },
  });

  await prisma.logEntry.create({
    data: {
      level: 'info',
      message: 'Seeded log entry for observability demo',
      timestamp: new Date(),
      serviceId: services[0]?.id ?? null,
      context: { requestId: 'seed-req-1', region: 'us-east-1' },
    },
  });

  await seedPostmortemEcosystem({
    adminId: admin.id,
    activeUsers,
    incidents,
  });

  const businessServices = await seedBusinessAndDependencyCatalog({
    adminId: admin.id,
    teams,
    policies,
    services,
    incidents,
  });

  await seedIntelligenceAndAiDefaults(prisma, {
    adminId: admin.id,
    enableOpsInsights: true,
    enableKnowledgeAndDigest: true,
  });

  await seedNoiseAndChangeIntelligence({
    adminId: admin.id,
    services,
    incidents,
  });

  const { rbRecovery } = await seedRunbookAutomation({
    adminId: admin.id,
    teams,
    services,
    incidents,
  });

  const { execDashboard, commanderRole } = await seedGovernanceAndInsights({
    adminId: admin.id,
    activeUsers,
    teams,
    schedules,
    services,
    incidents,
    businessServiceIds: businessServices.map(item => item.id),
  });

  await prisma.auditLog.createMany({
    data: [
      {
        action: 'INCIDENT_CREATED',
        entityType: 'INCIDENT',
        entityId: incidents[0]?.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { source: 'seed' },
      },
      {
        action: 'SERVICE_UPDATED',
        entityType: 'SERVICE',
        entityId: services[0]?.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { status: services[0]?.status },
      },
      {
        action: 'ESCALATION_POLICY_CREATED',
        entityType: 'ESCALATION_POLICY',
        entityId: policies[0]?.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { name: policies[0]?.id },
      },
      {
        action: 'BUSINESS_SERVICE_CREATED',
        entityType: 'BUSINESS_SERVICE',
        entityId: businessServices[0]?.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { name: businessServices[0]?.name },
      },
      {
        action: 'RUNBOOK_PUBLISHED',
        entityType: 'RUNBOOK',
        entityId: rbRecovery.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { slug: rbRecovery.slug },
      },
      {
        action: 'DASHBOARD_CREATED',
        entityType: 'DASHBOARD',
        entityId: execDashboard.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { visibility: execDashboard.visibility },
      },
      {
        action: 'CUSTOM_ROLE_CREATED',
        entityType: 'CUSTOM_ROLE',
        entityId: commanderRole.id,
        actorId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        details: { name: commanderRole.name },
      },
    ],
  });

  process.stdout.write(
    'Seed complete. Admin login: admin@example.com / Password123!\n' +
      'Status pages: /status (mixed) · /status/healthy (all green) · /status/degraded (medium-urgency / partial outage)\n'
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async error => {
    process.stderr.write(
      `Seed failed: ${error instanceof Error ? error.message : 'Unknown error'}\n`
    );
    await prisma.$disconnect();
    process.exit(1);
  });
