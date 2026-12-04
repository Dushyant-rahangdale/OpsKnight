---
title: Let Squire investigate incidents automatically
description: Write auto-investigation rules for any urgency, priority or severity, bind each service's telemetry, control spend, and choose where Squire posts.
type: how-to
product_area: intelligence
audience: [administrator, responder]
reader:
  status: SOURCE_VERIFIED
  task: Configure auto-investigation policies, telemetry bindings, budgets and delivery, and read the evidence on an incident.
verification:
  level: test
  verified_at: 2026-12-01
  evidence:
    [
      src/lib/intelligence/auto-investigation,
      src/lib/chatops/squire/publish.ts,
      tests/unit/auto-investigation-policy.test.ts,
      tests/unit/connectors-newrelic-azure.test.ts,
      tests/integration/intelligence/squire-auto-investigation.test.ts,
    ]
---

# Let Squire investigate incidents automatically

Connect your tools once and turn on one setting: when an alert opens an incident, Squire reads relevant
connected tools for that service and writes a short brief on the incident, and in Slack or Teams if you want.
It never slows paging: people are paged first, then Squire looks. It is **off by default**.

## Turn it on

1. Connect your tools under **Settings → Intelligence → Assistant → Connections** (Datadog, Grafana, Prometheus, Loki,
   Tempo, Base14 Scout, Elastic, Sentry, New Relic, Azure Monitor, CloudWatch, GitHub, GitLab, Azure DevOps,
   GitHub Actions, GitLab CI, Argo CD, Kubernetes, MCP).
2. Open **Settings → Intelligence → Assistant → Auto-investigation** and select **Investigate new incidents
   automatically**.
3. Choose:
   - **How deep**: **Evidence only** (no AI cost), **Brief** (evidence plus one AI call that ranks likely
     causes; recommended) or **Full investigation** (a multi-step AI investigation).
   - **Which incidents**: every new incident, high-urgency incidents, or P1 and P2 incidents.
   - **Full investigation for P1 and P2 incidents** (on by default with a brief).
   - **Post the brief in Slack or Teams**: in the incident's war room and under the alert notification.
   - An optional **monthly AI spend cap**.
4. Select **Save**. New incidents are checked from then on.

Squire can start with the service name from the alert, a catalog alias, or the OpsKnight service name.
Name-based matches remain leads. For reliable scope, configure and test the service and environment
binding on the service's **Squire** page. A successful connection authentication test does not establish
that the worker can read that service's telemetry.

## What Squire checks

For each incident, Squire prioritizes the alert source and explicit bindings among connections the
incident's team may use. Reads are bounded by call, time and evidence limits; unsupported reads and
exclusions are explained in the evidence. Metric recipes can compare with the same time a week earlier:

| Tool                           | What is read                                                            |
| ------------------------------ | ----------------------------------------------------------------------- |
| Metrics, logs and traces tools | Request rate, error rate, latency, error logs (grouped), failing traces |
| Sentry                         | Top issues and releases in the window                                   |
| GitHub, GitLab, Azure DevOps   | The code deployed in the window: files changed and line counts          |
| GitHub Actions, GitLab CI      | Failed runs in the window for the repositories those deploys came from  |
| Argo CD                        | The service's application: sync, health and last sync                   |
| Kubernetes                     | Workloads in the rollout's namespace that are not ready or stalled      |
| MCP                            | Only tools you allow-listed on the connection                           |

Code is matched through the deploys and changes recorded for the service itself (workspace-wide changes are
listed but never read as code): a change's commit or pull
request link, or its repository and commit (GitHub deployment webhooks). Patch text is never stored in the
evidence. Set **Org** on a GitHub, GitLab, GitHub Actions or GitLab CI connection (for example `acme`, or
several separated by commas) to limit it to that organisation's repositories: a change that points elsewhere
is not read. Every tool appears in the evidence with how its read went (read, no data, not matched, failing,
rate limited, not allowed), so a missing source is never silent.

A full investigation reads as the incident's owning team. When no team owns the incident, or the team
cannot open it (a private incident), it reads workspace-wide instead, still read-only. Private and public
only decide what the status page shows; they never stop an investigation. Each viewer sees the answer only
when they can open every source it cites. A workspace-wide run posts only a link in Slack, Teams, webhooks
and email, never its findings.

When **Full investigation** fails, the brief is written instead and the reason is recorded with the run.

## Depths

