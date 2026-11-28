import { describe, expect, it } from "vitest";
import {
  adjudicateReview,
  type ReviewDecision,
  type ReviewPacket,
} from "../../agent/lib/approvals/review.js";

const sha = "a".repeat(64);
const current: ReviewPacket = {
  artifactSha256: sha,
  expiresAt: "2026-11-27T12:00:00.000Z",
  missionId: "mission-1",
  nonce: "single-use-nonce",
  reviewerId: "owner-1",
  revision: 3,
  stage: "plan",
  status: "ready",
  tenantId: "tenant-1",
};
const decision: ReviewDecision = {
  artifactSha256: sha,
  choice: "approve",
  decisionId: "decision-1",
  missionId: "mission-1",
  nonce: "single-use-nonce",
  revision: 3,
  stage: "plan",
};
const actor = { authenticated: true, subject: "owner-1", tenantId: "tenant-1" };
const now = new Date("2026-11-26T12:00:00.000Z");

describe("authenticated exact-revision email review contract", () => {
  it("approves only the exact current artifact and emits deterministic receipt key", () => {
    const a = adjudicateReview(current, decision, actor, now);
    const b = adjudicateReview(current, decision, actor, now);
    expect(a.ok).toBe(true);
    expect(a).toEqual(b);
    if (a.ok) {
      expect(a.next.status).toBe("approved");
    }
  });
  it("does not trust email content as authentication", () => {
    expect(
      adjudicateReview(
        current,
        decision,
        { ...actor, authenticated: false },
        now
      )
    ).toMatchObject({ ok: false });
  });
  it("denies wrong tenant and wrong reviewer", () => {
    expect(
      adjudicateReview(current, decision, { ...actor, tenantId: "other" }, now)
    ).toMatchObject({ ok: false });
    expect(
      adjudicateReview(current, decision, { ...actor, subject: "other" }, now)
    ).toMatchObject({ ok: false });
  });
  it("rejects stale revisions, different hashes, nonces and mission IDs", () => {
    for (const change of [
      { revision: 4 },
      { artifactSha256: "b".repeat(64) },
      { nonce: "wrong" },
      { missionId: "other" },
      { stage: "release" },
    ]) {
      expect(
        adjudicateReview(current, { ...decision, ...change }, actor, now).ok
      ).toBe(false);
    }
  });
  it("rejects expiry and settled review replay", () => {
    expect(
      adjudicateReview(current, decision, actor, new Date(current.expiresAt)).ok
    ).toBe(false);
    expect(
      adjudicateReview({ ...current, status: "approved" }, decision, actor, now)
        .ok
    ).toBe(false);
  });
  it.each([
    ["changes", "changes_requested"],
    ["reject", "rejected"],
    ["hold", "on_hold"],
  ] as const)("maps %s to %s without auto-advancing", (choice, expected) => {
    const result = adjudicateReview(
      current,
      { ...decision, choice },
      actor,
      now
    );
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.next.status).toBe(expected);
  });
});
