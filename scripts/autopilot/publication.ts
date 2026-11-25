import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  assertReviewBinding,
  cloudObservation,
  publicationSchema,
  type ReviewAttestation,
  reviewAttestationSchema,
  type Stage,
  stageSchema,
} from "./completion-contract.ts";
import {
  assertCurrent,
  boundSummary,
  type CompletionContext,
  readStage,
  statePath,
} from "./completion-state.ts";
import {
  assertReplay,
  type BoardStatus,
  hash,
  ledgerUrl,
  requestHash,
  reviewState,
  WORK_REPOSITORY,
} from "./contract.ts";
import {
  pullRequestSchema,
  readPullRequestEvidence,
  syncFields,
} from "./github.ts";
import { exclusiveJson, readJson } from "./io.ts";
import { assertGitHubOwner, requiredCi } from "./owner-github.ts";

const reviewPath = (ctx: CompletionContext) =>
  statePath(ctx.state, ctx.mission.missionId, "review");
export const verifyStage = (ctx: CompletionContext) => {
  assertCurrent(ctx);
  const stage = readStage(ctx);
  const ci = requiredCi(ctx.api, stage.headSha);
  const path = reviewPath(ctx);
  if (existsSync(path)) {
    const review = readJson(path, reviewAttestationSchema);
    assertReviewBinding(review, stage, ctx.mission);
    if (ci.ciCheckId !== review.ciCheckId || ci.ciStatus !== "passed") {
      throw new Error("RECORDED_REVIEW_CI_CHANGED");
    }
    return boundSummary(ctx, {
      ...ci,
      phase: "validated",
      reviewRecorded: true,
      stage,
      verdict: review.verdict,
    });
  }
  return boundSummary(ctx, {
    ...ci,
    phase: "validated",
    reviewRecorded: false,
    stage,
  });
};
const passedCi = (ctx: CompletionContext, stage: Stage) => {
  const ci = requiredCi(ctx.api, stage.headSha);
  if (ci.ciStatus !== "passed" || !ci.ciCheckId) {
    throw new Error("STAGED_CI_REQUIRED");
  }
  return ci.ciCheckId;
};
/** Internal-only input is produced by the workflow after its real reviewer invocation. */
export const attestReview = (ctx: CompletionContext, raw: unknown) => {
  assertCurrent(ctx);
  const stage = readStage(ctx);
  const review = reviewAttestationSchema.parse(raw);
  assertReviewBinding(review, stage, ctx.mission);
  if (passedCi(ctx, stage) !== review.ciCheckId) {
    throw new Error("REVIEW_CI_BINDING_MISMATCH");
  }
  const path = reviewPath(ctx);
  if (existsSync(path)) {
    if (
      JSON.stringify(readJson(path, reviewAttestationSchema)) !==
      JSON.stringify(review)
    ) {
      throw new Error("REVIEW_ATTESTATION_ALREADY_RECORDED");
    }
  } else {
    exclusiveJson(path, review);
  }
  return boundSummary(ctx, {
    phase: "reviewed",
    stage,
    verdict: review.verdict,
  });
};
const approvedReview = (
  ctx: CompletionContext,
  stage: Stage
): ReviewAttestation => {
  const review = readJson(reviewPath(ctx), reviewAttestationSchema);
  assertReviewBinding(review, stage, ctx.mission);
  if (review.verdict !== "approve") {
    throw new Error("INDEPENDENT_REVIEW_NOT_APPROVED");
  }
  if (passedCi(ctx, stage) !== review.ciCheckId) {
    throw new Error("REVIEW_CI_CHANGED");
  }
  return review;
};
export const publicationBody = (
  ctx: CompletionContext,
  stage: Stage,
  reviewHash: string
) =>
  [
    `EVE-MISSION:${ctx.mission.missionId}`,
    `EVE-REQUEST:${requestHash(ctx.mission)}`,
    `Ledger: ${ledgerUrl(ctx.mission)}`,
    `Reviewed head: ${stage.headSha}`,
    `Review evidence: ${reviewHash}`,
    "",
    "This draft is the bounded output of the enrolled issue. Exact-head CI and the independent reviewer were observed before publication. Protected review and owner shipping remain required.",
  ].join("\n");
const findDraft = (ctx: CompletionContext, stage: Stage, body: string) => {
  const list = z
    .array(z.object({ number: z.number().int().positive().max(2_147_483_647) }))
    .max(99)
    .parse(
      ctx.api.get(
        `repos/${WORK_REPOSITORY}/pulls?state=all&head=xps-admin:${encodeURIComponent(stage.branch)}&base=main&per_page=100`
      )
    );
  if (list.length > 1) {
    throw new Error("DRAFT_IDENTITY_AMBIGUOUS");
  }
  const [listed] = list;
  if (!listed) {
    return null;
  }
  const pr = pullRequestSchema.parse(
    ctx.api.get(`repos/${WORK_REPOSITORY}/pulls/${listed.number}`)
  );
  if (
    pr.number !== listed.number ||
    pr.head.ref !== stage.branch ||
    pr.head.sha !== stage.headSha ||
    pr.head.repo?.full_name !== WORK_REPOSITORY ||
    pr.base.ref !== "main" ||
    pr.base.repo.full_name !== WORK_REPOSITORY ||
    pr.user.login !== "xps-admin" ||
    pr.body !== body ||
    !pr.draft ||
    pr.merged ||
    pr.state !== "open" ||
    pr.html_url !== `https://github.com/${WORK_REPOSITORY}/pull/${pr.number}`
  ) {
    throw new Error("DRAFT_IDENTITY_OR_HEAD_CHANGED");
  }
  return pr;
};
const intentSchema = z
  .object({
    body: z.string().max(3000),
    headSha: z.string(),
    requestHash: z.string(),
    reviewHash: z.string(),
  })
  .strict();
