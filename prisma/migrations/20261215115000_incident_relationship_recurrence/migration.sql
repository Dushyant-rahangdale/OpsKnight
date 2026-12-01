-- Recurrence links between incidents on the same alert (enum change alone: ALTER TYPE ... ADD VALUE must not share a migration).
ALTER TYPE "IncidentRelationshipType" ADD VALUE 'RECURRENCE';
