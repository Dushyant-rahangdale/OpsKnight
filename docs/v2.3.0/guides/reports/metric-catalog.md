---
title: Dashboard metric catalog
description: Every metric a dashboard widget can show, grouped by family, with its definition, the period it covers and who can see it.
type: reference
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Pick the right metric for a dashboard widget and know who can see it.
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/lib/reports/catalog.ts", "src/lib/analytics/definitions.ts", "src/lib/reports/resolve.ts", "src/app/api/v2/reports/catalog/route.ts"]
---

# Dashboard metric catalog

Every dashboard widget shows one metric from this catalog. The Reports **Overview**, the
Intelligence overview and the business-service pages read the same sources, so a metric means
the same thing everywhere. The **Add widget** drawer groups metrics by the families below; the
same definitions appear in each widget's info popover.

## Who can see a metric

- **Your scope** — anyone with `report.read`. The number covers only the incidents, services and
  teams the viewer can read, so two people can see different values on the same dashboard.
- **Runbooks** — also needs permission to view runbooks.
- **Status pages** — also needs permission to view status page subscribers.
- **Administrators** — workspace-wide numbers for the Administrator role only.

A metric you cannot see is missing from the **Add widget** drawer, and a widget built on it does
not load for you. Read-only public links only show **Your scope** metrics, and never the three
widgets that name people, incidents or changes (see
[Schedule and share dashboards](./schedule-and-share)).

## Period notes