export const publishDraft = (ctx: CompletionContext, reconcileOnly = false) => {
  assertCurrent(ctx);
  const stage = readStage(ctx);
  const reviewHash = hash(JSON.stringify(approvedReview(ctx, stage)));
  const body = publicationBody(ctx, stage, reviewHash);
  const intent = {
    body,
    headSha: stage.headSha,
    requestHash: requestHash(ctx.mission),
    reviewHash,
  };
  const path = statePath(
    ctx.state,
    ctx.mission.missionId,
    "publication-intent"
  );
  if (
    existsSync(path) &&
    JSON.stringify(readJson(path, intentSchema)) !== JSON.stringify(intent)
  ) {
    throw new Error("PUBLICATION_INTENT_MISMATCH");
  }
  let pr = findDraft(ctx, stage, body);
  if (!pr && existsSync(path)) {
    throw new Error("PR_CREATE_OUTCOME_UNKNOWN_RECONCILE");
  }
  if (!pr) {
    if (reconcileOnly) {
      throw new Error("PR_NOT_STARTED_RECONCILE_ONLY");
    }
    exclusiveJson(path, intent);
    try {
      ctx.api.post(`repos/${WORK_REPOSITORY}/pulls`, {
        base: "main",
        body,
        draft: true,
        head: stage.branch,
        maintainer_can_modify: false,
        title: `EVE: ${ctx.mission.missionId}`,
      });
    } catch {
      // The intent survives every ambiguous response. Read only; never create again.
    }
    pr = findDraft(ctx, stage, body);
    if (!pr) {
      throw new Error("PR_CREATE_OUTCOME_UNKNOWN_RECONCILE");
    }
  }
  const resultPath = statePath(ctx.state, ctx.mission.missionId, "publication");
  let publication = publicationSchema.parse({
    baseSha: stage.baseSha,
    branch: stage.branch,
    createdAt: new Date(ctx.now()).toISOString(),
    draft: true,
    headSha: stage.headSha,
    missionId: ctx.mission.missionId,
    number: pr.number,
    repository: WORK_REPOSITORY,
    requestHash: requestHash(ctx.mission),
    reviewHash,
    url: pr.html_url,
  });
  if (existsSync(resultPath)) {
    const previous = readJson(resultPath, publicationSchema);
    if (
      previous.number !== publication.number ||
      previous.headSha !== publication.headSha ||
      previous.requestHash !== publication.requestHash ||
      previous.reviewHash !== reviewHash
    ) {
      throw new Error("PUBLICATION_RECEIPT_MISMATCH");
    }
    publication = previous;
  } else {
    exclusiveJson(resultPath, publication);
  }
  return boundSummary(ctx, {
    phase: "published",
    publication,
    stage,
    verdict: "approve",
  });
};
const settlementSchema = z
  .object({
    baseSha: z.string(),
    boardStatus: z.enum([
      "Backlog",
      "Ready",
      "In progress",
      "Review",
      "Blocked",
      "Done",
    ]),
    environmentId: z.string(),
    evidence: z.string(),
    executorSha: z.string(),
    missionId: z.string(),
    requestHash: z.string(),
    stage: stageSchema.optional(),
    taskId: z.string(),
  })
  .strict();
const leaseSchema = z
  .object({
    acquiredAt: z.string().datetime(),
    missionId: z.string(),
    requestHash: z.string(),
  })
  .strict();
