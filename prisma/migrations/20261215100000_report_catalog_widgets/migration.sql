-- Report dashboards move onto the shared analytics metric catalog and a 12-column grid.
-- Widgets stored with SLA-engine keys get the matching catalog id (MTTA/MTTR become medians),
-- positions scale from the old 4-column grid, and every dashboard is marked metricsVersion 2
-- so the viewer shows a one-time "metric definitions updated" note. Idempotent: dashboards
-- already at metricsVersion 2 are skipped.

CREATE TEMP TABLE "_report_legacy_dashboards" ON COMMIT DROP AS
SELECT "id" FROM "Dashboard"
WHERE COALESCE(("config"->>'metricsVersion')::int, 1) < 2;

UPDATE "DashboardWidget" w
SET
  "metricKey" = CASE w."metricKey"
    WHEN 'totalIncidents' THEN 'incidents'
    WHEN 'activeIncidents' THEN 'openNow'
    WHEN 'unassignedActive' THEN 'openNow'
    WHEN 'mttr' THEN 'mttrP50'
    WHEN 'mttd' THEN 'mttaP50'
    WHEN 'mtta' THEN 'mttaP50'
    WHEN 'ackBreaches' THEN 'ackSla'
    WHEN 'resolveBreaches' THEN 'resolveSla'
    WHEN 'ackCompliance' THEN 'ackSla'
    WHEN 'resolveCompliance' THEN 'resolveSla'
    WHEN 'ackRate' THEN 'ackSla'
    WHEN 'resolveRate' THEN 'resolveSla'
    WHEN 'highUrgencyRate' THEN 'byUrgency'
    WHEN 'coverageGapDays' THEN 'onCallHours'
    WHEN 'coveragePercent' THEN 'onCallHours'
    WHEN 'mtbfMs' THEN 'incidents'
    WHEN 'trendSeries' THEN CASE w."config"->>'chartType'
      WHEN 'mttaVsMttr' THEN 'responseTimes'
      WHEN 'slaCompliance' THEN 'ackSla'
      ELSE 'incidentVolume' END
    WHEN 'urgencyMix' THEN 'byUrgency'
    WHEN 'statusMix' THEN 'byPriority'
    WHEN 'heatmapData' THEN 'incidentTiming'
    WHEN 'topServices' THEN 'serviceTable'
    WHEN 'serviceMetrics' THEN 'serviceTable'
    WHEN 'serviceSlaTable' THEN 'serviceTable'
    WHEN 'activeIncidentSummaries' THEN 'serviceTable'
    WHEN 'assigneeLoad' THEN 'responderLoad'
    WHEN 'onCallLoad' THEN 'responderLoad'
    WHEN 'currentShifts' THEN 'responderLoad'
    WHEN 'recurringTitles' THEN 'recurringIncidents'
    WHEN 'insights' THEN 'note'
    ELSE w."metricKey" END,
  "widgetType" = CASE
    WHEN w."widgetType" = 'gauge' OR w."metricKey" IN ('ackCompliance', 'resolveCompliance', 'ackRate', 'resolveRate') THEN 'gauge'
    WHEN w."metricKey" IN ('urgencyMix', 'statusMix') THEN 'donut'
    ELSE w."widgetType" END,
  "config" = (
    (COALESCE(w."config", '{}'::jsonb) - 'chartType' - 'targetSla')
    || CASE
      WHEN w."widgetType" = 'gauge' OR w."metricKey" IN ('ackCompliance', 'resolveCompliance', 'ackRate', 'resolveRate')
        THEN jsonb_build_object('viz', 'gauge')
      WHEN w."metricKey" IN ('urgencyMix', 'statusMix') THEN jsonb_build_object('viz', 'donut')
      WHEN w."metricKey" = 'trendSeries' AND w."config"->>'chartType' = 'mttaVsMttr' THEN jsonb_build_object('viz', 'line')
      ELSE '{}'::jsonb END
    || CASE
      WHEN jsonb_typeof(w."config"->'targetSla') = 'number' THEN jsonb_build_object('target', w."config"->'targetSla')
      ELSE '{}'::jsonb END
    || CASE
      WHEN w."metricKey" = 'insights'
        THEN jsonb_build_object('text', 'Smart insights moved: use “Summarise this week” on the Reports overview.')
      ELSE '{}'::jsonb END
  ),
  -- 4 columns of 120px rows → 12 columns of 80px rows; tables and charts at least half width.
  "position" = jsonb_build_object(
    'x', LEAST(
      GREATEST(COALESCE((w."position"->>'x')::int, 0), 0) * 3,
      12 - LEAST(12, GREATEST(
        COALESCE((w."position"->>'w')::int, 1) * 3,
        CASE WHEN w."widgetType" IN ('metric', 'gauge') THEN 3 ELSE 6 END))),
    'y', GREATEST(COALESCE((w."position"->>'y')::int, 0), 0) * 2,
    'w', LEAST(12, GREATEST(
      COALESCE((w."position"->>'w')::int, 1) * 3,
      CASE WHEN w."widgetType" IN ('metric', 'gauge') THEN 3 ELSE 6 END)),
    'h', LEAST(12, GREATEST(
      ROUND(COALESCE((w."position"->>'h')::numeric, 1) * 1.5)::int,
      CASE WHEN w."widgetType" IN ('metric', 'gauge') THEN 2 ELSE 3 END))
  )
WHERE w."dashboardId" IN (SELECT "id" FROM "_report_legacy_dashboards");

UPDATE "Dashboard" d
SET
  "config" = (COALESCE(d."config", '{}'::jsonb) - 'timeRange' - 'refreshInterval')
    || jsonb_build_object('metricsVersion', 2, 'migrationNoticeSeen', false)
    || CASE
      WHEN jsonb_typeof(d."config"->'timeRange') = 'number'
        THEN jsonb_build_object('filters', 'range=' || CASE
          WHEN (d."config"->>'timeRange')::int <= 1 THEN '24h'
          WHEN (d."config"->>'timeRange')::int <= 7 THEN '7d'
          WHEN (d."config"->>'timeRange')::int <= 30 THEN '30d'
          ELSE '90d' END)
      ELSE '{}'::jsonb END,
  "layout" = jsonb_build_object('columns', 12, 'rowHeight', 80),
  "revision" = d."revision" + 1
WHERE d."id" IN (SELECT "id" FROM "_report_legacy_dashboards");
