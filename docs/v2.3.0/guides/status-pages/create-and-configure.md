---
title: Create and configure the status page
description: Configure up to two status pages, services, routing, access, and publication state.
type: how-to
product_area: status-pages
audience: [administrator, responder]
reader: { status: READER_COMPLETE, task: Create and publish the OpsKnight status page. }
verification:
  level: source
  verified_at: 2026-10-01
  evidence:
    [
      'src/app/(app)/settings/status-pages/page.tsx',
      'src/app/(app)/settings/status-pages/[pageId]/page.tsx',
      'src/components/status-page/StatusPageWorkspace.tsx',
      'docs/v2.3.0/assets/status-pages.png',
    ]
---

# Create and configure the status page

OpsKnight supports up to two status pages. One is the default and serves `/status`; the other serves `/status/{slug}`. Creation is disabled once both exist. Deleting the default page promotes the remaining one.

## Before you begin

List customer-facing services, choose a stable slug/domain, decide public versus authenticated access, and prepare branding/contact ownership. You need administrator access.

## Open the feature

Open **Settings → Status Pages**. If no page exists, select **Create Status Page**; otherwise open the existing page workspace.

![Status-page administration for the status pages, mapped services, and publication state](/docs/v2.3.0/assets/status-pages.png)

## Configure the page

1. Create the page in draft/disabled state with a clear public name and unique slug. A slug is 2 to 80 lowercase letters, numbers and single hyphens, with no leading, trailing or doubled hyphen; the console and the API apply the same rule, and renaming a page to a name another page uses is refused in both.
2. Map services, set their order, and enable **Show on page** only for customer-relevant services.
3. Configure branding, organization/contact details, allowed incident fields, and privacy mode.
4. Choose public access or **Require authentication**. Test restricted access in a signed-out browser.
5. Configure the default route and optional subdomain/custom domain only after DNS/TLS planning. A subdomain is a name under your own installation's host (the host of the configured app URL), so `acme` on an installation at `ops.example.com` is served at `acme.ops.example.com`; the page list, the page header and the preview show that address.
6. Preview the live snapshot, then enable/publish the page.

Each settings section (General, Appearance, Content, Services, Privacy, Advanced) has its own **Save** button, and a save publishes only the settings that section edits. An unsaved change in another section, such as a colour you tweaked in Appearance, stays unsaved and does not go live when you save Content.

## What OpsKnight does

The page workspace builds a public/preview snapshot from mapped services, incidents, announcements, privacy policy, and routing configuration. Disabled pages remain administrative drafts. Default routing, slug, subdomain, and custom domain are distinct resolution paths.

Creating a page (`status_page.created`) and making a page the default (`status_page.updated`) are recorded in the [audit log](../administration/audit-logs) with the acting administrator.

### How status, history and uptime are calculated

Each service's current status, history bars and 30- and 90-day uptime come from its public incidents. An incident is an outage from its creation until it is resolved, whatever its status in between: a snoozed incident still shows and still counts, and snoozing an incident later never erases a past outage. This is the same rule as service uptime in Analytics. Two things never count against a public page: suppressed incidents (noise controls or a maintenance window held them, and they are never announced publicly) and maintenance. Private incidents never appear on a status page, so a service's public uptime can be higher than its uptime in Analytics.

## Verify the page

Open the exact public URL in a private browser. Confirm access behavior, branding, service order/status, announcement visibility, and absence of private fields. Trigger and resolve a synthetic incident and verify the projected update.

## Change or undo

Disable the page before risky routing/privacy changes. Preserve the old domain until the new route is verified. Removing a service hides future projection but does not erase historical operational records.

## Troubleshooting

- **Cannot create another page:** two pages are supported; delete a page you no longer need first.
- **Page unavailable:** check the badge on the page card. **Published** means the public page is being served; **Publishing** means the latest change is still being built; **Publish failed** means the last build failed and visitors may see the unavailable page; **Draft** means the page is disabled. Then confirm route resolution, DNS/TLS, and access mode.
- **Service missing:** map it and enable **Show on page**.
- **Private data visible:** disable the page, correct allowed fields/privacy, rebuild snapshot, and retest signed out.

## Next steps

- [Manage subscribers and API access](./subscribers-and-api-access)
- [Publish an incident update](./publish-update)