| Depth                     | What runs                                                                   | Model calls         |
| ------------------------- | --------------------------------------------------------------------------- | ------------------- |
| Nothing                   | Only the decision is recorded                                               | None                |
| Evidence only             | The telemetry evidence pack (see below)                                     | None                |
| Brief (Summary)           | The evidence pack, then one call that ranks likely causes from it           | One                 |
| Full investigation        | The evidence pack, then a full investigation that starts from it            | Planner and model   |
| Summary, then investigate | A summary; a full investigation only if the summary is inconclusive or weak | One, sometimes more |

Every run is recorded, with the rule, the facts it matched and the cost, under **Recent runs** on the same
page and on the incident.

## Advanced: rules as code

Under **Advanced** on the same page, the workspace policy can be edited as ordered rules instead. The simple
setup above is stored as rules too (ids starting with `quick-`); saving the simple setup replaces hand-written
rules. Team and service policies are set through the REST API; they take precedence over the workspace policy,
checked service first, then team, then workspace, and the first enabled matching rule decides. A policy in
**Off** stops the search.

Rules are edited as JSON or YAML (switch with
the buttons above the editor; **Export** downloads them), which is also the import format, so you can keep
policies in version control. **Add a rule without writing JSON** builds one rule from choices (urgency,
priority, severity, source, depth, delay, budget, where to post and a message template with a live
preview) and appends it. Start from a template:

- **Recommended tiers**: P1 or P2 investigate; high urgency gets a summary that escalates to an
  investigation when it is inconclusive; medium urgency gets a summary; low urgency gets evidence only.
- **Evidence only (no AI)**: every incident gets the evidence pack; no model is ever called.
- **Same as the old switch**: high urgency is investigated and posted in the war room.

A rule has an `id`, a `label`, a `match` and an `action`:

```json
{
  "rules": [
    {
      "id": "p1-p2",
      "label": "P1 or P2",
      "match": { "priority": { "in": ["P1", "P2"] } },
      "action": {
        "depth": "INVESTIGATE",
        "budget": { "dailyUsd": 20, "onExhaustion": "DOWNGRADE_TO_EVIDENCE" },
        "delivery": { "targets": ["ALERT_THREAD", "WAR_ROOM"], "content": "SUMMARY" }
      }
    },
    {
      "id": "low-prod",
      "label": "Low urgency in production, business hours",
      "match": {
        "urgency": { "in": ["LOW"] },
        "environments": { "in": ["prod"] },
        "time": {
          "timezone": "Europe/Berlin",
          "days": [1, 2, 3, 4, 5],
          "from": "09:00",
          "to": "18:00"
        }
      },
      "action": { "depth": "EVIDENCE", "delivery": { "targets": [] } }
    }
  ]
}
```

### What a rule can match

Every field is optional; the ones present must all hold. Lists take `in` (only these) and `notIn`
(anything but these).

| Field               | Values                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `urgency`           | `LOW`, `MEDIUM`, `HIGH`                                                                                                                            |
| `priority`          | `P1`–`P5`, `UNSET` (no priority yet), `OTHER` (any other string); `pattern` for custom schemes                                                     |
| `severity`          | `critical`, `error`, `warning`, `info`; `raw` matches the provider's own value (for example `Sev1`)                                                |
| `source`            | `BASE14`, `UPTIME_KUMA`, `DATADOG`, `GRAFANA`, `PROMETHEUS`, `CLOUDWATCH`, `AZURE_MONITOR`, `NEW_RELIC`, `SENTRY`, `ELASTIC`, `DYNATRACE`, `OTHER` |
| `services`, `teams` | Service and team ids                                                                                                                               |
| `businessServices`  | Business services the incident's service belongs to (services have no tags of their own)                                                           |
| `environments`      | The environment the alert names (for example `prod`)                                                                                               |
| `labels`            | Alert label conditions: `eq`, `neq`, `in`, `regex`, `exists`, `absent`                                                                             |
| `triggers`          | `CREATED`, `REOPENED`, `URGENCY_RAISED`, `PRIORITY_RAISED` (default: all four)                                                                     |
| `storm`             | `NONE`, `PARENT`, `CHILD` (default: storm children are skipped; their parent is handled)                                                           |
| `maintenance`       | `SKIP` (default), `INCLUDE`, `ONLY`                                                                                                                |
| `visibility`        | `PUBLIC`, `PRIVATE` (default: both; status-page visibility never gates investigation)                                                              |
| `time`              | A time zone, weekdays, `from` and `to`, and `INSIDE` or `OUTSIDE` the window                                                                       |

Regular expressions are checked when you save and refused if they can backtrack catastrophically.

**Changes are picked up.** An incident opened as P3 or low urgency and later raised to P1 or high urgency
is evaluated again, once, and the deeper rule runs. So is a reopened incident.

