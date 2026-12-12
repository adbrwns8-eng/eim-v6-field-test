# External design review and source cross-check

Two distinct outside reviews were received; the quarry-workflow review arrived twice. Neither review ran tests. The source check below was done directly against eCFR/MSHA.

## Applied in this revision

- One site Action Required list comes straight from Inspections. It uses the same finding ID through assignment, repair, and independent closeout. Managers and owners can see who owns the next step, the deadline, and whether a hold remains. It does not expose photos from a summary.
- The handoff test proves a new reviewer sees the same open case after repair; the case leaves the list only after verification. Role/site checks and audit scope are enforced in Core.
- First-use acknowledgment is not task qualification. Training v1 is practice only; don't treat a completed lesson or a shift check-in as permission to run equipment.

## Retained release gates

- Durable database transactions, private file authorization, and server-managed identity revocation are still required.
- Keep two-site isolation in the tests even if the first supervised pilot uses a single site.
- Plan a draining mode before allowing a production administrator to disable inspections while RED cases are open. Do not abandon active alerts or equate missing data with zero.
- Independent means the verifier did not record the repair in this build; verify additional restrictions on reporter, assignee, overrides, and return-to-service against approved site policy, rather than assuming the outside review made that policy.
- A module contract with a durable, versioned event/outbox and policy revision is a future release gate, not a claim about the in-memory demonstration.

## Official references and software choices

- [30 CFR 56.14100(a)–(d)](https://www.ecfr.gov/current/title-30/chapter-I/subchapter-K/part-56/subpart-M/section-56.14100): The operator examines self-propelled mobile equipment before its use on that shift. Safety defects must be corrected in a timely way, and hazardous equipment must be removed from service and effectively kept from use until corrected. The mine operator records safety-affecting defects on self-propelled mobile equipment that aren't immediately corrected and keeps those records available as specified. App RED labels, photo count, and the particular approval screen are product choices; an app status doesn't replace the required field measures.
- [30 CFR 46.9](https://www.ecfr.gov/current/title-30/chapter-I/subchapter-H/part-46/section-46.9): For mines subject to Part 46, record and certify covered training using Form 5000-23 or an equivalent containing the required information. The record calls for the trainee, training type/time/date, competent person, mine or contractor and location, required statement and designated signer, as applicable. A demo refresher or welcome checkbox is not certification. Check the actual mine's training plan, training type, deadlines, and records procedures before field use.
