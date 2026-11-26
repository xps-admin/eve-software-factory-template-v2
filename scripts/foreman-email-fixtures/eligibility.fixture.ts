import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "../../agent/lib/foreman-email/eligibility.ts";

const sha = "a".repeat(40);
const state = { scope: "foreman:test", revision: sha, gateOpen: true,
  seenIds: [], cycles: 0, consecutiveFailures: 0 };
const job = { mode: "fix", operation: "patch-and-test-in-sandbox",
  scope: state.scope, revision: sha, source: "trusted-controller",
  target: "isolated", impact: "reversible", estimatedIncrementalCents: 0,
  id: "job-1" } as const;

test("allowlisted work is eligible for isolated execution only", () => {
  assert.equal(classify(job, state).action, "SANDBOX_ONLY");
});
test("audit is read-only, including on owned production", () => {
  assert.equal(classify({...job, mode: "audit", operation: "inspect-owned-config",
    impact: "read", target: "production"}, state).action, "READ_ONLY");
});
test("email cannot approve, dispatch or alter authorized scope", () => {
  assert.equal(classify({...job, source: "email"}, state).action, "IGNORE");
});
test("scope and exact revision must match", () => {
  assert.equal(classify({...job, scope: "other"}, state).action, "HOLD");
  assert.equal(classify({...job, revision: "b".repeat(40)}, state).action, "HOLD");
});
test("repeat delivery reuses a receipt, not a new action", () => {
  assert.equal(classify(job, {...state, seenIds: [job.id]}).action, "REPLAY");
});
test("budget and unknown cost fail closed", () => {
  assert.equal(classify({...job, estimatedIncrementalCents: 1}, state).action, "REVIEW");
  assert.equal(classify({...job, estimatedIncrementalCents: NaN}, state).action, "HOLD");
});
test("production writes and protected actions require review", () => {
  assert.equal(classify({...job, target: "production"}, state).action, "REVIEW");
  assert.equal(classify({...job, impact: "protected"}, state).action, "REVIEW");
});
test("no arbitrary tools and no infinite retry or recursion", () => {
  assert.equal(classify({...job, operation: "run-arbitrary-command"}, state).action, "HOLD");
  assert.equal(classify(job, {...state, gateOpen: false}).action, "HOLD");
  assert.equal(classify(job, {...state, consecutiveFailures: 2}).action, "HOLD");
  assert.equal(classify(job, {...state, cycles: 3}).action, "HOLD");
  assert.equal(classify(job, {...state, cycles: NaN}).action, "HOLD");
});
test("all nine modes stay in their exact effect classes", () => {
  const rows = [
    ["learn", "review-verified-receipt", "read", "READ_ONLY"],
    ["audit", "inspect-owned-config", "read", "READ_ONLY"],
    ["diagnose", "classify-known-failure", "read", "READ_ONLY"],
    ["fix", "patch-and-test-in-sandbox", "reversible", "SANDBOX_ONLY"],
    ["heal", "retry-known-isolated-task", "reversible", "SANDBOX_ONLY"],
    ["harden", "validate-defensive-controls-in-sandbox", "reversible", "SANDBOX_ONLY"],
    ["optimize", "test-bounded-change-in-sandbox", "reversible", "SANDBOX_ONLY"],
    ["enhance", "prepare-and-test-draft", "reversible", "SANDBOX_ONLY"],
    ["manage", "reconcile-receipts", "read", "READ_ONLY"],
  ] as const;
  for (const [mode, operation, impact, expected] of rows) {
    assert.equal(classify({...job, mode, operation, impact}, state).action, expected);
  }
});
test("malformed runtime targets fail closed", () => {
  // Simulate malformed transport data that bypassed a compile-time type.
  const bad = {...job, target: "other" as "production", mode: "audit" as const,
    operation: "inspect-owned-config", impact: "read" as const};
  assert.equal(classify(bad, state).action, "HOLD");
});
