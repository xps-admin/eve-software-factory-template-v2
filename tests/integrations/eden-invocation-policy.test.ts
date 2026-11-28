import { describe, expect, it } from "vitest";
import {
  assessInvocation,
  MASTER_WORK_ID,
} from "../../agent/lib/integrations/eden-invocation-policy.js";

const good = {
  action: "prepare.review",
  approvalVerified: false,
  budgetVerified: true,
  callerIdentityVerified: true,
  estimatedIncrementalUsd: 0,
  eventId: "gmail:message:1234",
  model: null,
  project: "eve-foreman",
  source: "gmail.message.verified",
  tenantScopeVerified: true,
  workId: MASTER_WORK_ID,
} as const;

describe("Eden PRIME deterministic invocation gate", () => {
  it("permits review preparation, not execution", () => {
    expect(assessInvocation(good)).toEqual({
      allowed: true,
      eventId: good.eventId,
      execution: "PREPARE_ONLY",
      workId: MASTER_WORK_ID,
    });
  });

  it("rejects untrusted event sources and malformed event IDs", () => {
    expect(
      assessInvocation({ ...good, source: "drive.document.read" })
    ).toMatchObject({
      allowed: false,
      reason: "unverified_event",
    });
    expect(assessInvocation({ ...good, eventId: "x" })).toMatchObject({
      allowed: false,
      reason: "unverified_event",
    });
  });

  it("rejects spend, unknown cost and paid models", () => {
    expect(
      assessInvocation({ ...good, estimatedIncrementalUsd: 0.01 })
    ).toMatchObject({
      allowed: false,
      reason: "incremental_cost_not_zero",
    });
    expect(
      assessInvocation({ ...good, estimatedIncrementalUsd: null })
    ).toMatchObject({
      allowed: false,
      reason: "incremental_cost_not_zero",
    });
    expect(
      assessInvocation({ ...good, model: "openai/gpt-5-mini" })
    ).toMatchObject({
      allowed: false,
      reason: "model_not_verified_free",
    });
  });

  it("rejects unverified identity, tenant or cost guard", () => {
    expect(
      assessInvocation({ ...good, callerIdentityVerified: false }).allowed
    ).toBe(false);
    expect(
      assessInvocation({ ...good, tenantScopeVerified: false }).allowed
    ).toBe(false);
    expect(assessInvocation({ ...good, budgetVerified: false }).allowed).toBe(
      false
    );
  });

  it("does not authorize direct execution, merges, or outbound messages", () => {
    for (const action of [
      "run.worker",
      "merge.pr",
      "send.external",
      "grant.iam",
    ]) {
      expect(assessInvocation({ ...good, action })).toMatchObject({
        allowed: false,
        reason: "action_not_allowlisted",
      });
    }
  });

  it("isolates the work ID and the known projects", () => {
    expect(assessInvocation({ ...good, workId: "DIFFERENT" }).allowed).toBe(
      false
    );
    expect(
      assessInvocation({ ...good, project: "unrelated-client" }).allowed
    ).toBe(false);
  });
});