export interface SettlementDependencies {
  evidence: typeof readPullRequestEvidence;
  sync: typeof syncFields;
}
const settlementOutcome = (
  ctx: CompletionContext,
  cloudStatus: string,
  deps: SettlementDependencies
) => {
  if (cloudStatus === "error") {
    return {
      reviewHash: "none",
      stage: undefined,
      status: "Blocked" as BoardStatus,
      url: "",
    };
  }
  const stage = readStage(ctx);
  const ci = requiredCi(ctx.api, stage.headSha);
  if (!existsSync(reviewPath(ctx))) {
    if (ci.ciStatus !== "failed") {
      throw new Error("REQUIRED_REVIEW_OR_FAILED_CI_EVIDENCE_MISSING");
    }
    return {
      reviewHash: "none",
      stage,
      status: "Blocked" as BoardStatus,
      url: "",
    };
  }
  const review = readJson(reviewPath(ctx), reviewAttestationSchema);
  assertReviewBinding(review, stage, ctx.mission);
  const reviewHash = hash(JSON.stringify(review));
  if (review.verdict !== "approve") {
    return { reviewHash, stage, status: "Blocked" as BoardStatus, url: "" };
  }
  const publication = readJson(
    statePath(ctx.state, ctx.mission.missionId, "publication"),
    publicationSchema
  );
  if (
    publication.headSha !== stage.headSha ||
    publication.requestHash !== requestHash(ctx.mission) ||
    publication.reviewHash !== reviewHash
  ) {
    throw new Error("SETTLEMENT_PUBLICATION_MISMATCH");
  }
  const evidence = deps.evidence(publication.number);
  if (evidence.pr.head.sha !== stage.headSha) {
    throw new Error("SETTLEMENT_HEAD_CHANGED");
  }
  let status: BoardStatus =
    ci.ciStatus === "pending" ? "In progress" : "Blocked";
  if (ci.ciStatus === "passed") {
    ({ status } = reviewState(
      ctx.mission,
      ctx.binding,
      evidence.pr,
      evidence.checks,
      evidence.reviews
    ));
  }
  return { reviewHash, stage, status, url: publication.url };
};
const settlementResult = (
  ctx: CompletionContext,
  settlement: z.infer<typeof settlementSchema>
) =>
  boundSummary(ctx, {
    boardStatus: settlement.boardStatus,
    leaseReleased: true,
    phase: "settled",
    stage: settlement.stage,
  });
const ownsSettlementLease = (ctx: CompletionContext) => {
  const path = join(ctx.state, "active-lease.json");
  if (!existsSync(path)) {
    return false;
  }
  const lease = readJson(path, leaseSchema);
  return (
    lease.missionId === ctx.mission.missionId &&
    lease.requestHash === requestHash(ctx.mission)
  );
};
const replaySettlement = (ctx: CompletionContext, path: string) => {
  const recorded = readJson(path, settlementSchema);
  if (
    recorded.missionId !== ctx.mission.missionId ||
    recorded.requestHash !== requestHash(ctx.mission) ||
    recorded.taskId !== ctx.receipt.taskId ||
    recorded.baseSha !== ctx.mission.baseSha ||
    recorded.environmentId !== ctx.binding.environmentId ||
    recorded.executorSha !== ctx.binding.executorSha
  ) {
    throw new Error("SETTLEMENT_RECEIPT_BINDING_MISMATCH");
  }
  // A crash after the durable record can leave this mission's lease behind.
  // Never touch a new mission's lease, provider state, or board on replay.
  if (ownsSettlementLease(ctx)) {
    unlinkSync(join(ctx.state, "active-lease.json"));
  }
  return settlementResult(ctx, recorded);
};
export const settleMission = (
  ctx: CompletionContext,
  deps: SettlementDependencies = {
    evidence: readPullRequestEvidence,
    sync: syncFields,
  }
) => {
  assertReplay(ctx.receipt, ctx.mission);
  const { taskId } = ctx.receipt;
  if (!taskId) {
    throw new Error("CONFIRMED_CLOUD_TASK_REQUIRED");
  }
  const path = statePath(ctx.state, ctx.mission.missionId, "settlement");
  if (existsSync(path)) {
    return replaySettlement(ctx, path);
  }
  if (!ownsSettlementLease(ctx)) {
    throw new Error("SETTLEMENT_ACTIVE_LEASE_REQUIRED");
  }
  assertGitHubOwner(ctx.api);
  // Terminal cleanup may follow the deadline; obsolete issue snapshots may
  // never write a board record belonging to a newer enrollment.
  ctx.authorize();
  const cloudStatus = cloudObservation(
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
  );
  if (!["ready", "error"].includes(cloudStatus)) {
    throw new Error("REMOTE_TASK_NOT_TERMINAL_LEASE_RETAINED");
  }
  const outcome = settlementOutcome(ctx, cloudStatus, deps);
  const evidence = [
    `mission=${ctx.mission.missionId}`,
    `request=${requestHash(ctx.mission)}`,
    `task=${taskId}`,
    `head=${outcome.stage?.headSha ?? "none"}`,
    `review=${outcome.reviewHash}`,
    `cloud=${cloudStatus}`,
    `draft=${outcome.url || "none"}`,
  ].join("\n");
  ctx.authorize();
  deps.sync(ctx.mission, outcome.status, evidence);
  // The mutex and exclusive record preserve the first confirmed terminal state.
  const settlement = settlementSchema.parse({
    baseSha: ctx.mission.baseSha,
    boardStatus: outcome.status,
    environmentId: ctx.binding.environmentId,
    evidence,
    executorSha: ctx.binding.executorSha,
    missionId: ctx.mission.missionId,
    requestHash: requestHash(ctx.mission),
    stage: outcome.stage,
    taskId,
  });
  exclusiveJson(path, settlement);
  unlinkSync(join(ctx.state, "active-lease.json"));
  return settlementResult(ctx, settlement);
};
