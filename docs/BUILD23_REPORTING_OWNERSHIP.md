# Build 23 reporting-time ownership

The additive b23_z_reporting_ownership.sql migration follows the onboarding,
manager-workflow, and safety-triage migrations in that order. The embedded
workflow fixture applies it in the same order; npm test includes the moved-asset
and pre-upgrade quarantine regression. GitHub Build 23 checks now also trigger
when a SQL migration changes.

- New submissions capture the reporting mine, organization, and the asset
  label at submission under the asset row lock. Both the inspection and all of
  its findings keep those values. New writes without a snapshot fail closed.
- An employee's exact replay, acknowledgment and minimal receipt require their
  own report and current membership at the reporting facility. A manager's
  history, details, evidence, assignment and verification use that same
  facility and organization, never today's asset assignment. Role rules still
  apply. New inspections use the asset's current authorized facility.
- RED routing and receipt lookup use the reporting-time snapshot. An old alert
  still requires the original recipient's current facility access. Pre-upgrade
  alerts on unmapped findings are not exposed while ownership is unresolved.
- Legacy findings can be imported/backfilled only when the original source has
  explicit mine and organization, both match the configured mine, and the
  stable source asset ID is unambiguous. The migration never substitutes the
  asset's current facility. Source data is not rewritten during backfill or
  quarantine. A later approved corrective mutation mirrors source status only
  if source mine, organization, asset and status still match the permitted
  baseline contract.
- Pre-upgrade native rows did not snapshot organization. A triage mine alone,
  present-day staff membership or current asset ownership is insufficient proof.
  Unproven rows and their photos remain in place but are excluded from
  application histories, receipts and RED inboxes. The unproven native count
  is not disclosed to any tenant. Quarantined legacy rows with a known matching
  organization and an unresolved facility make that organization's existing
  action counter unavailable. Zero visible native findings is not evidence
  that the quarantine is empty.

## Hosted approval gates

This is source and synthetic evidence only. Before hosted application, verify
that the installed workflow signatures and behavior match the development
baseline, that legacy source mine/org fields really are reporting-time values,
and that stable asset mappings were not repurposed. Reconcile all pre-upgrade
unmapped open reports/alerts privately against reviewed source evidence;
do not backfill from today's asset or employee mapping. A reviewed migration
is needed to admit recovered native history; no interactive data repair path
is shipped here. Rehearse the additive migration and restore in an isolated
database before authorized rollout. No full hosted parity, historical
reconciliation, production migration or release is claimed.

### Local-only cutover check

Run the read-only tests/sql/b23-reporting-rollout-gate.sql in the isolated
upgrade rehearsal as its administrator after the additive migration. It
returns only aggregate unscoped native inspection/finding, imported finding
and open RED counts. Any nonzero result blocks cutover. Even a zero result
does not clear unresolved original legacy source rows (not all are imported)
or other release gates. Reconcile those separately. Do not expose a normal
production Action Required counter until historical ownership is reconciled;
it can otherwise appear to be zero while unowned records are held.
