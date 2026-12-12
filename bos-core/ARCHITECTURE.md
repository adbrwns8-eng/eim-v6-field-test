# BOS Core and optional modules
**Engineering handoff and acceptance matrix · December 12, 2026**

## Decision

Build one modular BOS app, not one copy per site or customer. Keep Core small, enable modules per tenant, and enforce tenant, facility, and action permissions on the server. Reuse the Build 23 inspection pilot as the first module, not as the security model for every future module. Keep financial detail and ASL outside the general operations data boundary.

**Verified baseline:** [Build 23 PR #13](https://github.com/adbrwns8-eng/eim-v6-field-test/pull/13) was open and draft at [55385782](https://github.com/adbrwns8-eng/eim-v6-field-test/commit/55385782ede2b0f86aa58de0cc64c09e6f061e10). The pilot uses a static frontend and Supabase test backend. Its declared suites include role/membership, two-site, 35/50/100 functional workload, interruption/retry receipts, reporting ownership, and photo transport. These are reuse candidates, not proof of live capacity, real assignments, or optional module readiness. Existing RED delivery is in-app; a queue entry does not mean someone saw it.

## Module boundaries

| Component | Owns | Uses from Core | Does not own |
|---|---|---|---|
| **Core** | Tenant/site registry, identities and lifecycle, role/site grants, module entitlement, policy checks, audit, event envelope, health and configuration | — | Inspection records, financial entries, maintenance plans, or ASL sessions |
| **Inspections** | Site and vehicle reports, classification, assignments, RED inbox, corrective evidence, independent verification, authoritative inspection counts | Sites, signed-in actor, scoped permissions, audit; private evidence references | General work-order scheduling, approved actuals, or authorization to return equipment to service |
| **Training** | Training categories, course/task requirements, signatures, refresher status and scoped records | Identity, role/site policy, evidence/audit | HR disciplinary records or financial data |
| **Operations** | Two-hour lead reports, reviewed KPI snapshots, production/site/shift filters, management review | Identity/site policy plus approved module summaries | Inspection, accounting or inventory source transactions |
| **Maintenance + Inventory** | Asset and part masters, work orders, PM, service meters/downtime; stock receipts, issues, reservations and adjustments | Core tenancy/sites/audit; explicit inspection-to-work-order link | Inspection triage, verifier approval, or stock changes inferred from a chat/report |
| **Finance & Budget · optional** | Approved budget baselines, actual imports, separate forecasts, period close/review, GL and source mapping | Core identity and separately granted finance capability; operational measures when approved | Public/ordinary Operations views; personnel pay details unless separately in scope |
| **ASL · separate product** | Its own users, sessions, media, consent and deployment | No BOS integration required | BOS tenants, rosters, shift/site records, photos, finance or credentials |

## Implementation contracts

- **Authorization:** Evaluate `active identity AND active tenant/site membership AND module enabled AND permission for this operation` on every request. Portfolio/owner, plant, rotation, safety, mechanic and inventory capabilities are not interchangeable. Dual-site or temporary rotation access must be explicitly granted and expire when applicable. An entitlement is not an access grant. A site's name or active UI selection never grants access.
- **Shared identities and history:** Use stable opaque IDs. Each authoritative record carries its tenant and the site at the time of the action; keep those historical fields even if an asset or worker moves. Preserve approved historical access policy and make reports show the original site. Modules should not join another module's private tables to sidestep permissions.
- **Audit and notifications:** Append an attributed, timestamped audit record with tenant/site, module, action, record ID, outcome and correlation ID; do not copy credential, photo or finance payloads into logs. Where modules must respond to changes, use a versioned event with event ID, type, tenant/site, timestamp, producer, record reference and correlation ID. Write with the source transaction; consumers handle duplicate/replayed IDs safely. Distinguish queued, delivered (where verifiable), and acknowledged. Keep approved stop-use procedures available without BOS.
- **Projections:** Start with explicit schema/module boundaries and auditable read projections, not a service rewrite. Operations consumes verified source summaries and preserves units, revision, time, completeness and drill-through permission. Finance uses distinct Budget / Actual / Forecast scenarios and as-of versions; missing is not zero, and unapproved values are not published. Keep underlying imports, hidden workbook detail, and restricted links out of mixed-audience pages.
- **Release and data:** No production enrollment, migration, secret reuse, or deployment as part of this handoff. Keep dev/staging and production separate. Use synthetic fixtures, test migration/restore privately, and enable modules independently. Never set optional finance or ASL on by default.

## Acceptance matrix

| Gate | Minimum passing evidence | Current disposition |
|---|---|---|
| Core identity and permissions | Expiry/revocation takes effect on next request. For synthetic JK Farms and Borland, allow explicit one-site and dual-site grants as intended; block unauthorized module/site access. Disabled module rejects server calls, not just its menu. Record negative outcomes safely. | Build 23 role suite is relevant; portable Core/module governance is not verified. |
| Core audit and historical site | History stays on original site after asset/worker remap; assignment changes retain actor/time lineage. Replay delivers one logical result. New audit/log exports contain no secrets or raw financial/media payloads. | Inspect candidate reporting-ownership tests; Core-wide policy and operational mapping are still release gates. |
| Inspections | Two-site synthetic employee → manager → different verifier journey; one required and one optional before photo, current repair evidence, safe severity escalation, drop/retry idempotency, preserved receipt, photo reload. Verify both Plant and Safety acknowledgments and organization-approved manual fallback separately. | Pilot candidate; real site, device and routing acceptance separate. |
| Training | Depending on job category, enroll record, capture required signatures, prevent unauthorized editing, issue approval with history, and view status in appropriate site scope using synthetic identities. | Existing onboarding baseline; future module extraction and training completeness not verified. |
| Operations | Submit day/night reports for both sites; validate revisions, deduplicate, keep explicit missing versus zero, and check approved snapshots and site/period filters against verified source records. | Existing dashboard/workbook planning and Monday review; no assumption of a live feed. |
| Maintenance / Inventory | Link a deficiency and work order once; test PM due, asset transfer, stock receipt/reservation/issue, reconciliation, failed transaction recovery, and permission-controlled closure. Inspection state stays independent. | Module acceptance work; not a Build 23 release claim. |
| Finance & Budget | Approved per-site monthly Budget/Actual/Forecast comparisons trace to source and revision; closed period is protected; unauthorized roles cannot view, export, drill through, or infer restricted detail through combined views. | Optional private module; mapping, approval and forecast method not verified. |
| ASL | Separate deployment and test users; no BOS credential, API, database or storage dependency. | Separate lane; not a BOS release gate. |

## Build sequence

1. Inventory the existing endpoints and migrated tables against this ownership map. Specify permission IDs and synthetic tenancy/site fixtures first.
2. Extract Core identity, sites, permission checks and audit behind the existing Inspection interfaces; validate backward compatibility before routing any other module through it.
3. Add Training and Operations projections without introducing a second writer. Complete per-module acceptance before adding Maintenance/Inventory or private Finance. Do not tie ASL delivery to any BOS release.
4. Record commit, environment, fixture version and outputs for each gate. Owner-approved roles/routes, successful backup restore, and explicit production release remain separate sign-offs.
