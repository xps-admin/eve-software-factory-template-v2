# Foreman email autopilot: isolated eligibility candidate

Source baseline: xps-admin/eve-software-factory-template-v2 46b3cb8c1506fb908ad52681408aad561e6eaccf (PR #8 feature baseline). Master issue #13; email work package #14. This package does not modify, deploy, start, or schedule Foreman. Tested against synthetic inputs only. Run with Node.js 24: `node --test scripts/foreman-email-fixtures/*.fixture.ts`.

## Integration seam (not implemented)
- Use the existing Foreman Vercel Workflow and durable store. Read a validated work order and trusted runtime state, then persist an atomic claim with a stable ID, scope, exact source revision, budget and lease. Only a fixed, audited service dispatcher can map an allowlisted mode/operation to a read or isolated worker; the classifier grants no credentials and accepts no model-generated authority.
- Gmail is only the review notification channel. Reuse the established Eden sender and authenticated Xtreme Avatar approval surface. Never infer approval from subject, sender, reply, content, or a forwarded link. Email does not start work directly. An outbox keyed by owner/mission/gate/revision issues one notification, and a downstream failure leaves it pending rather than blindly resending.
- Authenticated Avatar decision records must atomically bind actor and tenant, exact stage and artifact hash, scope, cost, expiry and single-use nonce, then resume the same workflow ID. Check the existing receipt on replay. Protected changes require their specifically recorded approval and applicable independent Guardian and provider gates. No mail credentials or private transcript in Foreman.
- Limit the proposed initial campaign to three cycles and stop after two consecutive failures, unknown costs, closed gates, or changed scope/revision. Each new cycle must follow a verified receipt and changed evidence. Learning updates a versioned evidence entry or draft only, not privileges or production policy.
- Staging acceptance: one scoped synthetic stage packet, authenticated owner decision, one resume on the original workflow, immutable outcome and exactly one next gate; negative tests for stale and wrong-scope receipts, forwarded links, wrong reviewer, expiry, duplicates, interruption, and rejected Guardian. This package has not exercised these provider paths.

`agent/lib/foreman-email/reconcile.ts` contains the boundary adapter. It accepts
only server-verified decisions and requests a compare-and-set on the original
workflow's pending stage. Before exposing any route, bind and test the actual
authenticated decision verifier and atomic controller implementation. The fixture
controller is in memory; its success is not a production approval or recovery proof.
