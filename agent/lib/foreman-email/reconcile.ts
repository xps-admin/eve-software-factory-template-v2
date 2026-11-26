import { createHash } from "node:crypto";
import { classify } from "./eligibility.ts";
type Work = Parameters<typeof classify>[0];
type Policy = Parameters<typeof classify>[1];

export type ReviewNotice = Readonly<{
  ownerId: string;
  tenant: string;
  workflowId: string;
  pendingStageId: string;
  artifactSha256: string;
  actionSha256: string;
  revision: string;
  nonce: string;
  expiresAt: number;
}>;

export type VerifiedDecision = Readonly<ReviewNotice & {
  decisionId: string;
  verdict: "APPROVE" | "REVISE" | "REJECT" | "HOLD";
}>;

type Admitted = Readonly<{
  notice: ReviewNotice;
  work: Work;
  policy: Policy;
}>;

/**
 * Caller supplies the existing workflow ledger, not an email inbox. commitAndEnqueue
 * must atomically CAS the pending stage, dedupe decisionId/nonce, and append a command
 * addressed to the original workflow. No call to a new workflow or direct effect.
 */
export interface ExistingController {
  readPending(workflowId: string): Promise<Admitted | null>;
  commitAndEnqueue(input: Readonly<{
    expectedNotice: ReviewNotice;
    decisionId: string;
    next: "READ_ONLY" | "SANDBOX_ONLY";
    workId: string;
  }>): Promise<"ADMITTED" | "REPLAY" | "CONFLICT">;
}

const HASH = /^[a-f0-9]{64}$/;
const SHA = /^[a-f0-9]{40}$/;
const NONCE = /^[a-zA-Z0-9_-]{24,128}$/;
const bindingKeys = [
  "ownerId", "tenant", "workflowId", "pendingStageId", "artifactSha256",
  "revision", "nonce", "expiresAt", "actionSha256",
] as const;

/** Pin every field that can change the effect or its authorization. */
export function fingerprintWork(work: Work): string {
  return createHash("sha256").update(JSON.stringify([
    "foreman-action-v1", work.id, work.mode, work.operation, work.scope,
    work.revision, work.source, work.target, work.impact,
    work.estimatedIncrementalCents,
  ])).digest("hex");
}

/**
 * Only call after the approval app authenticated the owner and verified a
 * signed service assertion. Do not build VerifiedDecision from email fields.
 */
export async function reconcileVerifiedDecision(
  decision: VerifiedDecision,
  clock: number,
  controller: ExistingController,
) {
  if (!decision.ownerId || !decision.tenant || !decision.workflowId ||
      !decision.pendingStageId || !decision.decisionId ||
      !HASH.test(decision.artifactSha256) || !HASH.test(decision.actionSha256) ||
      !SHA.test(decision.revision) ||
      !NONCE.test(decision.nonce) || !Number.isSafeInteger(decision.expiresAt) ||
      !Number.isSafeInteger(clock) || decision.expiresAt <= clock) {
    return "DENIED" as const;
  }
  const admitted = await controller.readPending(decision.workflowId);
  if (!admitted || !bindingKeys.every((key) => admitted.notice[key] === decision[key])) {
    return "DENIED" as const;
  }
  if (decision.verdict !== "APPROVE") {
    return "WAIT" as const;
  }
  if (admitted.policy.revision !== admitted.notice.revision) {
    return "DENIED" as const;
  }
  if (fingerprintWork(admitted.work) !== admitted.notice.actionSha256) {
    return "DENIED" as const;
  }
  const classified = classify(admitted.work, admitted.policy);
  if (classified.action === "REPLAY") {
    return "REPLAY" as const;
  }
  if (classified.action !== "READ_ONLY" && classified.action !== "SANDBOX_ONLY") {
    return "WAIT" as const;
  }
  return controller.commitAndEnqueue({
    expectedNotice: admitted.notice,
    decisionId: decision.decisionId,
    next: classified.action,
    workId: admitted.work.id,
  });
}
