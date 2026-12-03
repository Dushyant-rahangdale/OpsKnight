---
title: Schedule, share and present dashboards
description: Send a dashboard by email, Slack or Teams on a schedule, control who can open it, create read-only links for TVs, and run a wallboard playlist.
type: how-to
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Deliver, share and display a dashboard for other people.
verification:
  level: source
  verified_at: 2026-12-03
  evidence: ["src/components/reports/ScheduleDialog.tsx", "src/lib/reports/schedules.ts", "src/app/(app)/reports/schedules/page.tsx", "src/components/reports/SchedulesList.tsx", "src/components/reports/ShareDialog.tsx", "src/lib/reports/share-links.ts", "src/app/(public)/dashboard-share/[token]/page.tsx", "src/components/reports/SharedDashboardView.tsx", "src/components/reports/DashboardWorkspace.tsx"]
---

# Schedule, share and present dashboards

A dashboard always shows numbers for the person looking at it. Two people can open the same
dashboard and see different values because each sees only the incidents, services and metrics
they are allowed to read. Keep that in mind for every option on this page.

## Before you begin

- Sharing, scheduling and public links need `report.manage` and work only on a dashboard you own.
  Ready-made dashboards must be copied first with **Use this dashboard**.
- Turning public links on or off needs the Administrator role.
- For Slack or Teams delivery, create an incoming webhook (or a Teams Workflows webhook) for the
  channel first.

## Open the feature

Open **Reports › Dashboards** and select the dashboard. **Share** is next to **Refresh**;
**Schedule delivery** and **Present (TV mode)** are in the **⋯** menu. Schedules across all
dashboards are on **Reports › Scheduled**.

## Configure who can open a dashboard

1. Open the dashboard and select **Share**.
2. Under **Who can open it**, pick one:
   - **Only me** — nobody else can open it.
   - **A team** — members of one of your teams can open it. Pick the team from the list. The
     option is disabled if you are not in a team.
   - **Everyone in the workspace** — anyone with report access can open it.
3. Select **Save access**.

**Dashboard link** at the top of the dialog copies the address with the current filters. The link
never gets around the access you chose: someone who may not open the dashboard sees a not-found
page. People you share with can view, refresh, present and download it; to change it they use
**Duplicate** to make their own copy.

Only the owner sees the access and public-link sections. Changing access needs `report.manage`.

## Schedule delivery

You need `report.manage`, and the dashboard must be saved. A ready-made dashboard is copied first:
open it and choose **⋯ → Copy and schedule**, which saves your copy and opens its schedule dialog.
The **Scheduled** tab shows these steps under **How to schedule a dashboard**.

1. Open the dashboard, open the **⋯** menu and select **Schedule delivery**.
2. Select **New schedule** (or the edit button on an existing one).
3. Set **Repeat**: **Daily**, **Weekly** (pick the weekday) or **Monthly** (pick day 1–28).
4. Set **At** (the hour) and **Timezone**.
5. Set **Period covered**: **Same as the dashboard**, or the last 24 hours, 7, 30 or 90 days.
6. Under **Email to**, search and add people in the workspace (up to 25).
7. Optionally, under **Post to a channel**, choose **Slack (incoming webhook)** or **Microsoft
   Teams (incoming webhook or Workflows)** and paste the webhook URL. When you edit a schedule,
   leave the URL blank to keep the stored one.
8. Optionally, turn on **Include an AI summary** for a short AI paragraph above the numbers,
   written from each recipient's own numbers. See [Use AI in Analytics](./use-ai).
9. Leave **Active** on and select **Save schedule**.

A dashboard can have up to 10 schedules. Turn **Active** off to pause one without deleting it.

## How delivery works

### Who sees which numbers

- **Each email recipient** gets the numbers they are allowed to see, in their own timezone. A
  person who cannot open the dashboard is skipped and gets nothing; share the dashboard with them
  first.
- **A Slack or Teams channel** has no person behind it, so it gets the numbers as **you** (the
  schedule owner) see them. Only post to channels whose members may see that data.

If the owner later loses report access, the schedule stops sending.

### What a delivery contains

- **Email:** the headline numbers, the top rows of each table or chart, the period and timezone,
  an **Open dashboard** button, and a CSV link. The CSV link asks the recipient to sign in and
  needs `report.export`. The subject line carries the first two headline numbers.
  With **Include an AI summary**, an **AI summary** paragraph comes first.