### What a rule does

| Field                                  | Default                 | Meaning                                                                                                                                                                                     |
| -------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `depth`                                | (required)              | See the table above                                                                                                                                                                         |
| `startDelaySeconds`                    | 20                      | Wait for grouping to settle and flapping alerts to resolve first                                                                                                                            |
| `onlyIfStillOpen`                      | true                    | Skip incidents resolved before the run starts                                                                                                                                               |
| `reassess`                             | on, 10 min, 12/day      | `ON_SIGNAL`: re-run on new alerts, notes, status or urgency changes, or deploys; `INTERVAL`: every debounce; `minDeltaPct`: with no new alert or deploy, only when a metric moved that much |
| `budget.maxTokens`                     | 40,000                  | Model tokens one investigation may use                                                                                                                                                      |
| `budget.dailyUsd`, `budget.monthlyUsd` | none                    | Money this rule may spend                                                                                                                                                                   |
| `budget.onExhaustion`                  | `DOWNGRADE_TO_EVIDENCE` | Or `SKIP` once the money is spent                                                                                                                                                           |
| `synthesisRoute`                       | `SUMMARIZE`             | The model route the one-call summary uses (`CLASSIFY` for a small model)                                                                                                                    |
| `routes.planner`, `routes.diagnosis`   | `CLASSIFY`, `DIAGNOSE`  | The model routes an investigation plans and concludes with                                                                                                                                  |
| `evidence`                             | all signals, 30 min     | Which signals the pack reads, how far before the incident, and whether to compare with last week                                                                                            |
| `dedupWindowMinutes`                   | 360                     | Link to a run on a correlated incident (same group or storm), or reuse the conclusion of an incident opened by the same alert fingerprint whose evidence is identical, this recent          |
| `delivery`                             | war room, verdict       | Where and what to post (see below)                                                                                                                                                          |

**Simulate** replays the incidents of the last 1 to 30 days through the rules you are editing (with the
policies already saved for the other scopes) and shows how many incidents each rule would take and the
estimated model spend, before you save anything.

**History.** Every save is kept as a revision; **History** lists them and **Restore** brings an earlier one
back as a new revision.

**Workspace-only settings** in the same JSON: `extraction` (where to find the service, environment and
entity in alerts; CloudWatch alarm dimensions are read with `cwdim:<Name>`), `stormCap`, `budget` (a cap for
the whole scope; team and service policies can set one too) and `autoUseSuggestionsAbove` (use discovered
binding suggestions at or above this confidence before anyone reviews them).

## Name overrides (optional)

The evidence pack reads telemetry with fixed, vetted queries ("recipes") for each kind of connection, so
no model ever writes PromQL, Datadog or Scout queries. Squire finds each service in each tool by name on its own;
an override is only for a service a tool calls something else.

On a service's **Squire** page, under **Telemetry name overrides**, add one: the connection, the
environment it applies to (blank for every environment), and the service's name in that tool (OTel
`service.name`, the Datadog `service` tag), label matchers for Prometheus, Loki and Grafana, or an
entity id. Leave the recipes blank to use the defaults, or paste your own. **Test bindings now** reads the
last 30 minutes and shows the result.

Without an override, Squire reads every connection the incident's team may use (the alert's own tool
first), with the service and environment the alert names, else a catalog alias, else the OpsKnight service
name in lower case with dashes ("Checkout API" → `checkout-api`). An override changes how its one
connection is queried; the other connections are still read. A name that could change a
query (quotes, braces, spaces) is never used; the pack reports it as missing instead.

**Suggest bindings** (on the Assistant page, and once a day on its own) proposes bindings from the alerts
received in the last week, from catalog aliases, and from the service lists every connection can report
(Scout, Datadog's service catalog, Prometheus and Grafana jobs, Loki and Tempo service names, Elastic APM,
Sentry projects, New Relic entities, Azure Application Insights roles and Resource Graph tags, the X-Ray
service graph). Suggestions are not used until someone accepts them on the service's page, unless the
workspace sets `autoUseSuggestionsAbove`. The same section shows which services have no binding and which
bindings to check (the last read failed, or nothing used them for 30 days). A binding's confidence moves
with responders' **Helpful** and **Not helpful** ratings of the evidence it fed.

Default recipes:

| Connection          | Reads                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| base14 Scout        | Service KPIs, dependencies, error logs, recent traces                                                                                                |
| Datadog             | Request hits, errors and latency (vs last week), error logs, error spans                                                                             |
| Prometheus, Grafana | Targets up, request rate, 5xx ratio, p95 latency (OTel HTTP metrics)                                                                                 |
| Loki, Tempo         | Error log lines, erroring traces                                                                                                                     |
| Elastic             | Error logs; APM traces (`traces-apm*`) through the traces capability                                                                                 |
| CloudWatch          | Error logs, faulting X-Ray traces                                                                                                                    |
| Sentry              | Issues seen in the window, releases in the window                                                                                                    |
| New Relic           | Throughput, error rate, duration (NRQL), error logs                                                                                                  |
| Azure Monitor       | Requests and failures, p95 duration, exceptions, error traces (KQL); resource metrics through Azure Monitor Metrics for the resource the alert names |
| MCP server          | Only the recipes you add (`capability: "mcp"`, the tool name as `query`, `arguments` with placeholders)                                              |

Enabled metric templates of the service (Services & changes → Metric anomaly evidence) run as recipes too,
and anomalies they detected in the window appear as their own section.

Uptime Kuma alerts carry the check's observation without needing a connection. The brief keeps the monitor ID, target, check type, heartbeat time, response time, and checker message when supplied. A single heartbeat response time is not a latency percentile, and a failed check does not establish an application root cause or an outage for every user.

For the most useful investigation, use Uptime Kuma's default **JSON** webhook body. Keep `monitor.id`, `monitor.name`, `monitor.type`, the target (`url` or `hostname` and `port`), and `heartbeat.status`, `heartbeat.time`, `heartbeat.msg`, and `heartbeat.ping`. Monitor tags named `service` and `env` (or `environment`) give OpsKnight an explicit telemetry mapping. Verify the same service and environment with **Test bindings now** before enabling automatic use of a suggested connection. The monitor's display name is a check label; it is not assumed to be the service name in every telemetry vendor.

Reduced custom JSON or plain-text notifications with Kuma's explicit `[Down]` / `[Up]` state markers are supported. Keep a stable monitor ID or name so a recovery can match its outage. Test notifications, pending checks, and maintenance transitions do not page. Missing identity, target, time, service mapping, or environment is reported as a gap; the worker does not reconstruct omitted fields or fetch an arbitrary alert-supplied URL.

DNS, TLS, connection, timeout, HTTP, keyword/JSON assertion, and missed push-heartbeat failures receive different follow-up checks. Squire uses the owning service's permitted telemetry bindings for corroboration. A missed push heartbeat or failed content assertion is not proof that the application is down. URL credentials and query parameters are removed from displayed target links.

