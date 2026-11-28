/**
 * Fail-closed gate for SM-AUTOPILOT-20261127. This is not an executor.
 * Identity/scope must be independently verified by the provider adapter.
 * Only signed, verified internal observations can become review-only receipts.
 */
export const MASTER_WORK_ID = "SM-AUTOPILOT-20261127";
export const FREE_MODELS = [
  "nvidia/nemotron-3.5-lightning-free",
  "reflection/beam-free",
] as const;
export const PROJECTS = [
  "eden-core",
  "visual-x",
  "xtreme-avatar",
  "eve-foreman",
] as const;
const SAFE_ACTIONS = new Set([
  "read.status",
  "read.checkpoint",
  "prepare.review",
  "record.receipt",
]);
const EVENT_ID = /^[a-zA-Z0-9_.:-]{8,200}$/;
const TRUSTED_EVENTS = new Set([
  "gmail.message.verified",
  "github.event.verified",
  "etherverse.ack.verified",
  "scheduled.inspector.verified",
]);

export interface InvocationRequest {
  action: string;
  approvalVerified: boolean;
  budgetVerified: boolean;
  callerIdentityVerified: boolean;
  estimatedIncrementalUsd: number | null;
  eventId: string;
  model: string | null;
  project: string;
  source: string;
  tenantScopeVerified: boolean;
  workId: string;
}

export type InvocationDecision =
  | { allowed: false; reason: string }
  | {
      allowed: true;
      execution: "PREPARE_ONLY";
      workId: string;
      eventId: string;
    };

export function assessInvocation(
  request: InvocationRequest
): InvocationDecision {
  if (request.workId !== MASTER_WORK_ID) {
    return { allowed: false, reason: "wrong_work_id" };
  }
  if (
    !(
      request.callerIdentityVerified &&
      request.tenantScopeVerified &&
      request.budgetVerified
    )
  ) {
    return { allowed: false, reason: "unverified_identity_scope_or_budget" };
  }
  if (!PROJECTS.some((project) => project === request.project)) {
    return { allowed: false, reason: "unknown_project" };
  }
  if (!(TRUSTED_EVENTS.has(request.source) && EVENT_ID.test(request.eventId))) {
    return { allowed: false, reason: "unverified_event" };
  }
  if (!SAFE_ACTIONS.has(request.action)) {
    return { allowed: false, reason: "action_not_allowlisted" };
  }
  if (
    request.estimatedIncrementalUsd === null ||
    !Number.isFinite(request.estimatedIncrementalUsd) ||
    request.estimatedIncrementalUsd !== 0
  ) {
    return { allowed: false, reason: "incremental_cost_not_zero" };
  }
  if (
    request.model !== null &&
    !FREE_MODELS.some((model) => model === request.model)
  ) {
    return { allowed: false, reason: "model_not_verified_free" };
  }
  // No work is dispatched here. Even verified owner approval cannot elevate
  // this module to run workers, merge PRs, alter IAM, send outside mail or spend.
  return {
    allowed: true,
    eventId: request.eventId,
    execution: "PREPARE_ONLY",
    workId: request.workId,
  };
}
