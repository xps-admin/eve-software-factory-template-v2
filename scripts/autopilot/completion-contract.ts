import { z } from "zod";
import {
  type Binding,
  branchFor,
  hash,
  type Mission,
  missionSchema,
  type Receipt,
  requestHash,
  WORK_REPOSITORY,
} from "./contract.ts";
import { safeScopePath } from "./paths.ts";

export const SHA = /^[a-f0-9]{40}$/;
export const DIGEST = /^[a-f0-9]{64}$/;
export const MISSION = /^[a-z0-9][a-z0-9-]{7,63}$/;
export const TASK = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const RUNTIME_ID = /^[A-Za-z0-9][A-Za-z0-9_./:-]{0,199}$/;
export const MAX_ISSUE_NUMBER = 2_147_483_647;

export const publicMissionSchema = missionSchema.superRefine((mission, ctx) => {
  if (
    mission.ledgerRepository !== WORK_REPOSITORY ||
    !mission.issueBodyHash ||
    !mission.issueUpdatedAt ||
    !mission.scopePaths
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Canonical public issue enrollment is required.",
    });
  }
});

export const completionRequestSchemas = [
  z
    .object({
      issueNumber: z.number().int().positive().max(MAX_ISSUE_NUMBER),
      operation: z.literal("enroll"),
    })
    .strict(),
  ...(
    ["brief", "observe", "stage", "verify", "publish", "settle"] as const
  ).map((operation) =>
    z
      .object({
        missionId: z.string().regex(MISSION),
        operation: z.literal(operation),
      })
      .strict()
  ),
  z
    .object({
      missionId: z.string().regex(MISSION),
      operation: z.literal("reconcile"),
      phase: z.enum(["submit", "stage", "publish"]),
    })
    .strict(),
] as const;

export const stageSchema = z
  .object({
    baseSha: z.string().regex(SHA),
    branch: z.string().regex(/^factory\/[a-z0-9][a-z0-9-]{7,63}$/),
    createdAt: z.string().datetime(),
    diffSha256: z.string().regex(DIGEST),
    environmentId: z.string().regex(TASK),
    executorSha: z.string().regex(SHA),
    headSha: z.string().regex(SHA),
    missionId: z.string().regex(MISSION),
    repository: z.literal(WORK_REPOSITORY),
    requestHash: z.string().regex(DIGEST),
    taskId: z.string().regex(TASK),
    treeSha: z.string().regex(SHA),
  })
  .strict();
export type Stage = z.infer<typeof stageSchema>;

export const reviewerReportSchema = z
  .object({
    blocking_findings: z.array(z.string().max(2000)).max(32),
    criteria_results: z
      .array(
        z
          .object({
            criterion: z.string().min(5).max(1200),
            evidence: z.string().trim().min(5).max(4000),
            pass: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(12),
    suggestions: z.array(z.string().max(2000)).max(32),
    summary: z.string().trim().min(5).max(4000),
    verdict: z.enum(["approve", "request_changes", "reject"]),
  })
  .strict();

export const reviewAttestationSchema = stageSchema
  .extend({
    blockingCount: z.number().int().min(0).max(32),
    ciCheckId: z.number().int().positive(),
    criteriaCount: z.number().int().min(1).max(12),
    criteriaPassed: z.number().int().min(0).max(12),
    deploymentRevision: z.string().regex(SHA),
    invocation: z.literal(1),
    parentSessionId: z.string().regex(RUNTIME_ID),
    reportSha256: z.string().regex(DIGEST),
    reviewer: z.literal("reviewer"),
    reviewerChildSessionId: z.null(),
    toolCallId: z.string().regex(RUNTIME_ID),
    verdict: z.enum(["approve", "request_changes", "reject"]),
    workflowRunId: z.string().regex(RUNTIME_ID),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.deploymentRevision !== value.executorSha ||
      value.criteriaPassed > value.criteriaCount ||
      (value.verdict === "approve" &&
        (value.blockingCount !== 0 ||
          value.criteriaPassed !== value.criteriaCount))
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "Review evidence is incomplete or belongs to a different revision.",
      });
    }
  });
export type ReviewAttestation = z.infer<typeof reviewAttestationSchema>;

export const internalReviewRequestSchema = z
  .object({
    attestation: reviewAttestationSchema,
    missionId: z.string().regex(MISSION),
    operation: z.literal("attest"),
  })
  .strict();

export const publicationSchema = z
  .object({
    baseSha: z.string().regex(SHA),
    branch: z.string(),
    createdAt: z.string().datetime(),
    draft: z.literal(true),
    headSha: z.string().regex(SHA),
    missionId: z.string().regex(MISSION),
    number: z.number().int().positive().max(MAX_ISSUE_NUMBER),
    repository: z.literal(WORK_REPOSITORY),
    requestHash: z.string().regex(DIGEST),
    reviewHash: z.string().regex(DIGEST),
    url: z.string().url(),
  })
  .strict();
