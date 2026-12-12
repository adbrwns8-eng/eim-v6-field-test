# BOS Core and modules: first implementation

Run with Node 22+ and no package installation:

```sh
node --test bos-core/*.test.mjs
node bos-core/run.mjs
```

These commands run on fictional companies and users. No service, credentials or external network are needed.

| Owned by | Working in this implementation |
| --- | --- |
| Core | Trusted identity adapter boundary; site memberships and roles; first-use checkpoints and initials tied to a version; module enablement by site; scoped audit history; rollback in the in-memory store. |
| Inspections | Vehicle, stationary equipment and site safety checks; severity selected by checklist policy; one or two fictional evidence references; duplicate request replay; RED to Plant and Safety; assignment and due date; after evidence; separate approval and release. |
| Training | Practice refresher and completion record, not official training certification. |
| Shift | Check-in and check-out. |
| Dashboard | Optional read-only Action Required list and inspection/training counts for authorized roles, without reading source records directly. |

The module contract is API version 1: `id`, `init()`, named `actions(context, state, input)`, and optional `summary(context, state)`. Core constructs the trusted site/role context. Modules declare allowed roles; audit writes share the same transaction as workflow mutations. Disabled modules reject direct calls; their dashboard widgets report unavailable rather than zero. The site/tenant scope is part of the storage key. The example's owner can see summaries and the finding but cannot approve it; approval belongs to a Plant or Safety reviewer who did not record the repair.

## Release boundary

This is a runnable Node prototype, not an EIM replacement or a hosted app. The current store is in memory; the fixture tokens are not authentication; evidence references are not uploaded files; notifications are simulated inbox entries. Do not connect these fixtures to EIM or present their test results as hosted readiness. The next adapters are a verified server session, durable transactional storage, private photo storage with authorization, and a client. Add versioned tenant/site policy and approved checklists before use in the field. Finance imports, maintenance and inventory are separate future modules. The ASL app is not part of the field runtime.

See the architecture handoff for the broader module ownership and rollout gates.

## Local browser walkthrough

```sh
node bos-core/web.mjs
```

Open [http://127.0.0.1:8731](http://127.0.0.1:8731), sign in and complete the checkpoints as each fictional role, then run the employee → plant → mechanic → safety → owner steps on the same page. Stop the runner with Ctrl+C. This local-only harness runs the actual module code, with fictional identities and in-memory storage; it is not a production sign-in or an EIM preview.
