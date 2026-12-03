---
title: Use AI in Analytics
description: Ask Squire about the numbers on screen, summarise a dashboard, get an AI summary in scheduled reports, and read the Unusual this week note.
type: how-to
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Use Squire and the AI helpers to read and act on Analytics.
verification:
  level: source
  verified_at: 2026-12-03
  evidence: ["src/components/squire/page-context.ts", "src/lib/intelligence/squire/tools-analytics.ts", "src/lib/intelligence/squire/deterministic.ts", "src/lib/intelligence/helpers/dashboard-summary.ts", "src/components/reports/WidgetCard.tsx", "src/components/analytics/MetricChangeWhy.tsx", "src/components/reports/ScheduleDialog.tsx", "src/lib/reports/schedules.ts", "src/lib/reports/resolve.ts"]
---

# Use AI in Analytics

Squire, the OpsKnight assistant, knows which Analytics page you are on and can read the same
numbers you see. Every figure in its answer comes from the report engine, says which period it
covers, and links to the view so you can check it. The other AI helpers on the page follow the
same rule: the numbers are always shown beside the AI wording.

## Before you begin

- **Squire** needs **Show the assistant** on under **Settings → Intelligence → AI**. For AI
  answers, **Enable AI** must be on with a provider added; without one, Squire answers in basic
  mode from your incident data.
- **Summarise this dashboard** and the **AI summary in scheduled reports** need **Show small
  helpers** on under **Settings → Intelligence**, plus **Enable AI** for the AI wording.
- Everything runs with your own access. Squire and the summaries never see incidents, services
  or metrics you cannot open, and they use the workspace AI budget.

## Ask Squire about the page you are on

1. Open **Analytics** (the Overview tab), a dashboard, **Business impact** or **Scheduled**.
2. Open Squire. The context chip says **Analytics** or **This dashboard**, and the starter
   questions are about the page, for example **What changed this period?** or **Summarise this
   dashboard for leadership**.
3. Ask in your own words, for example "why did time to resolve go up?" or "which services drive
   most incidents this month?".

Squire uses the period and filters on screen unless you name others. It can:

- read any metric in the [metric catalog](./metric-catalog) that you may see;
- explain which services moved incident count, time to acknowledge or time to resolve against
  the previous period (from daily totals of complete days, so they can differ slightly from the
  live number);
- read every widget of the open dashboard, or another one you name;
- list the incidents behind a number (all, open, SLA breached, escalated, after hours);
- read the business-impact report.

## Ask about one widget

On a dashboard, open a widget's **⋯** menu and select **Ask Squire about this**. Squire explains
what the widget shows now, how it compares with the previous period and what is driving it.

Under a number that has a **Why?** line, open **Why?** and then **Continue in Squire** to dig
into the change.

## Let Squire prepare a dashboard change

Ask, for example, "make me a dashboard with incident count and median time to resolve for the
last 7 days", "add MTTR p90 to this dashboard" or "email this dashboard every Monday".

Squire answers with a link. The link opens the change ready for you to review: a draft dashboard
(created only when you select **Create**), the dashboard in edit mode with the widgets added
(saved only when you select **Save**), or the schedule dialog. Nothing changes until you save.
You need `report.manage`, and you can add widgets only to dashboards you own.

## Summarise a dashboard

Open a saved or ready-made dashboard and select **Summarise this dashboard** above the widgets.
You get a short paragraph about what stands out, with the numbers it used folded under **Show
the facts**. Change the period or a filter and select it again for a fresh summary.

## Add an AI summary to a scheduled report

In the schedule dialog, turn on **Include an AI summary**. Each email then starts with a short
paragraph labelled **AI summary**, written from the numbers in that person's own email, so it
never mentions anything they may not see. A Slack or Teams channel gets a summary of the owner's
numbers, like the rest of its message. The summary is left out when the AI helpers are off, the
budget is used up or the provider fails, and while small helpers are off; the numbers are always
sent.

## Read the Unusual this week note

The **Incidents** number can show **Unusual this week** with up to three services whose incident
count this week is far above their usual weekly rate, for example "Checkout (12 vs about 2 a
week)". It is a statistical check, not AI, and it covers only the services in the widget's
filters.

## Verify

- Open Squire on a dashboard: the chip says **This dashboard**.
- Ask for a number and open the link at the end of the answer: the view shows the same number.
- Select **Summarise this dashboard** and open **Show the facts**: the numbers match the widgets.

## Troubleshooting

| What you see | Why | What to do |
| --- | --- | --- |
| No **Ask Squire about this** item | The assistant is hidden | Ask an administrator to turn on **Show the assistant** under Settings → Intelligence → AI. |
| No **Summarise this dashboard** button | Small helpers are off | Turn on **Show small helpers** under Settings → Intelligence. |
| Squire says it cannot change dashboards | You do not have `report.manage` | Ask for report management access, or ask the owner. |
| The summary shows only the facts | AI is off, no provider, or the budget is used up | Check **Enable AI**, the provider and the budget under Settings → Intelligence → AI. |

## Next steps

- [Read and filter a dashboard](./read-dashboard)
- [Schedule, share and present dashboards](./schedule-and-share)
- [Squire everywhere](../intelligence/squire-everywhere)
