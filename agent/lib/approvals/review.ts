import { createHash, timingSafeEqual } from "node:crypto";

export type ReviewChoice = "approve" | "changes" | "reject" | "hold";
export type ReviewState =
  | "ready"
  | "approved"
  | "changes_requested"
  | "rejected"
  | "on_hold"
  | "expired";
export interface ReviewPacket {
  readonly artifactSha256: string;
  readonly decisionId?: string;
  readonly expiresAt: string;
  readonly missionId: string;
  readonly nonce: string;
  readonly reviewerId: string;
  readonly revision: number;
  readonly stage: string;
  readonly status: ReviewState;
  readonly tenantId: string;
}
export interface VerifiedReviewer {
  readonly authenticated: boolean;
  /** Must originate from the authenticated server session, never email content. */
  readonly subject: string;
  readonly tenantId: string;
}
export interface ReviewDecision {
  readonly artifactSha256: string;
  readonly choice: ReviewChoice;
  readonly decisionId: string;
  readonly missionId: string;
  readonly nonce: string;
  readonly revision: number;
  readonly stage: string;
}
export type ReviewResult =
  | { ok: true; next: ReviewPacket; eventKey: string }
  | { ok: false; reason: string };

const HASH = /^[a-f0-9]{64}$/;
const safeEqual = (a: string, b: string): boolean => {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
};

/** Pure policy guard. Caller MUST atomically CAS the current packet in durable storage.
 * This function cannot send emails, authenticate anyone, or resume a workflow.
 */
export function adjudicateReview(
  current: ReviewPacket,
  decision: ReviewDecision,
  actor: VerifiedReviewer,
  now: Date
): ReviewResult {
  if (!(actor.authenticated && actor.subject && actor.tenantId)) {
    return { ok: false, reason: "AUTHENTICATION_REQUIRED" };
  }
  if (
    !(
      safeEqual(actor.subject, current.reviewerId) &&
      safeEqual(actor.tenantId, current.tenantId)
    )
  ) {
    return { ok: false, reason: "REVIEWER_SCOPE_MISMATCH" };
  }
  if (current.status !== "ready") {
    return { ok: false, reason: "REVIEW_ALREADY_SETTLED" };
  }
  if (
    !(
      HASH.test(current.artifactSha256) &&
      HASH.test(decision.artifactSha256) &&
      Number.isSafeInteger(current.revision)
    ) ||
    current.revision < 1 ||
    !decision.decisionId.trim() ||
    !current.nonce
  ) {
    return { ok: false, reason: "INVALID_REVIEW_CONTRACT" };
  }
  const expiry = Date.parse(current.expiresAt);
  if (!Number.isFinite(expiry) || now.getTime() >= expiry) {
    return { ok: false, reason: "REVIEW_EXPIRED" };
  }
  if (
    !(
      safeEqual(decision.missionId, current.missionId) &&
      safeEqual(decision.stage, current.stage) &&
      safeEqual(decision.artifactSha256, current.artifactSha256)
    ) ||
    decision.revision !== current.revision ||
    !safeEqual(decision.nonce, current.nonce)
  ) {
    return { ok: false, reason: "STALE_OR_FOREIGN_REVISION" };
  }
  if (!["approve", "changes", "reject", "hold"].includes(decision.choice)) {
    return { ok: false, reason: "INVALID_DECISION" };
  }
  const status: Record<ReviewChoice, ReviewState> = {
    approve: "approved",
    changes: "changes_requested",
    hold: "on_hold",
    reject: "rejected",
  };
  const eventKey = createHash("sha256")
    .update(
      JSON.stringify([
        current.tenantId,
        current.missionId,
        current.stage,
        current.artifactSha256,
        current.revision,
        current.nonce,
        decision.decisionId,
      ])
    )
    .digest("hex");
  return {
    eventKey,
    next: {
      ...current,
      decisionId: decision.decisionId,
      status: status[decision.choice],
    },
    ok: true,
  };
}
