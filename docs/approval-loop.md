# Foreman PRIME email review loop: isolated source contract

Status: **SOURCE-ONLY IMPLEMENTATION, disabled in production**.
Parent issue: https://github.com/xps-admin/eve-software-factory-template-v2/issues/14

## Owner boundary
Eden / Xtreme Avatar owns Gmail, human review UX, verified identity, customer data and private memory.
Foreman owns only factory work, sandbox execution, checkpoints, evidence and receipts.
No Gmail OAuth tokens, Google account data, Neon memory or customer authorization are copied into EVE.

## Existing points of reuse
- EVE HTTP intake: `agent/channels/intake.ts`; bearer/OIDC/tenant trust must remain enforced.
- Signed HMAC + idempotency for callbacks: `agent/lib/intake/callbacks.ts`.
- GitHub release approval: `agent/lib/github/approval.ts`; unattended missions cannot ship.
- New pure contract guard: `agent/lib/approvals/review.ts`.

## Source-only implementation
`adjudicateReview` requires a **server-authenticated** actor, exact owner and tenant,
matching mission/stage, artifact SHA-256, revision and nonce, an unexpired ready
review, and a unique decision ID. It returns a proposed state and deterministic
event key; it **does not persist state, send email, or resume EVE**.

IMPORTANT: An implementer must supply `VerifiedReviewer` from an actual trusted
Xtreme Avatar authentication session after validating issuer, audience, membership,
status and current permissions. Never build it from email headers, message text,
a plain approval link or AI output.

The next server-side adapter must perform an atomic compare-and-set of the
current review tuple and append an immutable receipt in the same transaction.
A duplicate event should read back the original receipt, not execute again.
An approval of one stage does not approve spending, releases, external messages,
permissions or later stages.

## Required controlled sequence
1. A completed factory stage creates a uniquely keyed review packet and private artifact URLs.
2. Eden's authorized executive API enqueues **one** Gmail review email with readable
   scope, costs, SHA and an authenticated navigation link into the existing
   Xtreme Avatar V4 approvals page. No approval actions embedded in GET URLs.
3. Owner authenticates in Xtreme Avatar, selects approve / changes / reject / hold.
4. Server checks actor and exact revision; atomically records decision + outbox receipt.
5. Only an authorized approved stage passes to the original EVE Workflow's
   supported resume callback. Read back the original workflow ID/checkpoint.
6. Verify one actual worker continuation and one completion receipt; prepare the
   next review if it is eligible. Never create a second Workflow or scheduler.
7. A single reminder after expiry grace is permitted; no automatic approve.

## Missing integration pieces before enabling production
- Actual Xtreme Avatar V4 decision endpoint contract and authenticated approval
  page route (different owner/maintainer); do not assume the Figma frame is live.
- Durable SQL or existing native Workflow state adapter with atomic CAS,
  unique nonce and receipt, transaction tests, and tenant RLS.
- Gmail outbox provider write + delivery readback with sender eden@visualx.dev
  under Eden's own scopes, no EVE secret sharing.
- Exact EVE Workflow resume mechanism; do not reuse a broad "continue" prompt.
- Negative E2E tests for replay, forwarded links, cross-tenant access, stale
  hashes, denied Guardian release, cost cap, restart, and delayed webhooks.
- Independent Guardian signed review, correct code SHA and staged preview.
- Owner approval for protected production release.

## Acceptance test
Authenticated Eden mission -> one factory work item -> one verifiable review
packet -> Gmail message receipt -> authenticated owner decision -> atomic
one-time record -> existing Workflow continuation -> verified outcome. A second
attempt with the same nonce must not dispatch any additional job.

Local test command: `pnpm exec vitest run tests/approvals/review.test.ts`.
Run `pnpm validate` before proposing a draft PR. Until a provider-native live
receipt demonstrates the full path, status stays **NOT LIVE**.
