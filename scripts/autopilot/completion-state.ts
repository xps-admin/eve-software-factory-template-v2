import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  assertStageBinding,
  MISSION,
  publicMissionSchema,
  SHA,
  stageSchema,
} from "./completion-contract.ts";
import {
  assertFresh,
  assertReplay,
  type Binding,
  branchFor,
  type Mission,
  type Receipt,
  receiptSchema,
  requestHash,
  WORK_REPOSITORY,
} from "./contract.ts";
import { assertCanonicalMission } from "./enrollment.ts";
import { type PreparedPatch, prepareIndex } from "./index-stage.ts";
import { readJson, runCodex } from "./io.ts";
import {
  assertGitHubOwner,
  assertTargetProtection,
  type OwnerGitHub,
  ownerGitHub,
  remoteHead,
} from "./owner-github.ts";

const STATE_KEY = /^[a-z0-9.-]+$/;
const leaseSchema = z
  .object({
    acquiredAt: z.string().datetime(),
    missionId: z.string(),
    requestHash: z.string(),
  })
  .strict();
export interface CompletionContext {
  api: OwnerGitHub;
  authorize: () => void;
  binding: Binding;
  cloud: (args: readonly string[]) => string;
  mission: Mission;
  now: () => number;
  prepare: (patch: string) => PreparedPatch;
  receipt: Receipt;
  state: string;
}
export const statePath = (state: string, missionId: string, suffix: string) => {
  if (!(MISSION.test(missionId) && STATE_KEY.test(suffix))) {
    throw new Error("STATE_KEY_INVALID");
  }
  return join(state, `${missionId}.${suffix}.json`);
};
export const completionContext = (
  binding: Binding,
  mission: Mission,
  state: string
): CompletionContext => {
  publicMissionSchema.parse(mission);
  const receipt = readJson(
    join(state, `${mission.missionId}.json`),
    receiptSchema
  );
  assertReplay(receipt, mission);
  if (
    receipt.phase !== "submitted" ||
    receipt.environmentId !== binding.environmentId ||
    receipt.executorSha !== binding.executorSha ||
    receipt.taskUrl !== `https://chatgpt.com/codex/tasks/${receipt.taskId}`
  ) {
    throw new Error("COMPLETION_SUBMISSION_BINDING_MISMATCH");
  }
  return {
    api: ownerGitHub,
    authorize: () => assertCanonicalMission(mission),
    binding,
    cloud: runCodex,
    mission,
    now: Date.now,
    prepare: (patch) => prepareIndex(mission, patch, state),
    receipt,
    state,
  };
};
export const assertCurrent = (ctx: CompletionContext, requireFresh = true) => {
  assertReplay(ctx.receipt, ctx.mission);
  if (requireFresh) {
    assertFresh(ctx.binding, ctx.mission, ctx.now());
  }
  const lease = readJson(join(ctx.state, "active-lease.json"), leaseSchema);
  if (
    lease.missionId !== ctx.mission.missionId ||
    lease.requestHash !== requestHash(ctx.mission)
  ) {
    throw new Error("COMPLETION_LEASE_BINDING_MISMATCH");
  }
  const owner = assertGitHubOwner(ctx.api);
  ctx.authorize();
  assertTargetProtection(ctx.api);
  const base = z
    .object({ sha: z.string().regex(SHA) })
    .parse(ctx.api.get(`repos/${WORK_REPOSITORY}/commits/main`));
  if (base.sha !== ctx.mission.baseSha) {
    throw new Error("TARGET_BASE_CHANGED");
  }
  return owner;
};
export const readStage = (ctx: CompletionContext) => {
  const stage = readJson(
    statePath(ctx.state, ctx.mission.missionId, "stage"),
    stageSchema
  );
  assertStageBinding(stage, ctx.mission, ctx.binding, ctx.receipt);
  if (remoteHead(ctx.api, branchFor(ctx.mission)) !== stage.headSha) {
    throw new Error("STAGED_HEAD_CHANGED");
  }
  return stage;
};
export const completionSummary = (
  ctx: Pick<CompletionContext, "mission" | "binding">
) => ({
  baseSha: ctx.mission.baseSha,
  deadline: ctx.mission.deadline,
  executorSha: ctx.binding.executorSha,
  issueNumber: ctx.mission.ledgerIssue,
});
export const boundSummary = (ctx: CompletionContext, completion: object) => ({
  completion: { ...completionSummary(ctx), ...completion },
  missionId: ctx.mission.missionId,
  requestHash: requestHash(ctx.mission),
});
export const existsState = (ctx: CompletionContext, suffix: string) =>
  existsSync(statePath(ctx.state, ctx.mission.missionId, suffix));
