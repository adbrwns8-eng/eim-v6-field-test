# Build 23: staging-only photo transport

The browser sends its established inspection payload with the original submission ID. A limited staging experiment converts the pictures into binary database parameters, so the database receives the same evidence bytes without base64 overhead on that hop. This change does not reduce the browser upload size or alter the size, metadata, or ownership of a saved photo.

## Opt-in and backward compatibility

- Only an HTTPS inspection page on one of the two existing staging origins explicitly accepted by the QA function can opt in, via one `photo-transport=binary` query parameter. An unlisted preview, another page, and production cannot opt in. Staging accounts still need the server-side synthetic fixture authorization and a separately opened test window.
- Only one eligible deficiency with one or two photos takes this route. An all-pass form or multi-deficiency form continues to use the established endpoint. Login, receipt recovery, alerts, acknowledgments, management views, and older records stay on the established endpoint.
- Once a submit request is attempted, a response loss is not permission to retry on the original endpoint. The app checks for a receipt first; if there is none, the same pending submission uses its original ID. There is no automatic crossover. A staging tester can remove the query switch to stop opting into future submissions, allowing a pending receipt to be checked on the ordinary route.
- The limited stage backend is not a production migration and is not provisioned or started by this branch. An expired or disabled QA window refuses new experimental writes.

## Verification

Run `npm test`, `npm run test:browser` and `npm run test:browser:photo-stage`. The latter uses real application controls and an intercepted synthetic database/API fixture. It verifies routing and receipt-first recovery, not hosting or binary DB capacity. Hosted staging previously passed the isolated prototype at 12, 35, and 50 simultaneous submissions with two ~197 KB synthetic images each. The complete hosted app, larger-photo scenarios, 100 active submissions, and a production rollout have separate gates. Neither this branch nor the test parameter authorizes a release.
