# Build 23 safety triage and in-app alerts

The additive `b23_safety_triage.sql` migration follows `b23_manager_workflow.sql`.
Do not apply it to a live backend as part of changing the development branch.

- The server evaluates the description when a new inspection is saved, takes the more
  severe of the reported and suggested RED/ORANGE/YELLOW levels, and audits both
  inputs and the final result. Existing clients that omit the severity stay RED.
  The rule set is conservative and not a substitute for field judgment.
  An expressly repaired-and-tested brake description in isolation is not an
  active brake failure; residual hazards and an employee-selected RED still win.
- RED instructs employees to stop use and follow site procedures without waiting
  for the app. Other levels retain corrective review restrictions. GREEN is only
  exposed by an independently verified closed record. No automated downgrade or
  automatic return to service is permitted.
- Critical alerts are written transactionally for active Plant and Safety Managers
  with explicit facility membership in the same organization. The submitter sees
  partial/unrouted coverage without being shown recipient identities. An in-app
  inbox polls while its page is visible; recipients acknowledge their own alert.
  Rotation Managers retain their existing corrective queue. A Safety Manager does
  not gain corrective edit/closure rights merely by receiving an alert.
- Alert queue insertion and recipient acknowledgment are distinct from delivery.
  No email, SMS, OS push, on-call fallback, or delivery receipt is implemented.
  Existing operational incident procedures still apply. Verify holder roles and
  facility mappings before any hosted acceptance test.
- Camera files up to 25 MB can be decoded locally where supported. Oversized or
  unsupported direct-upload formats are converted to a bounded JPEG where device
  decoding works. Images already under the cap remain unmodified. The upload
  target scales with the number attached (up to 300 KB per image), keeping a full
  32-photo vehicle submission below the 8 MB JSON request guard. Each finding
  accepts one required and one optional supporting inspection photo. Supporting
  and required photos are separate Before evidence; neither satisfies After Repair. No photo bytes are saved
  to persistent browser storage; uncertain network errors reuse the prepared
  payload in memory. A tab close or navigation still loses that payload.
- The recognized Vercel staging hostnames map the **Build 23 workflow client** to
  the separate staging Supabase project. Other unknown origins fail closed.
  Edge origins must be explicitly configured via the comma-separated
  `BOS_WORKFLOW_ALLOWED_ORIGINS` setting with no wildcard. This change does not
  bind the legacy index or other legacy clients to the staging backend.
- This work does not verify real-device camera support, existing hosted function
  and schema versions, approved role mappings, background notification delivery,
  storage growth/retention, or release readiness.
