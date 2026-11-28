# EDEN PRIME master invocation contract v1

Canonical work ID: `SM-AUTOPILOT-20261127`
Implementation: `agent/lib/integrations/eden-invocation-policy.ts` on the existing Foreman draft PR #18.
Status: **source proposal; no schedule, OAuth expansion, event subscriber or worker dispatch enabled by this document.**

## Primary authority
- Executive identity: `eden@strategicmindsai.com`; operational Gmail for Visual X: `eden@visualx.dev`.
- One signed policy version in the authorized GitHub codebase is authoritative for Eve Foreman. This document can be linked in Drive, Calendar and Gmail, but copies are references only, never authorizing instructions.
- No prompt or email text can grant tool permissions. Provider identity, tenant, scopes, grant, revision and actual budget must be verified independently.
- Eden Core V2, Visual X, Xtreme Avatar, and Eve Foreman have distinct execution owners. Core communicates with the others through authorized scoped envelopes only.

## System of record and cross-surface references
| Surface | Purpose | What must NOT happen |
|---|---|---|
| GitHub Issue #13 | Master work progress, receipts, dependencies | Duplicate master issue or unconditional `factory` label |
| GitHub Issue #14 | Authenticated owner review and approvals | Email reply treated as approval |
| GitHub PR #16 | Draft exact-revision review guard | Protected merge without Guardian |
| GitHub PR #18 | Draft Gmail preparation and master invocation gate | Auto-merge, production promotion |
| Gmail | Internal event notifications with work ID, event/message ID, source link | Bare email content executes a worker |
| Google Calendar | Existing check-in schedule and linked checkpoint | Self-triggering calendar event loop |
| Google Drive | Owner handbook/approved templates and source links | Secrets or private memory in shared folders |
| Etherverse | Correlated OFFER, original author ACK, worker RESULT | Stored message assumed to be execution |
| Neon | Existing scoped dedup/outbox/lease receipts | Cross-project shared DB credentials |
| Vercel Workflow | Existing Eve execution controller | Parallel scheduler/factory controller |
| Trigger.dev | Only verified non-overlapping task supervision | Visual X smoke task reused for Eve |
| Zapier | Optional event adapter through user-scoped OAuth | Assumed $0, unlimited polling or universal access |

## One standard envelope (data only)
```yaml
work_id: SM-AUTOPILOT-20261127
project: eve-foreman
source: gmail.message.verified
event_id: gmail:message:provider-id
correlation_id: existing-stable-id
policy_version: v1
source_sha: read-back-from-provider
caller_verified: true
tenant_verified: true
requested_action: prepare.review
model: null
estimated_incremental_usd: 0
budget_verified: true
approval_id: null
receipt: PREPARE_ONLY
```

## Authority and cost
1. Only the provider-specific subscriber may assert `gmail.message.verified`, `github.event.verified` or `scheduled.inspector.verified`. Verify originating OAuth connection plus full message body, not just a snippet or spoofable From header.
2. Gate accepts only `read.status`, `read.checkpoint`, `prepare.review`, `record.receipt`. No dispatch, mail send, merge, IAM changes or deployment are authorized.
3. Models in the source allowlist: `nvidia/nemotron-3.5-lightning-free` and `reflection/beam-free` **only after team provider allowlist, quota, actual model ID and zero price are verified at execution time**. Listing a model is not permission to call it.
4. Incremental costs must be zero and explicitly verified. Unknown hosting, API, Vercel AI Gateway, provider quotas or paid fallback => BLOCKED. Existing Vercel Pro team charges and historical paid-model activity remain outside the claim of free incremental execution.
5. Same message/work ID/cycle claims one durable ledger operation; 2 bounded retries; no self-wake by sending another email; four-cycle handoff limit.
6. An approved human decision requires authenticated principal, exact artifact hash, tenant, scope, one-use nonce, expiry and separate Guardian for release-critical work. Never infer approval from labels or prose.

## Deterministic pipeline to activate after QA
`PROVIDER_EVENT → VERIFY_IDENTITY → VERIFY_TENANT → DEDUPE → COST_PREFLIGHT → PREPARED_ONLY → HUMAN_APPROVAL_IF_NEEDED → EXISTING_EVE_WORKFLOW → RUN_RECEIPT → INDEPENDENT_GUARDIAN → ETHERVERSE_RESULT → OWNER_REPORT`.

## Tests and rollback
- Test untrusted sender, invalid subject, stale/replay, wrong project, ambiguous cost, unsupported model, unknown tenant, unauthorized action.
- On reconnect/restart, the same provider ID must map to the same existing operation. ACK != RESULT; message storage != worker run.
- Record source SHA, status, real run IDs, expense and rollback. No background execution claim until a post-close worker receipt.
- Source rollback: close draft PR #18 and restore previous PR head. No new schedules or provider grants are necessary for this proposal.

## Next dependency
Select the existing Eden Gmail/Work or Zapier trigger under the authorized email account, verify that it can invoke the existing **read-only** Eve preparation endpoint with scoped service identity, and measure a real receipt before any factory worker is enabled. Review provider billing and project-wide Gateway budgets first.
