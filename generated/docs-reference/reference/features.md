---
title: Product feature classification
description: Generated ownership and visibility classification for every discovered product surface.
type: reference
product_area: platform
audience: [developer, operator, administrator]
verification:
  level: source
  verified_at: 2026-11-30
  evidence:
    - generated/docs-discovery/current.json
    - generated/docs-contracts/current.json
---

# Product feature classification

Certification fails if any discovered node lacks an owner, classification, or
source. Public documentation is generated from public, administrator, and
operator contracts; internal nodes remain classified without becoming public
API promises.

- Total classified nodes: 5227
- Unclassified nodes: 0
- Evidence-backed generated claims: 6799
- Unsupported generated claims: 0
- Supported product nodes: 1323
- Documented supported nodes: 1275
- Undocumented supported nodes: 48
- Unresolved semantic contracts: 0

- `api`: 577
- `api-scope`: 75
- `authorization-action`: 90
- `configuration`: 2763
- `deployment-topology`: 4
- `enum`: 139
- `integration`: 28
- `limit`: 995
- `model`: 306
- `notification-provider`: 9
- `permission`: 59
- `runtime-role`: 8
- `ui`: 168
- `worker-lane`: 6

## Classification totals

- `ADMIN_FEATURE`: 213
- `INTERNAL_IMPLEMENTATION`: 3904
- `OPERATOR_FEATURE`: 712
- `PUBLIC_API`: 132
- `PUBLIC_FEATURE`: 266

The complete node-level contract, including provenance and extracted API
semantics, is stored in `generated/docs-contracts/current.json`.