export type Publication = z.infer<typeof publicationSchema>;

export const completionSummarySchema = z
  .object({
    acceptance: z.array(z.string().max(1200)).max(12).optional(),
    baseSha: z.string().regex(SHA),
    boardStatus: z
      .enum(["Backlog", "Ready", "In progress", "Review", "Blocked", "Done"])
      .optional(),
    ciCheckId: z.number().int().positive().optional(),
    ciStatus: z.enum(["pending", "passed", "failed"]).optional(),
    cloudStatus: z.enum(["pending", "ready", "applied", "error"]).optional(),
    deadline: z.string().datetime(),
    executorSha: z.string().regex(SHA),
    issueNumber: z.number().int().positive().max(MAX_ISSUE_NUMBER),
    leaseReleased: z.boolean().optional(),
    objective: z.string().max(12_000).optional(),
    phase: z.enum([
      "enrolled",
      "cloud",
      "staging",
      "staged",
      "validated",
      "reviewed",
      "published",
      "settled",
    ]),
    publication: publicationSchema.optional(),
    reviewRecorded: z.boolean().optional(),
    scopePaths: z.array(z.string().refine(safeScopePath)).max(16).optional(),
    stage: stageSchema.optional(),
    verdict: z.enum(["approve", "request_changes", "reject"]).optional(),
  })
  .strict();

export const assertStageBinding = (
  stage: Stage,
  mission: Mission,
  binding: Binding,
  receipt: Receipt
) => {
  if (
    stage.missionId !== mission.missionId ||
    stage.requestHash !== requestHash(mission) ||
    stage.baseSha !== mission.baseSha ||
    stage.branch !== branchFor(mission) ||
    stage.executorSha !== binding.executorSha ||
    stage.environmentId !== binding.environmentId ||
    stage.taskId !== receipt.taskId ||
    stage.repository !== WORK_REPOSITORY
  ) {
    throw new Error("STAGE_BINDING_MISMATCH");
  }
};

export const assertReviewBinding = (
  review: ReviewAttestation,
  stage: Stage,
  mission: Mission
) => {
  for (const key of Object.keys(stage) as (keyof Stage)[]) {
    if (review[key] !== stage[key]) {
      throw new Error("REVIEW_STAGE_BINDING_MISMATCH");
    }
  }
  if (review.criteriaCount !== mission.acceptance.length) {
    throw new Error("REVIEW_CRITERIA_MISMATCH");
  }
};

export const createReviewAttestation = (
  stage: Stage,
  missionAcceptance: readonly string[],
  rawReport: unknown,
  provenance: Pick<
    ReviewAttestation,
    | "workflowRunId"
    | "parentSessionId"
    | "toolCallId"
    | "deploymentRevision"
    | "ciCheckId"
  >
): ReviewAttestation => {
  const report = reviewerReportSchema.parse(rawReport);
  if (
    report.criteria_results.length !== missionAcceptance.length ||
    report.criteria_results.some(
      (result, index) => result.criterion !== missionAcceptance[index]
    )
  ) {
    throw new Error("REVIEW_CRITERIA_MISMATCH");
  }
  return reviewAttestationSchema.parse({
    ...stage,
    ...provenance,
    blockingCount: report.blocking_findings.length,
    criteriaCount: report.criteria_results.length,
    criteriaPassed: report.criteria_results.filter((result) => result.pass)
      .length,
    invocation: 1,
    reportSha256: hash(JSON.stringify(report)),
    reviewer: "reviewer",
    reviewerChildSessionId: null,
    verdict: report.verdict,
  });
};

/** Pinned Codex 0.167.0 public list JSON, not opaque status prose or a completion claim. */
export const cloudObservation = (
  raw: unknown,
  receipt: Receipt,
  binding: Binding
) => {
  const taskSchema = z.object({
    attempt_total: z.number().int().min(0).max(4).nullable(),
    environment_id: z.string().nullable(),
    id: z.string().regex(TASK),
    is_review: z.boolean(),
    status: z.enum(["pending", "ready", "applied", "error"]),
    url: z.string().url(),
  });
  const page = z
    .object({
      cursor: z.string().nullable().optional(),
      tasks: z.array(taskSchema).max(20),
    })
    .parse(raw);
  const matches = page.tasks.filter(
    (candidate) => candidate.id === receipt.taskId
  );
  if (matches.length !== 1) {
    throw new Error("CLOUD_TASK_NOT_IN_BOUNDED_LIST");
  }
  const [task] = matches;
  if (
    task.url !== receipt.taskUrl ||
    task.environment_id !== binding.environmentId ||
    task.is_review ||
    task.attempt_total !== 1
  ) {
    throw new Error("CLOUD_TASK_BINDING_UNVERIFIED");
  }
  return task.status;
};
