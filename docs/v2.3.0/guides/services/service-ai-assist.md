---
title: AI assistance on services and business services
description: Health briefs, setup and target suggestions, dependency explanations, member suggestions, stakeholder drafts, error-budget forecasts and the Needs attention sort.
type: how-to
product_area: services
audience: [responder, administrator]
reader:
  status: SOURCE_VERIFIED
  task: Read a service's health brief, apply a suggested setup or target from history, review suggested dependencies in bulk, find missing business-service members, draft a stakeholder update and sort services by what needs attention.
verification:
  level: test
  verified_at: 2026-12-03
  evidence:
    [
      src/lib/intelligence/helpers,
      src/lib/services/attention.ts,
      src/lib/business-services/slo.ts,
      tests/unit/service-ai-facts.test.ts,
      tests/unit/service-setup-tuning.test.ts,
      tests/unit/dependency-bs-modelling.test.ts,
      tests/unit/service-ai-phase3.test.ts,
    ]
---

# AI assistance on services and business services

Every helper on this page starts from facts OpsKnight works out from your own data, limited to what you can
open. When an AI provider is set up, the facts are also rewritten as a short paragraph, labelled **Written by
AI**, with the facts underneath so you can check them. Without a provider you get the facts alone.

Nothing here changes a setting, accepts a suggestion or sends a message by itself. Each suggestion links to
the settings section where you make the change with the usual form, and every draft lands in a text box you
edit and send.

## Before you start

- Turn on **Settings → Intelligence → Show small helpers**. With it off, none of the buttons below appear.
- For the AI-written paragraphs, set up an AI provider under **Settings → Intelligence**. Each helper runs
  only when you click it, and results are reused for 24 hours.

## On a service

| Where                                           | What you get                                                                                                                                                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Overview → Health brief**                     | **Explain this service's health**: incidents in the last 30 days against the 30 days before, acknowledge and resolve times, escalation, reopen and after-hours rates, recurring titles, on-call gaps, recent changes and up to three next steps. |
| **Overview → Finish setting up**                | **Suggest a setup** (managers only): the escalation policy, alert source and team channel that services in the same team already use, each naming the service it comes from.                                                                     |
| **Settings → SLA & response**                   | **Targets from history**: acknowledge and resolve targets per urgency from the last 90 days (the time 75% of incidents met), and whether incidents open mostly in or out of business hours. Needs at least five incidents.                       |
| **Settings → Incident lifecycle → Ack timeout** | The same history, with a suggested acknowledgement timeout of about twice the median time to acknowledge.                                                                                                                                        |
| **Intelligence → Suggested dependencies**       | One sentence per suggestion explaining the evidence, for example how often incidents on one service followed incidents on the other. Administrators can **Approve all** or **Reject all** shown suggestions (up to 25 at a time).                |
| **Intelligence → Insights**                     | The service's insights, with feedback and an on-demand explanation.                                                                                                                                                                              |
| **Ask Squire**                                  | Opens Squire with the service attached.                                                                                                                                                                                                          |

## On a business service

| Where                         | What you get                                                                                                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why this status**           | **Explain in plain words**: one stakeholder-safe paragraph on what is affected, why and for how long. Shown only when the status is not operational. No people are named.                                       |
| **Members → Suggest members** | Services your critical members depend on (up to two hops) that are not members yet, ranked by how many members depend on them, and how many hand-marked incidents in 90 days would have been flagged with them. |
| **Error budget** KPI          | When downtime over the last 7 days, if it continued, would exceed the budget: "At the rate seen over the last 7 days, the error budget runs out in about N days".                                               |
| Squire                        | On a business-service page, Squire knows which business service you mean and can read its health, members and links.                                                                                            |

## Updates and reports

- **Notify stakeholders** on an incident: **Draft with AI** rewrites the message box from the incident's
  status, urgency, age and the business services it affects. The incident title is not sent to the AI
  provider. Review the text and send it yourself. It needs the same permission as sending.
- **Reports → Business impact**: **What drove this period** summarises the most affected business services,
  their impact time and incidents, and the postmortems you can open.
- **Services** list: the **Needs attention** sort ranks services by open incidents (weighted by urgency),
  unassigned open incidents, a missing escalation policy and a missing alert source. The badge lists the
  reasons.

## Troubleshooting

| Symptom                            | Check                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| No buttons at all                  | **Show small helpers** is off.                                                                           |
| Facts but no AI paragraph          | No AI provider is set up, the AI budget is used up, or the provider failed; the facts are still correct. |
| "Not enough history" on targets    | The service had fewer than five incidents you can open in the last 90 days.                              |
| A colleague sees different numbers | Every helper counts only what the person viewing it can open.                                            |

## Related

- [Business services](./business-services)
- [Create and manage a service](./manage-service)
- [Operations insights](../../operate/intelligence/operations-insights)
