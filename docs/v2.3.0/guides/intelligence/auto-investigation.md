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
  verified_at: 2026-11-30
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

When an alert opens an incident, Squire can gather evidence from the right telemetry for that service and
post a short analysis after the alert notification, without slowing paging. Administrators decide which
incidents get this, how deeply, at what cost and where the result goes. It is **off by default**.

Nothing here runs on the paging path: the alert is routed and people are paged first, then the
intelligence lane picks the incident up.

## How a decision is made

Rules live in policies at three scopes: a **service**, a **team** and the **workspace**. For an incident,
Squire looks at the service's policy first, then its team's, then the workspace's. Inside a policy, rules
are checked in order and **the first enabled rule that matches decides**. A policy whose mode is **Off**
stops the search; a policy without a matching rule hands over to its parent only when **Fall back to the
parent scope** is on.

Each rule picks a **depth**:

| Depth                     | What runs                                                                   | Model calls         |
| ------------------------- | --------------------------------------------------------------------------- | ------------------- |
| Nothing                   | Only the decision is recorded                                               | None                |
| Evidence only             | The telemetry evidence pack (see below)                                     | None                |
| Summary                   | The evidence pack, then one call that ranks likely causes from it           | One                 |
| Investigate               | The evidence pack, then a full investigation that starts from it            | Planner and model   |
| Summary, then investigate | A summary; a full investigation only if the summary is inconclusive or weak | One, sometimes more |

Every decision is recorded, with the rule, the facts it matched and the cost, and shown under
**Settings → Intelligence → Assistant → Auto-investigation → Recent decisions** and on the incident.

### Modes

- **Off**: nothing runs for that scope.
- **Shadow**: rules are evaluated and recorded as "would have run" with an estimated cost. Nothing is read
  and no model is called. Use it to tune rules on real traffic.
- **On**: matching incidents are handled as each rule says.

## Write rules

Open **Settings → Intelligence → Assistant → Auto-investigation** for the workspace policy, or a
service's **Squire** page for that service's own policy. Rules are edited as JSON, which is also the
export and import format, so you can keep policies in version control. Start from a template:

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
| `environments`      | The environment the alert names (for example `prod`)                                                                                               |
| `labels`            | Alert label conditions: `eq`, `neq`, `in`, `regex`, `exists`, `absent`                                                                             |
| `triggers`          | `CREATED`, `REOPENED`, `URGENCY_RAISED`, `PRIORITY_RAISED` (default: all four)                                                                     |
| `storm`             | `NONE`, `PARENT`, `CHILD` (default: storm children are skipped; their parent is handled)                                                           |
| `maintenance`       | `SKIP` (default), `INCLUDE`, `ONLY`                                                                                                                |
| `visibility`        | `PUBLIC` (default), `PRIVATE`                                                                                                                      |
| `time`              | A time zone, weekdays, `from` and `to`, and `INSIDE` or `OUTSIDE` the window                                                                       |

Regular expressions are checked when you save and refused if they can backtrack catastrophically.

**Changes are picked up.** An incident opened as P3 or low urgency and later raised to P1 or high urgency
is evaluated again, once, and the deeper rule runs. So is a reopened incident.

### What a rule does

| Field                                  | Default                 | Meaning                                                                                          |
| -------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| `depth`                                | (required)              | See the table above                                                                              |
| `startDelaySeconds`                    | 45                      | Wait for grouping to settle and flapping alerts to resolve first                                 |
| `onlyIfStillOpen`                      | true                    | Skip incidents resolved before the run starts                                                    |
| `reassess`                             | on, 10 min, 12/day      | Re-run on new alerts, notes, status or urgency changes, or deploys                               |
| `budget.maxTokens`                     | 40,000                  | Model tokens one investigation may use                                                           |
| `budget.dailyUsd`, `budget.monthlyUsd` | none                    | Money this rule may spend                                                                        |
| `budget.onExhaustion`                  | `DOWNGRADE_TO_EVIDENCE` | Or `SKIP` once the money is spent                                                                |
| `synthesisRoute`                       | `SUMMARIZE`             | The model route the one-call summary uses (`CLASSIFY` for a small model)                         |
| `evidence`                             | all signals, 30 min     | Which signals the pack reads, how far before the incident, and whether to compare with last week |
| `dedupWindowMinutes`                   | 360                     | Reuse a run on a correlated incident (same group or storm) this recent                           |
| `delivery`                             | war room, verdict       | Where and what to post (see below)                                                               |

**Simulate** replays the incidents of the last 1 to 30 days through the rules you are editing (with the
policies already saved for the other scopes) and shows how many incidents each rule would take and the
estimated model spend, before you save anything.

## Bind each service's telemetry

The evidence pack reads telemetry with fixed, vetted queries ("recipes") for each kind of connection, so
no model ever writes PromQL, Datadog or Scout queries. Squire needs to know which connection holds a
service's telemetry and what that service is called there.

