# Eden Gmail → Foreman bridge activation (SM-AUTOPILOT-20261127)

## Existing sources and owners
- Canonical factory: `xps-admin/eve-software-factory-template-v2`, Issue #13, work package #14.
- Eden executive owns Gmail connections, Dot identity, approval UI and restricted message content. Do not move Google credentials to Eve.
- The existing Eve Workflow, not Gmail or ChatGPT itself, is the sole factory executor. No duplicate queue or scheduler.
- Source-only PR #18 supplies an envelope validator and `POST /intake/v1/eden-mail/prepare` on the existing Eve intake channel. The endpoint requires already authenticated service caller identity, validates a compact envelope, and returns `PREPARED_ONLY`. It **never** dispatches an agent.
- PR #16 is the separate review-decision guard and remains a draft; this bridge must not impersonate an owner decision or circumvent its revision/nonce/tenant checks.

## Eden-side subscriber contract (not installed by this PR)
1. Use the **existing** native Google Workspace / Gmail subscription or current hourly inspector. The subscriber must authenticate directly to the correct `eden@visualx.dev` or `eden@strategicmindsai.com` mailbox, read the immutable provider message ID, verified sender, complete recipients and body. Do not use user-supplied header strings as identity evidence.
2. Match exactly `[SM-AUTOPILOT-20261127][CYCLE n]` with n=1–4; reject any other recipient, personal/third-party message, `MODE=TEST`, `TEST ONLY`, stale event or mismatch. In particular, **the Gmail snippet may truncate the test flag**. Inspect the full body and do not promote a message to non-test until a trusted subscriber confirms it.
3. Atomically claim `mailbox + provider messageId + workId + cycle` in the existing ledger before contacting Eve. Replayed Gmail push events, duplicate mailbox copies and successive retries must return the same claim and not cause a second admission.
4. Send **only sanitized metadata** to `POST /intake/v1/eden-mail/prepare` over scoped Vercel OIDC or a preexisting approved server-side intake token. Never put a token in the Gmail body, GitHub logs, URLs, or ChatGPT prompt. Service authentication alone does not establish genuine Gmail origin; the subscriber is responsible for that.
5. Save the `PREPARED_ONLY` receipt and exact source SHA. Do **not** send this ticket to `/intake/v1/tickets`: the current generic ticket handler creates an unattended model session and may spend money. An authenticated admission/resume adapter, budget cap, durable lease and signed callback must be implemented and independently validated before genuine dispatch.
6. After a separately authorized factory mission completes, read source status through the same caller identity; require actual run ID, session/result, exact artifact revision and independent Guardian. Only then can Eden send the next bounded internal handoff (max 4, max 2 retries, no external recipients). Email acceptance, internal Etherverse OFFER, Dot ACK and Eve RESULT are separate receipts.

## Acceptance matrix
| Check | Required receipt |
|---|---|
| Source | exact branch SHA, isolated diff, TypeScript/Vitest, CI |
| Gmail | authenticated profile, source message ID, full-body test filter |
| Transport | one allowed sender/recipient; reject spoof, duplicate, stale and 5th cycle |
| Preparation API | authenticated service 200 `PREPARED_ONLY`; unauthenticated 401/403; malformed/test 422; no agent session |
| Persistent claim | same message across two events = exactly one ledger claim |
| Dispatch | separately approved, budget-capped Eve Workflow run ID, one work item |
| Review | authenticated exact-revision approval, Guardian certificate, rollback |
| Dot | correlated authenticated ACK and later RESULT, not merely delivered mail |
| Restart | same idempotency key survives process restart; retries capped |
| Production | separate owner release approval after independent validation |

## Stop and rollback
The source PR is reversible by closing PR #18. No production merge, provider permission, new subscription, secret, spend or schedule is authorized by this source patch. If authentication, quota, GitHub App scope or Vercel preview health cannot be verified, keep the bridge at PREPARED_ONLY and record BLOCKED with source URLs. The existing hourly reliability audit remains the fallback observer, not a second Foreman executor.
