import assert from "node:assert/strict";
import test from "node:test";
import { reconcileVerifiedDecision, type ExistingController } from "../../agent/lib/foreman-email/reconcile.ts";

const notice = { ownerId: "fixture-owner", tenant: "fixture",
  workflowId: "existing-workflow", pendingStageId: "stage-2",
  artifactSha256: "f".repeat(64), revision: "a".repeat(40),
  nonce: "0123456789-test-nonce-0001", expiresAt: 10_000 };
const decision = { ...notice, decisionId: "decision-2", verdict: "APPROVE" } as const;

function fixture(options: { production?: boolean; conflict?: boolean; stale?: boolean } = {}) {
  const seen = new Set<string>();
  const effects: unknown[] = [];
  const controller: ExistingController = {
    async readPending(workflowId) {
      assert.equal(workflowId, notice.workflowId);
      const revision = options.stale ? "b".repeat(40) : notice.revision;
      return { notice, work: {
        mode: "fix", operation: "patch-and-test-in-sandbox", scope: notice.tenant,
        revision, source: "trusted-controller", target: options.production ? "production" : "isolated",
        impact: "reversible", estimatedIncrementalCents: 0, id: "same-work",
      }, policy: { revision, scope: notice.tenant, seenIds: [], gateOpen: true,
        cycles: 0, consecutiveFailures: 0 } };
    },
    async commitAndEnqueue(input) {
      if (options.conflict) return "CONFLICT";
      if (seen.has(input.decisionId)) return "REPLAY";
      seen.add(input.decisionId);
      effects.push(input);
      return "ADMITTED";
    },
  };
  return { controller, effects };
}

test("an authenticated approval resumes the original workflow once", async () => {
  const { controller, effects } = fixture();
  const actual = await Promise.all([
    reconcileVerifiedDecision(decision, 1, controller),
    reconcileVerifiedDecision(decision, 1, controller),
  ]);
  assert.deepEqual(actual.sort(), ["ADMITTED", "REPLAY"]);
  assert.deepEqual(effects, [{ expectedNotice: notice, workId: "same-work",
    decisionId: decision.decisionId, next: "SANDBOX_ONLY" }]);
});

test("expiry, wrong tenant, stage, nonce, revision and artifact do not resume", async () => {
  const { controller, effects } = fixture();
  assert.equal(await reconcileVerifiedDecision(decision, 10000, controller), "DENIED");
  const invalid = [
    { tenant: "outside" }, { pendingStageId: "stage-3" },
    { nonce: "a".repeat(24) }, { revision: "b".repeat(40) },
    { artifactSha256: "e".repeat(64) }, { ownerId: "different-owner" },
  ];
  for (const patch of invalid) {
    assert.equal(await reconcileVerifiedDecision({...decision, ...patch}, 1, controller), "DENIED");
  }
  assert.equal(effects.length, 0);
});

test("a protected write or revision drift cannot be made automatic", async () => {
  for (const [options, result] of [[{production:true}, "WAIT"],
    [{stale:true}, "DENIED"]] as const) {
    const { controller, effects } = fixture(options);
    assert.equal(await reconcileVerifiedDecision(decision, 1, controller), result);
    assert.equal(effects.length, 0);
  }
});

test("revise, hold and reject never dispatch any work", async () => {
  const { controller, effects } = fixture();
  for (const verdict of ["HOLD", "REVISE", "REJECT"] as const) {
    assert.equal(await reconcileVerifiedDecision({...decision, verdict}, 1, controller), "WAIT");
  }
  assert.equal(effects.length, 0);
});

test("state conflict cannot dispatch and must re-read the existing stage", async () => {
  const { controller, effects } = fixture({ conflict: true });
  assert.equal(await reconcileVerifiedDecision(decision, 1, controller), "CONFLICT");
  assert.equal(effects.length, 0);
});
