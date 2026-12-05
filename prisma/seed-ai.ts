import type { PrismaClient } from '@prisma/client';

export interface SeedAiOptions {
  adminId: string;
  /** Enables all Ops Insights areas in addition to core Intelligence, Squire, and AI gateway switches. */
  enableOpsInsights?: boolean;
  /** Enables Squire knowledge index and weekly intelligence digest defaults. */
  enableKnowledgeAndDigest?: boolean;
}

/**
 * Enables OpsKnight Intelligence, Squire AI features, and a local OpenAI-compatible provider cleanly.
 * Idempotent: leaves an existing global intelligence policy or custom provider settings intact.
 */
export async function seedIntelligenceAndAiDefaults(
  prisma: PrismaClient,
  options: SeedAiOptions
): Promise<void> {
  const opsInsightsFlags = options.enableOpsInsights
    ? {
        opsInsightsEnabled: true,
        opsInsightsAutomationEnabled: true,
        opsInsightsEscalationEnabled: true,
        opsInsightsOnCallEnabled: true,
        opsInsightsPostmortemsEnabled: true,
        opsInsightsRunbooksEnabled: true,
        opsInsightsNotificationsEnabled: true,
        opsInsightsIntelligenceEnabled: true,
        automationIntelligenceFieldsEnabled: true,
      }
    : {};

  await prisma.intelligenceSettings.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      enabled: true,
      handoffSummaryEnabled: true,
      opsHelpersEnabled: true,
      pageContextEnabled: true,
      peopleInsightsEnabled: true,
      warRoomKickoffEnabled: true,
      warRoomCaptureEnabled: true,
      revision: 1,
      updatedBy: options.adminId,
      ...opsInsightsFlags,
    },
    update: {
      enabled: true,
      handoffSummaryEnabled: true,
      opsHelpersEnabled: true,
      pageContextEnabled: true,
      peopleInsightsEnabled: true,
      warRoomKickoffEnabled: true,
      warRoomCaptureEnabled: true,
      updatedBy: options.adminId,
      ...opsInsightsFlags,
    },
  });

  if (!(await prisma.intelligencePolicy.findUnique({ where: { scopeKey: 'global' } }))) {
    const policy = await prisma.intelligencePolicy.create({
      data: { scopeKey: 'global', headVersion: 1 },
    });
    await prisma.intelligencePolicyVersion.create({
      data: {
        policyId: policy.id,
        version: 1,
        mode: 'SUGGEST',
        definition: { schemaVersion: 1, triage: { enabled: true } },
        reason: 'Seeded default: Intelligence enabled with triage suggestions',
        createdById: options.adminId,
      },
    });
  }

  await prisma.aiSettings.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      enabled: true,
      squireEnabled: true,
      squireName: 'Squire',
      squireLauncher: 'FLOATING',
      squireAnimations: true,
      squireHistoryEnabled: true,
      squireExtendedActions: true,
      squireChatOpsEnabled: true,
      squireMcpEnabled: true,
      squireMobileEnabled: true,
      squireInvestigationEnabled: true,
      resultCacheEnabled: true,
      spendControlsEnabled: true,
      embeddingsEnabled: false,
      revision: 1,
      updatedBy: options.adminId,
    },
    update: {
      enabled: true,
      squireEnabled: true,
      squireHistoryEnabled: true,
      squireExtendedActions: true,
      squireChatOpsEnabled: true,
      squireMcpEnabled: true,
      squireMobileEnabled: true,
      squireInvestigationEnabled: true,
      resultCacheEnabled: true,
      spendControlsEnabled: true,
      updatedBy: options.adminId,
    },
  });

  // OPENAI_COMPATIBLE avoids requiring a third-party secret at seed time while enabling AI UI surfaces.
  await prisma.aiProvider.upsert({
    where: { name: 'Local LLM (Ollama)' },
    create: {
      name: 'Local LLM (Ollama)',
      kind: 'OPENAI_COMPATIBLE',
      model: 'llama3.1:8b',
      baseUrl: 'http://localhost:11434/v1',
      enabled: true,
      isExternal: false,
      maxDataClass: 'PERSONAL',
      allowPrivateNetwork: true,
      priority: 1,
    },
    update: {},
  });

  if (options.enableKnowledgeAndDigest) {
    await prisma.squireMemorySettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', knowledgeEnabled: true, revision: 1 },
      update: { knowledgeEnabled: true },
    });

    await prisma.intelligenceDigestSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', enabled: true, revision: 1, updatedBy: options.adminId },
      update: { enabled: true, updatedBy: options.adminId },
    });
  }
}
