-- Opt-in AI summary at the top of a scheduled dashboard report.
ALTER TABLE "ReportSchedule" ADD COLUMN "aiSummary" BOOLEAN NOT NULL DEFAULT false;
