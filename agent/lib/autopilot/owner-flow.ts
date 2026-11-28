import type { SessionAuthContext } from "eve/context";
import { sleep } from "eve/workflow";
import {
  MAX_OBSERVATIONS,
  OBSERVATION_DELAY_MS,
} from "../../../scripts/autopilot/completion-limits.js";
import type { OwnerResult } from "../../../scripts/autopilot/desktop-contract.js";
import { ownerCall } from "./owner-steps.js";

export const ownerBlocked = (
  missionId: string | undefined,
  code: string
): OwnerResult => ({
  code,
  missionId,
  operation: "submit",
  schemaVersion: 1,
  status: "blocked",
});
const uncertain = (result: OwnerResult) =>
  result.status === "pending" ||
  result.code?.includes("UNKNOWN") ||
  result.code?.includes("PENDING") ||
  result.code?.includes("BUSY") ||
  result.code?.includes("RECEIPT_MISSING");
/** Calls side-effecting workflow steps, then only read-only reconciliation after uncertainty. */
export const writeThenReconcile = async (
  operation: "submit" | "publish",
  missionId: string,
  auth: SessionAuthContext | null
) => {
  let result = await ownerCall({ missionId, operation }, auth);
  for (
    let attempt = 0;
    attempt < 6 && result.status !== "observed" && uncertain(result);
    attempt += 1
  ) {
    // biome-ignore lint/performance/noAwaitInLoops: Durable waits must precede sequential reconciliation.
    await sleep(OBSERVATION_DELAY_MS);
    result = await ownerCall(
      { missionId, operation: "reconcile", phase: operation },
      auth
    );
  }
  return result;
};
export const waitForOwner = async (
  operation: "observe" | "verify",
  missionId: string,
  auth: SessionAuthContext | null
) => {
  let result = await ownerCall({ missionId, operation }, auth);
  const pending = (receipt: OwnerResult) =>
    receipt.status === "observed" &&
    (operation === "observe"
      ? receipt.summary?.completion?.cloudStatus
      : receipt.summary?.completion?.ciStatus) === "pending";
  for (
    let attempt = 0;
    attempt < MAX_OBSERVATIONS && pending(result);
    attempt += 1
  ) {
    // biome-ignore lint/performance/noAwaitInLoops: Durable waits must precede sequential reconciliation.
    await sleep(OBSERVATION_DELAY_MS);
    result = await ownerCall({ missionId, operation }, auth);
  }
  return result;
};
export const stageOwner = async (
  missionId: string,
  auth: SessionAuthContext | null
) => {
  let reconcileOnly = false;
  for (let index = 0; index < 42; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: Each invocation advances at most one durable stage intent.
    const result = await ownerCall(
      reconcileOnly
        ? { missionId, operation: "reconcile", phase: "stage" }
        : { missionId, operation: "stage" },
      auth
    );
    if (
      result.status === "observed" &&
      result.summary?.completion?.phase === "staged"
    ) {
      return result;
    }
    if (
      result.status === "observed" &&
      result.summary?.completion?.phase === "staging"
    ) {
      reconcileOnly = false;
    } else if (uncertain(result)) {
      reconcileOnly = true;
      await sleep(OBSERVATION_DELAY_MS);
    } else {
      return result;
    }
  }
  return ownerBlocked(missionId, "OWNER_STAGE_BOUND_LEASE_RETAINED");
};
