import type { SessionAuthContext } from "eve/context";
import type { ApprovalContext, ApprovalStatus } from "eve/tools/approval";
import { dispatchOwnerCommand } from "../../../scripts/autopilot/desktop-client.js";
import {
  blockedOwnerResult,
  implementerBackend,
  MISSION_ID_PATTERN,
  type OwnerResult,
  ownerRequestSchema,
} from "../../../scripts/autopilot/desktop-contract.js";
import { isAutonomous, isSummaryOnly, isTrusted } from "../trust.js";
import { ownerRequestMatchesCaller } from "./owner-intake.js";

export const ownerCallerAllowed = (auth: SessionAuthContext | null) =>
  !isSummaryOnly(auth) && (isAutonomous(auth) || isTrusted(auth));

export const ownerExecutorPolicy = (ctx: ApprovalContext): ApprovalStatus =>
  ownerCallerAllowed(ctx.session.auth.current)
    ? "not-applicable"
    : {
        reason: "This caller cannot use the owner executor.",
        type: "denied",
      };

type DispatchOptions = Parameters<typeof dispatchOwnerCommand>[1];

export const callOwnerExecutor = (
  input: unknown,
  auth: SessionAuthContext | null,
  options?: DispatchOptions
): Promise<OwnerResult> => {
  const request = ownerRequestSchema.parse(input);
  if (!(ownerCallerAllowed(auth) && ownerRequestMatchesCaller(request, auth))) {
    return Promise.resolve(
      blockedOwnerResult(request, "OWNER_EXECUTOR_CALLER_DENIED")
    );
  }
  return dispatchOwnerCommand(request, options);
};

const routingBlocker = (code: string): OwnerResult => ({
  code,
  operation: "submit",
  schemaVersion: 1,
  status: "blocked",
});

/** Null means the ordinary Beam station; owner mode never falls back to it. */
export const routeOwnerImplementer = (
  missionId: string | undefined,
  auth: SessionAuthContext | null,
  options?: DispatchOptions
): Promise<OwnerResult | null> => {
  const backend = implementerBackend(options?.environment ?? process.env);
  if (backend === "invalid") {
    return Promise.resolve(routingBlocker("OWNER_IMPLEMENTER_BACKEND_INVALID"));
  }
  if (backend === "beam") {
    return Promise.resolve(
      missionId
        ? routingBlocker("OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED")
        : null
    );
  }
  if (!missionId) {
    return Promise.resolve(routingBlocker("OWNER_MISSION_ENROLLMENT_REQUIRED"));
  }
  if (!MISSION_ID_PATTERN.test(missionId)) {
    return Promise.resolve(routingBlocker("OWNER_MISSION_ID_INVALID"));
  }
  return callOwnerExecutor({ missionId, operation: "submit" }, auth, options);
};