The default payload is defined in [Uptime Kuma's webhook provider](https://github.com/louislam/uptime-kuma/blob/master/server/notification-providers/webhook.js).

## The evidence pack

The pack covers from shortly before the incident opened until now: golden-signal metrics with the change
against the same window a week earlier, log lines grouped into templates (numbers and ids masked), trace
and error counts, dependencies, changes on the service, and a **Not read** list of what could not be read
and why (no binding, connection disabled or not shared with the team, read limit reached, read failed).
Where a connection gives raw points, each metric also compares the minutes since the incident opened with
the minutes before (**since onset**) and scores that change against the earlier spread (**anomaly**; 3 or
more is unusual). Sections are ranked strongest first, carry a data class (log, error and trace text is
Personal), and link to the same view in the vendor's own UI where one exists.

It appears on the incident page under **Telemetry evidence**, with the latest decision. Each viewer sees
only the sections read through connections they may use themselves. The investigation reads the pack
first, so it starts from facts instead of guessing queries.

Reads are bounded: at most 30 reads a minute per connection across all incidents, a one-minute cache
shared by every OpsKnight instance so incidents on one service reuse the same reads, and each
connection's own timeout and size limit. A connection that answers 429 is left alone for a minute, one
that times out or cannot be reached for two minutes, on every instance.

Below the evidence, responders can rate the result **Helpful** or **Not helpful**.

## Control spend

- The **estimate** before a run uses your recent average price per token; the **actual** cost is recorded
  on the decision afterwards.
- A rule's `dailyUsd` and `monthlyUsd` cap what it spends. When the next run would exceed them, the rule
  falls back to evidence only (or skips, if you chose that).
- The workspace policy's `stormCap` (default 30 model runs per 10 minutes) makes further incidents
  evidence-only during an alert storm. Storm children are skipped unless a rule asks for them.
- A correlated incident links to a run already done for its group or storm instead of paying again, and an
  incident opened by the same alert fingerprint with identical evidence reuses the earlier conclusion.
- Team and service policies can cap their scope's spend with `budget` too.
- Live re-assessments pass the same checks, against the policy as it is now: once the policy is turned off
  or to Shadow, the rule is deleted or disabled, or a budget or the storm cap is reached, they stop.
- During a storm, the queue serves P1 and P2, then high, medium and low urgency incidents in that order.
- With AI off, every rule falls back to evidence only.

The usual AI settings still apply: the daily token budget, team and capability budgets, and the provider's
data class.

## Choose where it posts

With **Post the brief in Slack or Teams** selected, the brief is a card in the incident's war room and under
the alert notification: the likely causes with their confidence (or "Inconclusive"), the key metric changes,
every tool checked with how its read went, **Open incident** and **See evidence** buttons, and **Helpful** /
**Not helpful** buttons. A rating is recorded as the person who clicked (their Slack account must be linked to
an OpsKnight user who can open the incident) and only they see the reply. It is edited in
place when Squire re-assesses the incident, and each change of view is a reply in the thread. Explanations,
next checks and log text stay in OpsKnight, where each reader's access is checked.

In rules as code:

`delivery.targets` takes any of:

- `ALERT_THREAD`: a reply under the original alert notification in the service's Slack or Teams channel.
- `WAR_ROOM`: the incident's Slack or Teams war room.
- `CHANNEL`: a Slack channel (`#name` or id), or a Teams channel with its team and tenant ids.
- `EMAIL`: up to 10 addresses (`emails`); the email has the verdict and key signals only.
- `JIRA`: a comment on every Jira issue linked to the incident.
- `WEBHOOK`: a signed JSON POST to `webhookUrl` (HTTPS). It carries
  `X-OpsKnight-Signature: sha256=<HMAC of the body>`; the secret is shown to administrators under
  **Webhook signing secret** and changes when the encryption key is rotated.

An empty list keeps the result on the incident page only.

`content` is `VERDICT` (hypothesis titles, confidence and a link) or `SUMMARY` (adds the key metric
changes). Chat and webhooks never get log lines, error text or the model's explanations; those stay on the
incident page, behind each viewer's permissions. `updates` is `EDIT_IN_PLACE` (default), `POST_ONCE` or
`THREAD_UPDATES` (each re-assessment as a new reply). Quiet rules: `minConfidence`,
`suppressInconclusive`, `suppressIfResolved` (default on), `maxPostsPerHour` and `quietHours` (a time
zone with `from` and `to`; nothing is sent inside it). `template` replaces the default message: use
`{{title}}`, `{{verdict}}`, `{{confidence}}`, `{{signals}}`, `{{link}}` and `{{depth}}`.

Webhook, channel, email and Jira deliveries go through OpsKnight's durable queues, so they are retried and
recorded like every other notification. There is no timeline target: the result lives on the incident page.

## Quality and spend reporting

**Quality** on the Assistant page shows the last 30 days: runs, how many used a model, time to evidence
(p50 and p95), the inconclusive rate, the share rated helpful, model spend, how much of the prompt a
provider cache served, and how many runs were reused or linked.

## REST API

Administrators can manage everything here over REST v2 with the `auto-investigation:read` and
`auto-investigation:write` scopes: `/api/v2/settings/auto-investigation/policies` (list, create or
replace, delete, `/history`, `/rollback`), `/simulate`, `/decisions`, `/quality` and `/bindings`.
Writes use the same revision compare-and-set and audit as the settings page.

## The old per-service switch

**Investigate high-urgency incidents automatically** is no longer offered on a service's Squire page; the
workspace setting above replaces it, and the page says how many services still use it. A service that had
it on keeps it until the workspace setting covers it: saving the setting **On** for **Every new incident**
turns the old switch off on every service (audited as
`intelligence.auto_investigation.legacy_switch.retired`). With a narrower setting, the setting's rules decide
and the old switch still investigates incidents no rule matched. An incident is never investigated twice.

## New connections

Two connection kinds were added for this feature, under **Settings → Intelligence → Assistant →
Connections**:

- **New Relic (NerdGraph)**: a User API key and the numeric account id. EU accounts use
  `https://api.eu.newrelic.com` as the base URL.
- **Azure Monitor (Log Analytics)**: an Entra ID app registration (tenant id, client id and secret) with
  **Log Analytics Reader** on the workspace, and the workspace id. Workspace-based Application Insights
  tables are read through it; **Monitoring Reader** on resources adds their platform metrics, and Reader on
  subscriptions lets discovery read Resource Graph tags.
- **MCP server (read-only tools)**: the server's MCP endpoint, an optional service token, and the tool
  names Squire may call. Squire can call those tools in chat (`call_mcp_tool`); auto-investigation recipes
  use the connection only when a service token is set.
