import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";
import {
  assertStageBinding,
  cloudObservation,
  DIGEST,
  SHA,
  stageSchema,
} from "./completion-contract.ts";
import {
  assertCurrent,
  boundSummary,
  type CompletionContext,
  readStage,
  statePath,
} from "./completion-state.ts";
import { branchFor, hash, requestHash, WORK_REPOSITORY } from "./contract.ts";
import { gitBlobHash } from "./index-stage.ts";
import { atomicJson, exclusiveJson, readJson } from "./io.ts";
import { remoteHead } from "./owner-github.ts";
import {
  MAX_BLOB_BYTES,
  MAX_CHANGED_FILES,
  MAX_TOTAL_BLOB_BYTES,
  safeScopePath,
} from "./paths.ts";

const PREFIX = `repos/${WORK_REPOSITORY}/git`;
const planSchema = z
  .object({
    actorId: z.number().int().positive(),
    baseTree: z.string().regex(SHA),
    changes: z
      .array(
        z
          .object({
            content: z
              .string()
              .max(MAX_BLOB_BYTES * 2)
              .optional(),
            path: z.string().refine(safeScopePath),
            sha: z.string().regex(SHA).nullable(),
          })
          .strict()
      )
      .min(1)
      .max(MAX_CHANGED_FILES),
    message: z.string().max(1000),
    stage: stageSchema,
  })
  .strict();
type Plan = z.infer<typeof planSchema>;
const markerSchema = z
  .object({
    bodyHash: z.string().regex(DIGEST),
    confirmed: z.boolean(),
    requestHash: z.string().regex(DIGEST),
  })
  .strict();