On a service's **Squire** page, under **Telemetry bindings**, add a binding: the connection, the
environment it applies to (blank for every environment), and the service's name in that tool (OTel
`service.name`, the Datadog `service` tag), label matchers for Prometheus, Loki and Grafana, or an
entity id. Leave the recipes blank to use the defaults, or paste your own. **Test bindings now** reads the
last 30 minutes and shows the result.

Without a binding, Squire still reads the connection the alert's source implies (a Datadog alert, a
Datadog connection), using the service and environment the alert itself names. A name that could change a
query (quotes, braces, spaces) is never used; the pack reports it as missing instead.

**Suggest bindings** (on the Assistant page) proposes bindings from the alerts received in the last week
and from the service lists Scout and Prometheus report. Suggestions are not used until someone accepts
them on the service's page. The same section shows which services have no binding.

Default recipes:

| Connection          | Reads                                                                    |
| ------------------- | ------------------------------------------------------------------------ |
| base14 Scout        | Service KPIs, dependencies, error logs, recent traces                    |
| Datadog             | Request hits, errors and latency (vs last week), error logs, error spans |
| Prometheus, Grafana | Targets up, request rate, 5xx ratio, p95 latency (OTel HTTP metrics)     |
| Loki, Tempo         | Error log lines, erroring traces                                         |
| Elastic, CloudWatch | Error logs                                                               |
| Sentry              | Issues seen in the window                                                |
| New Relic           | Throughput, error rate, duration (NRQL), error logs                      |
| Azure Monitor       | Requests and failures, p95 duration, exceptions, error traces (KQL)      |

Uptime Kuma alerts carry their check's state, which the pack shows without any connection.

## The evidence pack

The pack covers from shortly before the incident opened until now: golden-signal metrics with the change
against the same window a week earlier, log lines grouped into templates (numbers and ids masked), trace
and error counts, dependencies, changes on the service, and a **Not read** list of what could not be read
and why (no binding, connection disabled or not shared with the team, read limit reached, read failed).

It appears on the incident page under **Telemetry evidence**, with the latest decision. Each viewer sees
only the sections read through connections they may use themselves. The investigation reads the pack
first, so it starts from facts instead of guessing queries.

Reads are bounded: at most 30 reads a minute per connection across all incidents, a short shared cache
so incidents on one service reuse the same reads, and each connection's own timeout and size limit.

## Control spend

- The **estimate** before a run uses your recent average price per token; the **actual** cost is recorded
  on the decision afterwards.
- A rule's `dailyUsd` and `monthlyUsd` cap what it spends. When the next run would exceed them, the rule
  falls back to evidence only (or skips, if you chose that).
- The workspace policy's `stormCap` (default 30 model runs per 10 minutes) makes further incidents
  evidence-only during an alert storm. Storm children are skipped unless a rule asks for them.
- A correlated incident links to a run already done for its group or storm instead of paying again.
- With AI off, every rule falls back to evidence only.

The usual AI settings still apply: the daily token budget, team and capability budgets, and the provider's
data class.

## Choose where it posts

`delivery.targets` takes any of:

- `ALERT_THREAD`: a reply under the original alert notification in the service's Slack or Teams channel.
- `WAR_ROOM`: the incident's Slack or Teams war room.
- `WEBHOOK`: a signed JSON POST to `webhookUrl` (HTTPS). It carries
  `X-OpsKnight-Signature: sha256=<HMAC of the body>`; the secret is shown to administrators under
  **Webhook signing secret** and changes when the encryption key is rotated.

An empty list keeps the result on the incident page only.

`content` is `VERDICT` (hypothesis titles, confidence and a link) or `SUMMARY` (adds the key metric
changes). Chat and webhooks never get log lines, error text or the model's explanations; those stay on the
incident page, behind each viewer's permissions. `updates` is `EDIT_IN_PLACE` (default), `POST_ONCE` or
`THREAD_UPDATES` (each re-assessment as a new reply). Quiet rules: `minConfidence`,
`suppressInconclusive`, `suppressIfResolved` (default on) and `maxPostsPerHour`.

## The old per-service switch

**Investigate high-urgency incidents automatically** on a service's Squire page keeps working as before.
Where an **On** auto-investigation policy governs the service (its own, its team's or the workspace's),
the switch steps aside so an incident is never investigated twice. The **Same as the old switch**
template reproduces its behaviour as a rule.

## New connections

Two connection kinds were added for this feature, under **Settings → Intelligence → Assistant →
Connections**:

- **New Relic (NerdGraph)**: a User API key and the numeric account id. EU accounts use
  `https://api.eu.newrelic.com` as the base URL.
- **Azure Monitor (Log Analytics)**: an Entra ID app registration (tenant id, client id and secret) with
  **Log Analytics Reader** on the workspace, and the workspace id. Workspace-based Application Insights
  tables are read through it.