Most metrics follow the dashboard period (or the widget's own period override). A few sources
keep fixed windows; their widgets say so in the footer:

- **Nearest 7/30/90** — uses the nearest of 7, 30 or 90 days to the selected period.
- **Up to 90 days** — covers up to the last 90 days of the selected period.

## What changed: medians instead of averages

MTTA and MTTR on dashboards are now the **median** and **p90**, the same numbers as the Reports
Overview. Older dashboards showed averages. Existing dashboards were moved to the catalog
automatically and show a one-time note (**Got it** dismisses it) because some MTTA and MTTR
values changed. Older widget types were mapped to their closest catalog metric; for example the
old MTTR card became **MTTR (median)** and the old SLA compliance gauges became **Ack SLA met**
or **Resolve SLA met** shown as a gauge.

## Incidents & SLA

Volume, response times, SLA.

| Metric                | Definition                                                                                                                                         | Access     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Incidents             | Incidents created in the selected period that match the filters.                                                                                   | Your scope |
| Open now              | Incidents matching the filters that are open, acknowledged or snoozed right now, whenever they were created.                                       | Your scope |
| MTTA (median)         | Median time from creation to first acknowledgement, excluding SLA pauses. Unacknowledged incidents are excluded.                                   | Your scope |
| MTTA (p90)            | 90th percentile time to acknowledge: nine in ten incidents were acknowledged faster.                                                               | Your scope |
| MTTR (median)         | Median time from creation to resolution, excluding SLA pauses. Only resolved incidents count.                                                      | Your scope |
| MTTR (p90)            | 90th percentile time to resolve: nine in ten resolved incidents closed faster.                                                                     | Your scope |
| Ack SLA met           | Share of incidents acknowledged within the SLA target frozen on the incident at creation. Incidents still inside their target are not counted yet. | Your scope |
| Resolve SLA met       | Share of incidents resolved within the SLA target frozen on the incident at creation. Open incidents count once they pass their target.            | Your scope |
| Escalated             | Share of incidents with at least one escalation to a further responder or level.                                                                   | Your scope |
| After hours           | Share of incidents created outside business hours (Mon–Fri 08:00–18:00 in the workspace business-hours timezone).                                  | Your scope |
| Incident volume       | Incidents created per period, split by urgency, with the previous period.                                                                          | Your scope |
| Response times        | Median time to acknowledge and to resolve per period.                                                                                              | Your scope |
| Response times (p90)  | p90 time to acknowledge and to resolve per period: the slow tail.                                                                                  | Your scope |
| When incidents start  | Incidents by weekday and hour, in your timezone.                                                                                                   | Your scope |
| Services scorecard    | Per service: incidents, change vs previous period, MTTA, MTTR and SLA.                                                                             | Your scope |
| Incidents by team     | Incidents per owning team in the period.                                                                                                           | Your scope |
| Incidents by priority | Incidents per priority in the period.                                                                                                              | Your scope |
| Incidents by urgency  | Incidents per urgency in the period.                                                                                                               | Your scope |

## On-call & responders

Load, fatigue, escalation.

| Metric                          | Definition                                                                                                                                       | Access     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| On-call hours                   | Scheduled on-call time in the period, from schedule layers and overrides.                                                                        | Your scope |
| Hours handling                  | Estimated time on incidents: for each assigned incident, acknowledgement to resolution (or period end), inside the period, excluding SLA pauses. | Your scope |
| Off-hours interruptions         | Assigned incidents created in the responder's evening, weekend or overnight hours, in their own timezone.                                        | Your scope |
| Responder load                  | Per person: incidents by working, evening and overnight hours, on-call and handling hours.                                                       | Your scope |
| Off-hours interruptions (trend) | Incidents that reached a responder in the evening or overnight, per period.                                                                      | Your scope |
| Escalation depth                | Incidents whose escalation reached each level. Level 1 is the first responder; higher levels mean nobody answered in time.                       | Your scope |
| Shift overrides                 | On-call overrides (cover, swaps) starting in the period on schedules you can see.                                                                | Your scope |

## Reliability & SLOs

Uptime, budgets, follow-up.

| Metric                 | Definition                                                                                               | Access     |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | ---------- |
| Uptime                 | Average uptime across the services in view: the share of the period outside recorded outages.            | Your scope |
| Error budget left      | The lowest share of error budget left among services with an uptime objective. Negative means overspent. | Your scope |
| Services over budget   | Services with an uptime objective that have used all of their error budget.                              | Your scope |
| Uptime & error budget  | Per service: uptime, downtime, objective and error budget left. Worst first.                             | Your scope |
| Postmortems published  | Share of resolved high-urgency incidents that have a published postmortem.                               | Your scope |
| Open action items      | Postmortem action items not yet completed for incidents in the period.                                   | Your scope |
| Overdue action items   | Open action items whose due date has passed.                                                             | Your scope |
| Completed action items | Postmortem action items completed for incidents in the period.                                           | Your scope |
| Recurring incidents    | Incident titles seen most often in the period: candidates for a permanent fix.                           | Your scope |

## Business services

Customer impact and cost. All six use the **Nearest 7/30/90** period.

| Metric                          | Definition                                                                                                  | Access     |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------- |
| Business services impacted      | Business services with any customer impact in the period.                                                   | Your scope |
| Customer impact hours           | Hours of customer impact summed across business services (overlapping incidents counted once per service).  | Your scope |
| Lowest business uptime          | Severity-weighted uptime of the worst business service, maintenance excluded.                               | Your scope |
| Estimated downtime cost         | Weighted downtime × revenue per hour, summed. Shown only to people who may see business-service financials. | Your scope |
| Most impacted business services | Business services ranked by hours of customer impact.                                                       | Your scope |
| Business service scorecard      | Per business service: tier, uptime, impact, incidents, MTTA, MTTR and cost.                                 | Your scope |

## Noise & AIOps

Alerts, grouping, suppression.

| Metric               | Definition                                                                                    | Period        | Access     |
| -------------------- | --------------------------------------------------------------------------------------------- | ------------- | ---------- |
| Alerts per incident  | Alerts grouped into each incident on average. High values point at noisy, duplicated signals. | Dashboard     | Your scope |
| Auto-resolved        | Share of resolved incidents closed by the source recovering, an automation or a timeout.      | Dashboard     | Your scope |
| Pages avoided        | Alerts that noise controls suppressed, dropped, appended or grouped instead of paging.        | Up to 90 days | Your scope |
| Alert compression    | Alerts received per incident created after noise controls.                                    | Up to 90 days | Your scope |
| Would avoid (shadow) | Pages that controls running in shadow mode would have avoided if switched on.                 | Up to 90 days | Your scope |
| Wrong grouping rate  | Share of grouped alerts that responders marked as wrongly grouped.                            | Up to 90 days | Your scope |
| Missing heartbeats   | Heartbeat monitors that are currently missing or late.                                        | Now           | Your scope |
| Suppressed by source | Alerts held back by maintenance windows and suppression rules, per source.                    | Up to 90 days | Your scope |
| Noisiest services    | Services sending the most alerts, with the incidents they became.                             | Dashboard     | Your scope |

## Changes

Deploys and change-linked incidents.

| Metric                  | Definition                                                                    | Access     |
| ----------------------- | ----------------------------------------------------------------------------- | ---------- |
| Change-linked incidents | Share of incidents linked to a deploy or change event: a change failure rate. | Your scope |
| Changes                 | Deploys and change events recorded on services in view.                       | Your scope |
| Riskiest changes        | Changes with the highest risk score in the period.                            | Your scope |

## Squire & AI

Insights, acceptance, AI usage.

| Metric                       | Definition                                                                         | Access         |
| ---------------------------- | ---------------------------------------------------------------------------------- | -------------- |
| Incidents with an insight    | Share of incidents where Squire recorded at least one finding.                     | Your scope     |
| Time to first insight        | Median time from incident creation to Squire's first finding (live findings only). | Your scope     |
| Findings accepted            | Share of rated Squire findings (similar, cause, change, runbook) marked useful.    | Your scope     |
| Triage suggestions accepted  | Share of triage suggestions (urgency, owner, duplicate) responders accepted.       | Your scope     |
| Squire answers rated helpful | Thumbs-up share of all rated Squire answers across the workspace. Up to 90 days.   | Administrators |
| AI tokens per day            | Tokens used by AI features per day across the workspace. Up to 90 days.            | Administrators |

## Runbooks & automation

Runs and success rate.

| Metric                     | Definition                                                                             | Access   |
| -------------------------- | -------------------------------------------------------------------------------------- | -------- |
| Runbook runs               | Runbook executions started in the period.                                              | Runbooks |
| Runbook success rate       | Share of finished runbook runs that succeeded.                                         | Runbooks |
| Runs started automatically | Share of runbook runs started by a trigger, schedule, API or chat instead of a person. | Runbooks |
| Runbook outcomes           | Runbook runs by final status.                                                          | Runbooks |
| Runbooks by runs           | Most-run runbooks with success rate and median run time.                               | Runbooks |

## Status pages

Subscribers and announcements.

| Metric                  | Definition                                                                | Access       |
| ----------------------- | ------------------------------------------------------------------------- | ------------ |
| Status page subscribers | Active subscribers across your status pages.                              | Status pages |
| New subscribers         | People who subscribed to a status page in the period.                     | Status pages |
| Subscriber bounce rate  | Share of subscribers whose address bounced, complained or was suppressed. | Status pages |
| Public announcements    | Status page announcements and incident updates published in the period.   | Status pages |

## Platform (admin)

MCP and admin usage.

| Metric            | Definition                                                      | Access         |
| ----------------- | --------------------------------------------------------------- | -------------- |
| MCP calls         | Requests AI assistants made through the MCP server.             | Administrators |
| MCP error rate    | Share of MCP calls that did not complete.                       | Administrators |
| MCP latency (p95) | 95th percentile duration of MCP calls that reached domain work. | Administrators |
| MCP calls by tool | Most-used MCP tools with failures.                              | Administrators |

## Layout

| Metric | Definition                                                                                              | Access     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------- |
| Text   | A heading or note to explain a section of the dashboard. Start a line with `# ` or `## ` for a heading. | Your scope |

## Use the catalog from the API

`GET /api/v2/reports/catalog` returns `dashboardMetrics` (the catalog entries you may see),
`families` and the grid (`12` columns, `80` px rows). Dashboard widgets created through the API
use these metric keys. Older widget keys are still accepted and mapped to their catalog metric.
`GET /api/v2/dashboards/{id}/data` returns `widgets` (one value per widget) and the saved
`filters`; the older `metrics` field is still included for existing integrations.

## Next steps

- [Create a dashboard](./create-dashboard)
- [Metrics reference](../../reference/metrics)
