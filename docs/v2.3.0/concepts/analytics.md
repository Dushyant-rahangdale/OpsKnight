---
title: Analytics
description: Operational metrics, dimensions, and interpretation boundaries across the Reports overview and dashboards.
type: concept
product_area: analytics
audience: [administrator, responder]
verification:
  level: source
  verified_at: 2026-11-30
  evidence: [src/app/(app)/reports/page.tsx, src/app/(app)/reports/business-impact/page.tsx, src/lib/analytics/definitions.ts, src/lib/reports/catalog.ts, src/lib/reports/]
---

# Analytics

Analytics summarizes operational records under explicit metric contracts.
Filters, time boundaries, aggregation, and empty-data semantics are part of each
metric's meaning.

Analytics lives under **Analytics**. The **Overview** tab (`/reports`, formerly
`/insights`) is the reference view; **Business impact** (`/reports/business-impact`)
covers business services; **Dashboards** arrange the same metrics for a specific
audience. Every surface reads one metric catalog, so a metric such as MTTR means
the same thing on the Overview, on a dashboard, in a scheduled email and in the
API. MTTA and MTTR are medians, with p90 for the slow tail.

Incident counts, acknowledgement time, resolution time, SLA attainment, and
service trends depend on the selected interval and scope. A missing value is not
always zero: it can mean no eligible records, incomplete history, or a metric
that is undefined for the chosen population.

Numbers follow the viewer's access. Two people looking at the same dashboard can
see different values, and a scheduled email is computed for each recipient.

Use the Overview for operational direction and dashboards and schedules for
reproducible sharing. Record filters and time zone beside exported values, and
use the incident audit record for investigations requiring event-level precision.

Related: [Use the Reports overview](../guides/analytics/use-analytics),
[Reports and dashboards](../guides/reports/README.md),
[Dashboard metric catalog](../guides/reports/metric-catalog).
