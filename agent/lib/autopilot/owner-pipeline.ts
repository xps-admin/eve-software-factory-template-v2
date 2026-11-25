import type { SessionAuthContext } from "eve/context";
import { z } from "zod";
import type { Stage } from "../../../scripts/autopilot/completion-contract.js";
import type { OwnerResult } from "../../../scripts/autopilot/desktop-contract.js";
import {
  ownerBlocked as blocked,
  stageOwner,
  waitForOwner,
  writeThenReconcile,
} from "./owner-flow.js";
import { ownerCall } from "./owner-steps.js";

interface PreparedReview {
  acceptance: string[];
  ciCheckId: number;
  missionId: string;
  objective: string;
  reviewRecorded: boolean;
  stage: Stage;
  validation: OwnerResult;
}
const enrollmentPacket = (result: unknown, revision: string) =>
  z
    .object({
      missionId: z.string(),
      summary: z.object({
        completion: z.object({
          acceptance: z.array(z.string()).min(1),
          executorSha: z.literal(revision),
          objective: z.string().min(1),
        }),
      }),
    })
    .safeParse(result);
export const prepareOwnerReview = async (
  selection: { revision: string; issueNumber?: number; missionId?: string },
  auth: SessionAuthContext | null
): Promise<{ result: OwnerResult } | { review: PreparedReview }> => {
  const enrolled = await ownerCall(
    selection.issueNumber
      ? { issueNumber: selection.issueNumber, operation: "enroll" }
      : { missionId: selection.missionId ?? "", operation: "brief" },
    auth
  );
  if (enrolled.status !== "observed") {
    return { result: enrolled };
  }
  const packet = enrollmentPacket(enrolled, selection.revision);
  if (!packet.success) {
    return {
      result: blocked(
        enrolled.missionId,
        "OWNER_ENROLLMENT_OR_REVISION_MISMATCH"
      ),
    };
  }
  const { missionId } = packet.data;
  const submission = await writeThenReconcile("submit", missionId, auth);
  if (submission.status !== "observed") {
    return { result: submission };
  }
  const observed = await waitForOwner("observe", missionId, auth);
  if (observed.status !== "observed") {
    return { result: observed };
  }
  if (observed.summary?.completion?.cloudStatus === "error") {
    return {
      result: await ownerCall({ missionId, operation: "settle" }, auth),
    };
  }
  if (observed.summary?.completion?.cloudStatus !== "ready") {
    return {
      result: blocked(
        missionId,
        "CLOUD_TASK_NOT_READY_AT_OBSERVATION_BOUND_LEASE_RETAINED"
      ),
    };
  }
  const staged = await stageOwner(missionId, auth);
  const stage = staged.summary?.completion?.stage;
  if (staged.status !== "observed" || !stage) {
    return {
      result:
        staged.status === "blocked"
          ? staged
          : blocked(missionId, "OWNER_STAGE_BOUND_LEASE_RETAINED"),
    };
  }
  const validation = await waitForOwner("verify", missionId, auth);
  const ci = validation.summary?.completion;
  if (validation.status !== "observed") {
    return { result: validation };
  }
  if (ci?.ciStatus === "failed") {
    return {
      result: await ownerCall({ missionId, operation: "settle" }, auth),
    };
  }
  if (ci?.ciStatus !== "passed" || !ci.ciCheckId) {
    return {
      result: blocked(missionId, "EXACT_HEAD_FACTORY_VALIDATION_REQUIRED"),
    };
  }
  return {
    review: {
      ...packet.data.summary.completion,
      ciCheckId: ci.ciCheckId,
      missionId,
      reviewRecorded: ci.reviewRecorded === true,
      stage,
      validation,
    },
  };
};
