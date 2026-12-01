-- New Relic (NerdGraph) and Azure Monitor (Log Analytics) read-only connectors. Enum values only; expand-only.
ALTER TYPE "ObservabilityConnectionKind" ADD VALUE IF NOT EXISTS 'NEW_RELIC';
ALTER TYPE "ObservabilityConnectionKind" ADD VALUE IF NOT EXISTS 'AZURE_MONITOR';
