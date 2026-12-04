import 'server-only';
import prisma from '@/lib/prisma';
import {
  enqueueWorkItems,
  WORK_KINDS,
  type ClaimedWorkItem,
  type WorkKind,
} from '../jobs/work-queue';
import type { IntelligenceSettingsView } from '../settings/service';
import { KNOWLEDGE_LIMITS, PROACTIVE_LIMITS } from './contract';
import { PROACTIVE_SCAN_SUBJECT, runProactiveJob, scanProactiveWork } from './proactive';
import { isVerificationSubject, runVerificationJob } from './proactive-verification';
import { squireKnowledgeEnabled } from './settings';
import { KNOWLEDGE_SUBJECT, syncKnowledgePass } from './sync';
import { scanAutoInvestigations } from '../auto-investigation/scan';
import { autoInvestigationConfigured } from '../auto-investigation/policy';
import { discoverBindings } from '../auto-investigation/bindings';

/** Binding suggestions are refreshed this often while auto-investigation is configured. */
export const TELEMETRY_DISCOVERY_INTERVAL_MS = 24 * 3_600_000;

type Handler = (
  item: ClaimedWorkItem,
  context: { settings: IntelligenceSettingsView; signal: AbortSignal }
) => Promise<void>;

/**
 * Lane handlers for Squire's knowledge memory and proactive notes. Registered into the runner's
 * DEFAULT_HANDLERS; every one is idempotent, bounded, and runs its statements under the lane's database budget.
 */
export const SQUIRE_MEMORY_HANDLERS: Partial<Record<WorkKind, Handler>> = {
  // One coalesced item: a bounded pass over every source kind, then another pass straight away while behind.
  [WORK_KINDS.SYNC_KNOWLEDGE]: async (_item, { settings, signal }) => {
    if (!(await squireKnowledgeEnabled())) return;
    const pass = await syncKnowledgePass(settings, { signal });
    if (pass.more && !signal.aborted)
      await enqueueWorkItems([{ kind: WORK_KINDS.SYNC_KNOWLEDGE, subjectKey: KNOWLEDGE_SUBJECT }]);
  },
  [WORK_KINDS.SQUIRE_PROACTIVE_SCAN]: async (_item, { settings }) => {
    await scanProactiveWork(settings);
    // Auto-investigation's safety net: missed starts, raised urgency or priority, re-assessments.
    await scanAutoInvestigations(settings);
  },
  // Telemetry binding suggestions (alerts and vendor catalogs); suggestions are never applied on their own.
  [WORK_KINDS.DISCOVER_TELEMETRY]: async () => {
    if (await autoInvestigationConfigured()) await discoverBindings();
  },
  [WORK_KINDS.SQUIRE_PROACTIVE]: async (item, { settings, signal }) => {
    // Fix checks are scheduled by a person's confirmed resolve or runbook, not by a service opt-in.
    if (isVerificationSubject(item.subjectKey))
      await runVerificationJob(item.subjectKey, item.generation, settings);
    else await runProactiveJob(item.subjectKey, item.generation, settings, signal, { force: item.force });
  },
};

const schedule = { knowledgeAt: 0, scanAt: 0, discoveryAt: 0 };

/** Tests only: forget when work was last scheduled. */
export function resetSquireMemorySchedule(): void {
  schedule.knowledgeAt = 0;
  schedule.scanAt = 0;
  schedule.discoveryAt = 0;
}

/**
 * Called once per lane cycle. Costs one small read per interval and enqueues nothing while the knowledge index
 * is off and no service has opted into proactive Squire.
 */
export async function scheduleSquireMemoryWork(
  now: number,
  handlers: Partial<Record<WorkKind, unknown>>
): Promise<void> {
  const due: Array<{ kind: WorkKind; subjectKey: string }> = [];
  if (
    handlers[WORK_KINDS.SYNC_KNOWLEDGE] &&
    now - schedule.knowledgeAt >= KNOWLEDGE_LIMITS.syncIntervalMs
  ) {
    schedule.knowledgeAt = now;
    if (await squireKnowledgeEnabled())
      due.push({ kind: WORK_KINDS.SYNC_KNOWLEDGE, subjectKey: KNOWLEDGE_SUBJECT });
  }
  if (
    handlers[WORK_KINDS.SQUIRE_PROACTIVE_SCAN] &&
    now - schedule.scanAt >= PROACTIVE_LIMITS.scanIntervalMs
  ) {
    schedule.scanAt = now;
    const anyOptedIn = await prisma.squireServicePolicy.findFirst({
      where: {
        OR: [
          { briefingEnabled: true },
          { nudgeAfterMinutes: { not: null } },
          { postmortemDraftEnabled: true },
          { investigationEnabled: true },
        ],
      },
      select: { serviceId: true },
    });
    if (anyOptedIn || (await autoInvestigationConfigured()))
      due.push({ kind: WORK_KINDS.SQUIRE_PROACTIVE_SCAN, subjectKey: PROACTIVE_SCAN_SUBJECT });
  }
  if (
    handlers[WORK_KINDS.DISCOVER_TELEMETRY] &&
    now - schedule.discoveryAt >= TELEMETRY_DISCOVERY_INTERVAL_MS
  ) {
    schedule.discoveryAt = now;
    if (await autoInvestigationConfigured())
      due.push({ kind: WORK_KINDS.DISCOVER_TELEMETRY, subjectKey: 'all' });
  }
  if (due.length) await enqueueWorkItems(due);
}