export const gitCommitHash = (
  tree: string,
  parent: string,
  actorId: number,
  createdAt: string,
  message: string
) => {
  const identity = `xps-admin <${actorId}+xps-admin@users.noreply.github.com> ${Math.floor(Date.parse(createdAt) / 1000)} +0000`;
  const body = `tree ${tree}\nparent ${parent}\nauthor ${identity}\ncommitter ${identity}\n\n${message}\n`;
  return createHash("sha1")
    .update(`commit ${Buffer.byteLength(body)}\0`)
    .update(body)
    .digest("hex");
};
const assertPlan = (plan: Plan, ctx: CompletionContext) => {
  assertStageBinding(plan.stage, ctx.mission, ctx.binding, ctx.receipt);
  if (
    gitCommitHash(
      plan.stage.treeSha,
      plan.stage.baseSha,
      plan.actorId,
      plan.stage.createdAt,
      plan.message
    ) !== plan.stage.headSha
  ) {
    throw new Error("STAGE_PLAN_COMMIT_MISMATCH");
  }
  let total = 0;
  for (const change of plan.changes) {
    if (change.sha === null) {
      if (change.content !== undefined) {
        throw new Error("STAGE_DELETE_CONTENT_INVALID");
      }
      continue;
    }
    const bytes = Buffer.from(change.content ?? "", "base64");
    total += bytes.length;
    if (
      bytes.toString("base64") !== change.content ||
      bytes.length > MAX_BLOB_BYTES ||
      total > MAX_TOTAL_BLOB_BYTES ||
      gitBlobHash(bytes) !== change.sha
    ) {
      throw new Error("STAGE_PLAN_BLOB_MISMATCH");
    }
  }
};
const createPlan = (ctx: CompletionContext): Plan => {
  const owner = assertCurrent(ctx);
  if (remoteHead(ctx.api, branchFor(ctx.mission)) !== null) {
    throw new Error("STAGE_BRANCH_ALREADY_EXISTS");
  }
  if (
    cloudObservation(
      JSON.parse(
        ctx.cloud([
          "cloud",
          "list",
          "--json",
          "--limit",
          "20",
          "--env",
          ctx.binding.environmentId,
        ])
      ),
      ctx.receipt,
      ctx.binding
    ) !== "ready"
  ) {
    throw new Error("CLOUD_PATCH_NOT_READY");
  }
  const { taskId } = ctx.receipt;
  if (!taskId) {
    throw new Error("CONFIRMED_CLOUD_TASK_REQUIRED");
  }
  const patch = ctx.cloud(["cloud", "diff", taskId, "--attempt", "1"]);
  const prepared = ctx.prepare(patch);
  const createdAt = new Date(Math.floor(ctx.now() / 1000) * 1000).toISOString();
  const message = `EVE: ${ctx.mission.missionId}\n\nEVE-REQUEST:${requestHash(ctx.mission)}`;
  const stage = stageSchema.parse({
    baseSha: ctx.mission.baseSha,
    branch: branchFor(ctx.mission),
    createdAt,
    diffSha256: hash(patch),
    environmentId: ctx.binding.environmentId,
    executorSha: ctx.binding.executorSha,
    headSha: gitCommitHash(
      prepared.treeSha,
      ctx.mission.baseSha,
      owner.id,
      createdAt,
      message
    ),
    missionId: ctx.mission.missionId,
    repository: WORK_REPOSITORY,
    requestHash: requestHash(ctx.mission),
    taskId: ctx.receipt.taskId,
    treeSha: prepared.treeSha,
  });
  return planSchema.parse({
    actorId: owner.id,
    baseTree: prepared.baseTree,
    changes: prepared.changes,
    message,
    stage,
  });
};
interface WriteOperation {
  body: object;
  expectedSha: string;
  key: string;
  path: string;
  readPath: string;
  ref?: string;
}
const operationsFor = (plan: Plan): WriteOperation[] => [
  ...plan.changes
    .filter((change) => change.sha !== null)
    .map((change, index) => ({
      body: { content: change.content, encoding: "base64" },
      expectedSha: change.sha ?? "",
      key: `blob-${index}`,
      path: `${PREFIX}/blobs`,
      readPath: `${PREFIX}/blobs/${change.sha}`,
    })),
  {
    body: {
      base_tree: plan.baseTree,
      tree: plan.changes.map((change) => ({
        mode: "100644",
        path: change.path,
        sha: change.sha,
        type: "blob",
      })),
    },
    expectedSha: plan.stage.treeSha,
    key: "tree",
    path: `${PREFIX}/trees`,
    readPath: `${PREFIX}/trees/${plan.stage.treeSha}`,
  },
  {
    body: {
      author: {
        date: plan.stage.createdAt,
        email: `${plan.actorId}+xps-admin@users.noreply.github.com`,
        name: "xps-admin",
      },
      committer: {
        date: plan.stage.createdAt,
        email: `${plan.actorId}+xps-admin@users.noreply.github.com`,
        name: "xps-admin",
      },
      message: `${plan.message}\n`,
      parents: [plan.stage.baseSha],
      tree: plan.stage.treeSha,
    },
    expectedSha: plan.stage.headSha,
    key: "commit",
    path: `${PREFIX}/commits`,
    readPath: `${PREFIX}/commits/${plan.stage.headSha}`,
  },
  {
    body: { ref: `refs/heads/${plan.stage.branch}`, sha: plan.stage.headSha },
    expectedSha: plan.stage.headSha,
    key: "branch",
    path: `${PREFIX}/refs`,
    readPath: `${PREFIX}/ref/heads/${encodeURIComponent(plan.stage.branch)}`,
    ref: `refs/heads/${plan.stage.branch}`,
  },
];
const verifyObject = (raw: unknown, operation: WriteOperation) => {
  if (operation.ref) {
    const ref = z
      .object({
        object: z.object({
          sha: z.literal(operation.expectedSha),
          type: z.literal("commit"),
        }),
        ref: z.literal(operation.ref),
      })
      .parse(raw);
    return ref.object.sha;
  }
  return z.object({ sha: z.literal(operation.expectedSha) }).parse(raw).sha;
};
const advanceObject = (
  ctx: CompletionContext,
  operation: WriteOperation,
  reconcileOnly: boolean
) => {
  const { key } = operation;
  const path = statePath(ctx.state, ctx.mission.missionId, `write.${key}`);
  const marker = {
    bodyHash: hash(JSON.stringify(operation.body)),
    confirmed: false,
    requestHash: requestHash(ctx.mission),
  };
  if (existsSync(path)) {
    const old = readJson(path, markerSchema);
    if (
      old.bodyHash !== marker.bodyHash ||
      old.requestHash !== marker.requestHash
    ) {
      throw new Error("STAGE_WRITE_INTENT_MISMATCH");
    }
    if (old.confirmed) {
      return false;
    }
    const observed = ctx.api.get(operation.readPath, true);
    if (observed === null) {
      throw new Error("STAGE_WRITE_OUTCOME_UNKNOWN_RECONCILE");
    }
    verifyObject(observed, operation);
    atomicJson(path, { ...marker, confirmed: true });
    return false;
  }
  if (reconcileOnly) {
    return true;
  }
  exclusiveJson(path, marker);
  verifyObject(ctx.api.post(operation.path, operation.body), operation);
  atomicJson(path, { ...marker, confirmed: true });
  return true;
};
/** Each invocation creates at most one content-addressed object or the fixed branch. */
export const stageMission = (ctx: CompletionContext, reconcileOnly = false) => {
  assertCurrent(ctx);
  if (existsSync(statePath(ctx.state, ctx.mission.missionId, "stage"))) {
    return boundSummary(ctx, { phase: "staged", stage: readStage(ctx) });
  }
  const path = statePath(ctx.state, ctx.mission.missionId, "stage-plan");
  let plan: Plan;
  if (existsSync(path)) {
    plan = readJson(path, planSchema, MAX_TOTAL_BLOB_BYTES * 2);
  } else {
    if (reconcileOnly) {
      throw new Error("STAGE_NOT_STARTED_RECONCILE_ONLY");
    }
    plan = createPlan(ctx);
    exclusiveJson(path, plan);
  }
  assertPlan(plan, ctx);
  const operations = operationsFor(plan);
  for (const operation of operations) {
    if (advanceObject(ctx, operation, reconcileOnly)) {
      return boundSummary(ctx, { phase: "staging" });
    }
  }
  if (remoteHead(ctx.api, plan.stage.branch) !== plan.stage.headSha) {
    throw new Error("STAGED_HEAD_UNVERIFIED");
  }
  exclusiveJson(
    statePath(ctx.state, ctx.mission.missionId, "stage"),
    plan.stage
  );
  return boundSummary(ctx, { phase: "staged", stage: plan.stage });
};