- **Slack or Teams:** a short summary of the headline numbers and the top row of the first
  sections, with an **Open dashboard** link.

## Manage schedules on the Scheduled tab

Open **Reports › Scheduled** (`/reports/schedules`).

- **Dashboard deliveries** lists schedules you set up and schedules that send to you, with the
  next run time (or **Paused**). Delete your own schedules here. For someone else's schedule,
  select **Stop sending to me** to remove yourself.
- **Weekly overview emails** lists saved Overview views that are emailed to you every Monday.
  Change them from the Overview's **Views** menu.
- **Public dashboard links** (administrators only) turns read-only public links on or off for
  the workspace. See below.

## Create a read-only link for a TV or someone without a login

Public links are off until an administrator turns on **Public dashboard links** on the
**Scheduled** tab. Turning the switch off later revokes every existing link at once.

1. As the dashboard owner, open **Share**.
2. Under **Read-only link for a TV or someone without a login**, choose **Expires after** 1, 7,
   30 or 90 days.
3. Select **Create link** and copy it straight away: it is shown only once.

What a public link shows:

- The dashboard as **you** (the creator) see it today. If you lose access, or your account is no
  longer active, the link stops working.
- Only metrics that follow viewer scope. Administrator-only, runbook and status page metrics are
  left out, and so are **Responder load**, **Recurring incidents** and **Riskiest changes**,
  which name people, incidents or change text. The page says how many widgets were hidden.
- No drill-down, menus or links back into OpsKnight. The page refreshes every five minutes.

The dialog lists the active links with the last four characters, expiry and last viewed time.
Select **Revoke** to stop one. A dashboard can have up to 10 active links. An invalid, expired or
revoked link shows "Dashboard unavailable". Creating and revoking links is recorded in the audit
log.

## Present on a TV (wallboard mode)

1. Open the dashboard, open the **⋯** menu and select **Present (TV mode)**.
2. The dashboard opens full screen with a clock and without the app navigation. If the browser
   refuses full screen, the presentation layout still applies.
3. Select **Exit**, or press `Esc` to leave full screen, to return to the normal view.

To open straight into presentation, add `?present=1` to the dashboard address. To rotate through
dashboards, add `&rotate=<seconds>` (15 to 3600), for example
`/reports/dashboards/<id>?present=1&rotate=60`. The screen then moves through the dashboards you
can open (your default first, then the most recently updated) and shows "Rotating through N
dashboards every Ns".

Set **Auto-refresh** in the **⋯** menu (**Every minute**, **Every 5 minutes** or **Every 15
minutes**) so the numbers stay current; refresh pauses while the browser tab is hidden. For an
unattended screen, prefer a public link or a dedicated read-only account over a personal or
administrator session.

## Verify

- **Access:** ask a colleague in the chosen team to open the dashboard link, or open it in a
  private window as a user outside it and confirm you get not found.
- **Schedule:** on **Reports › Scheduled**, confirm the schedule shows the expected **Next** run
  time. Add yourself as a recipient to check the first email.
- **Public link:** open it in a private browser window and confirm the page says **Read-only
  view** and how many private widgets are hidden.

## Change or undo

- **Stop sharing:** in **Share**, choose **Only me** and select **Save access**.
- **Pause or delete a schedule:** edit it and turn off **Active**, or delete it from the
  **Schedule delivery** dialog or **Reports › Scheduled**.
- **Stop getting someone else's report:** select **Stop sending to me** on **Reports ›
  Scheduled**.
- **Revoke a public link:** select **Revoke** next to it in **Share**. An administrator can revoke
  every link at once by turning off **Public dashboard links**.

## Troubleshooting

- **Schedule delivery is missing from the menu:** you need `report.manage`, and the dashboard
  must be saved.
- **A recipient got no email:** they cannot open the dashboard, are inactive, or have no email
  address. Share the dashboard with them.
- **"Enter a Slack incoming-webhook URL":** the URL must be a Slack incoming webhook
  (`https://hooks.slack.com/…`); Teams needs an incoming-webhook or Workflows URL.
- **"Public links are off for this workspace":** ask an administrator to turn on **Public
  dashboard links** on the Scheduled tab.
- **"Revoke an old link before creating another":** the dashboard already has 10 active links.

## Next steps

- [Manage a saved dashboard](./manage-dashboard)
- [Dashboard metric catalog](./metric-catalog)
