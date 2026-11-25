import type { SessionAuthContext } from "eve/context";
import type {
  ReviewAttestation,
  Stage,
} from "../../../scripts/autopilot/completion-contract.js";
import type {
  OwnerRequest,
  OwnerResult,
} from "../../../scripts/autopilot/desktop-contract.js";

const REVISION = /^[a-f0-9]{40}$/;
const ownerRevision = (env: Readonly<Record<string, string | undefined>>) => {
  const revision =
    env.FACTORY_OWNER_CODEX_REVISION ?? env.VERCEL_GIT_COMMIT_SHA ?? "";
  return REVISION.test(revision) &&
    !(
      env.FACTORY_OWNER_CODEX_REVISION &&
      env.VERCEL_GIT_COMMIT_SHA &&
      env.FACTORY_OWNER_CODEX_REVISION !== env.VERCEL_GIT_COMMIT_SHA
    )
    ? revision
    : null;
};
const selectionError = (
  missionId: string | undefined,
  issueNumber: number | undefined,
  missionPattern: RegExp
) => {
  if (!(missionId || issueNumber)) {
    return "OWNER_MISSION_ENROLLMENT_REQUIRED";
  }
  if (missionId && issueNumber) {
    return "ONE_CANONICAL_OWNER_MISSION_OR_ISSUE_REQUIRED";
  }
  return missionId && !missionPattern.test(missionId)
    ? "OWNER_MISSION_ID_INVALID"
    : null;
};
const blocker = (code: string): OwnerResult => ({
  code,
  operation: "submit",
  schemaVersion: 1,
  status: "blocked",
});
export async function selectOwnerLane(
  missionId: string | undefined,
  issueNumber: number | undefined,
  auth: SessionAuthContext | null
): Promise<
  | { blocked: OwnerResult }
  | { revision: string; issueNumber?: number; missionId?: string }
  | null
> {
  "use step";
  const { implementerBackend, MISSION_ID_PATTERN, ownerConfiguration } =
    await import("../../../scripts/autopilot/desktop-contract.js");
  const { ownerCallerAllowed } = await import("./owner.js");
  const { boundOwnerIssue, ownerTicketSelected } = await import(
    "./owner-intake.js"
  );
  const boundIssue = boundOwnerIssue(auth);
  if (boundIssue === "invalid") {
    return { blocked: blocker("OWNER_ISSUE_BINDING_INVALID") };
  }
  const backend = implementerBackend(process.env);
  if (backend === "beam") {
    return missionId || issueNumber || ownerTicketSelected(auth)
      ? { blocked: blocker("OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED") }
      : null;
  }
  if (
    boundIssue !== null &&
    (missionId || (issueNumber !== undefined && issueNumber !== boundIssue))
  ) {
    return { blocked: blocker("OWNER_ISSUE_BINDING_MISMATCH") };
  }
  const selectedIssue = boundIssue ?? issueNumber;
  if (backend === "invalid") {
    return { blocked: blocker("OWNER_IMPLEMENTER_BACKEND_INVALID") };
  }
  if (!ownerCallerAllowed(auth)) {
    return { blocked: blocker("OWNER_EXECUTOR_CALLER_DENIED") };
  }
  const invalidSelection = selectionError(
    missionId,
    selectedIssue,
    MISSION_ID_PATTERN
  );
  if (invalidSelection) {
    return { blocked: blocker(invalidSelection) };
  }
  const config = ownerConfiguration(process.env);
  if (!config.enabled) {
    return { blocked: blocker(config.code ?? "OWNER_EXECUTOR_DISABLED") };
  }
  const revision = ownerRevision(process.env);
  if (!revision) {
    return { blocked: blocker("OWNER_CONTROLLER_REVISION_UNVERIFIED") };
  }
  return { issueNumber: selectedIssue, missionId, revision };
}
export async function ownerCall(
  request: OwnerRequest,
  auth: SessionAuthContext | null
) {
  "use step";
  const { callOwnerExecutor } = await import("./owner.js");
  return await callOwnerExecutor(request, auth);
}
export async function ownerAttest(
  stage: Stage,
  acceptance: string[],
  report: unknown,
  provenance: Pick<
    ReviewAttestation,
    | "workflowRunId"
    | "parentSessionId"
    | "toolCallId"
    | "deploymentRevision"
    | "ciCheckId"
  >,
  auth: SessionAuthContext | null
) {
  "use step";
  const { ownerCallerAllowed } = await import("./owner.js");
  if (!ownerCallerAllowed(auth)) {
    return blocker("OWNER_EXECUTOR_CALLER_DENIED");
  }
  try {
    const { createReviewAttestation } = await import(
      "../../../scripts/autopilot/completion-contract.js"
    );
    const { dispatchOwnerReview } = await import(
      "../../../scripts/autopilot/desktop-client.js"
    );
    const attestation = createReviewAttestation(
      stage,
      acceptance,
      report,
      provenance
    );
    return await dispatchOwnerReview({
      attestation,
      missionId: stage.missionId,
      operation: "attest",
    });
  } catch {
    return blocker("INDEPENDENT_REVIEW_EVIDENCE_INVALID");
  }
}
