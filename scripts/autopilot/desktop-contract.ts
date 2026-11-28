import { z } from "zod";
import {
  completionRequestSchemas,
  completionSummarySchema,
  internalReviewRequestSchema,
} from "./completion-contract.ts";

export const DESKTOP_ENDPOINT = "https://mcp.desktopcommander.app/mcp";
export const DESKTOP_CONNECTOR =
  "mcp.desktopcommander.app/eve-factory-owner-desktop";
export const DESKTOP_CONNECTOR_ID = "scl_wC6nWjuHoiEoEqVPgwJA";
export const OWNER_SUBJECT_ID = "klDnKIkP9D10Q0SpVfsMgLkg";
export const OWNER_DEVICE_ID = "68702b78-725a-4b76-878f-f1693f485414";
export const OWNER_CHECKOUT =
  "C:\\_Strategic_Minds_AI_OS\\146_EVE_FACTORY_V2_AUTOPILOT";
export const OWNER_STATE = "C:\\_Strategic_Minds_AI_OS\\EVE_OWNER_STATE";
export const OWNER_NODE = "C:\\Program Files\\nodejs\\node.exe";
export const RESULT_MARKER = "EVE_OWNER_EXECUTOR_RESULT ";
export const MISSION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{7,63}$/;
const LINE_BREAK = /\r?\n/;
const DEVICE_BLOCK = /(?=^\d+\. )/m;
const DEVICE_ID_LINE = /^ {3}ID: 68702b78-725a-4b76-878f-f1693f485414\s*$/m;
const DEVICE_ONLINE_LINE = /^ {3}Status: Online\s*$/m;
const DEVICE_ID_PREFIX = /^ {3}ID:/;
const DEVICE_STATUS_PREFIX = /^ {3}Status:/;
const PROCESS_PREFIX = "Process started with PID ";
const PROCESS_ID = /^Process started with PID ([1-9][0-9]{0,9})(?=\s|$)/gm;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,119}$/;
const HASH = /^[a-f0-9]{64}$/;
const TASK_URL = /^https:\/\/chatgpt\.com\/codex\/tasks\/[A-Za-z0-9_-]{8,128}$/;

export const ownerRequestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("doctor") }).strict(),
  ...completionRequestSchemas,
  ...(["plan", "submit", "status", "diff"] as const).map((operation) =>
    z
      .object({
        missionId: z.string().regex(MISSION_ID_PATTERN),
        operation: z.literal(operation),
      })
      .strict()
  ),
  z
    .object({
      missionId: z.string().regex(MISSION_ID_PATTERN),
      operation: z.literal("sync"),
      pullRequest: z.number().int().positive().max(2_147_483_647).optional(),
    })
    .strict(),
]);
export type OwnerRequest = z.infer<typeof ownerRequestSchema>;
export const ownerInternalRequestSchema = z.union([
  ownerRequestSchema,
  internalReviewRequestSchema,
]);
export type OwnerInternalRequest = z.infer<typeof ownerInternalRequestSchema>;

export const ownerSummarySchema = z.object({
  attempts: z.number().int().min(0).max(1).optional(),
  chatgptAuthenticated: z.boolean().optional(),
  completion: completionSummarySchema.optional(),
  confirmed: z.boolean().optional(),
  deadlineCancelsRemoteTask: z.boolean().optional(),
  dispatchReady: z.boolean().optional(),
  environmentVerified: z.boolean().optional(),
  error: z.string().regex(SAFE_CODE).optional(),
  gatesPassed: z.boolean().optional(),
  leaseReleased: z.boolean().optional(),
  merges: z.boolean().optional(),
  missionId: z.string().regex(MISSION_ID_PATTERN).optional(),
  mode: z.enum(["plan", "write"]).optional(),
  observation: z.enum(["status", "diff"]).optional(),
  phase: z.enum(["submission-pending", "submitted", "blocked"]).optional(),
  replay: z.boolean().optional(),
  requestHash: z.string().regex(HASH).optional(),
  sha256: z.string().regex(HASH).optional(),
  status: z
    .enum(["Backlog", "Ready", "In progress", "Review", "Blocked", "Done"])
    .optional(),
  submittedAgain: z.boolean().optional(),
  taskUrl: z.string().regex(TASK_URL).optional(),
  unchanged: z.boolean().optional(),
  versionMatches: z.boolean().optional(),
  visibleTaskCount: z.number().int().min(0).max(20).optional(),
});

const OBSERVED_KEYS: Partial<
  Record<OwnerInternalRequest["operation"], ReadonlySet<string>>
> = {
  diff: new Set([
    "missionId",
    "requestHash",
    "phase",
    "taskUrl",
    "observation",
    "sha256",
  ]),
  doctor: new Set([
    "versionMatches",
    "chatgptAuthenticated",
    "visibleTaskCount",
    "environmentVerified",
    "dispatchReady",
  ]),
  plan: new Set([
    "missionId",
    "requestHash",
    "mode",
    "gatesPassed",
    "attempts",
    "merges",
    "deadlineCancelsRemoteTask",
  ]),
  reconcile: new Set([
    "missionId",
    "requestHash",
    "completion",
    "phase",
    "taskUrl",
  ]),
  status: new Set([
    "missionId",
    "requestHash",
    "phase",
    "taskUrl",
    "observation",
    "sha256",
  ]),
  submit: new Set([
    "missionId",
    "requestHash",
    "phase",
    "taskUrl",
    "replay",
    "submittedAgain",
  ]),
  sync: new Set([
    "missionId",
    "requestHash",
    "mode",
    "confirmed",
    "leaseReleased",
    "status",
    "unchanged",
  ]),
};

type Completion = z.infer<typeof completionSummarySchema>;
const completionEvidence: Partial<
  Record<OwnerInternalRequest["operation"], (value: Completion) => boolean>
> = {
  attest: (value) =>
    value.phase === "reviewed" && !!value.stage && !!value.verdict,
  brief: (value) =>
    value.phase === "enrolled" &&
    !!value.objective &&
    !!value.acceptance?.length &&
    !!value.scopePaths?.length,
  enroll: (value) =>
    value.phase === "enrolled" &&
    !!value.objective &&
    !!value.acceptance?.length &&
    !!value.scopePaths?.length,
  observe: (value) => value.phase === "cloud" && !!value.cloudStatus,
  publish: (value) =>
    value.phase === "published" &&
    !!value.stage &&
    !!value.publication &&
    value.verdict === "approve",
  reconcile: (value) =>
    value.phase === "staging" ||
    (value.phase === "staged" && !!value.stage) ||
    (value.phase === "published" && !!value.publication),
  settle: (value) =>
    value.phase === "settled" &&
    value.leaseReleased === true &&
    !!value.boardStatus,
  stage: (value) =>
    value.phase === "staging" || (value.phase === "staged" && !!value.stage),
  verify: (value) =>
    value.phase === "validated" &&
    !!value.stage &&
    !!value.ciStatus &&
    typeof value.reviewRecorded === "boolean",
};
type Summary = z.infer<typeof ownerSummarySchema>;
const legacyEvidence: Partial<
  Record<OwnerInternalRequest["operation"], (value: Summary) => boolean>
> = {
  diff: (value) =>
    value.phase === "submitted" &&
    !!value.taskUrl &&
    value.observation === "diff" &&
    !!value.sha256,
  doctor: (value) =>
    typeof value.versionMatches === "boolean" &&
    typeof value.chatgptAuthenticated === "boolean" &&
    value.visibleTaskCount !== undefined &&
    value.environmentVerified === false &&
    value.dispatchReady === false,
  plan: (value) =>
    value.mode === "plan" &&
    value.gatesPassed === true &&
    value.attempts === 1 &&
    value.merges === false &&
    value.deadlineCancelsRemoteTask === false,
  reconcile: (value) => value.phase === "submitted" && !!value.taskUrl,
  status: (value) =>
    value.phase === "submitted" &&
    !!value.taskUrl &&
    value.observation === "status" &&
    !!value.sha256,
  submit: (value) => value.phase === "submitted" && !!value.taskUrl,
  sync: (value) =>
    value.mode === "write" &&
    value.confirmed === true &&
    value.leaseReleased === false &&
    value.status !== undefined &&
    typeof value.unchanged === "boolean",
};
const completionBound = (
  completion: Completion,
  missionId: string,
  request: string
) => {
  const { stage, publication } = completion;
  if (
    stage &&
    (stage.missionId !== missionId ||
      stage.requestHash !== request ||
      stage.executorSha !== completion.executorSha ||
      stage.baseSha !== completion.baseSha)
  ) {
    return false;
  }
  return (
    !publication ||
    (publication.missionId === missionId &&
      publication.requestHash === request &&
      publication.headSha === stage?.headSha)
  );
};
const hasObservedEvidence = (result: {
  operation: OwnerInternalRequest["operation"];
  missionId?: string;
  summary?: Summary;
}) => {
  const { summary } = result;
  const allowed =
    OBSERVED_KEYS[result.operation] ??
    new Set(["missionId", "requestHash", "completion"]);
  if (!summary || Object.keys(summary).some((key) => !allowed.has(key))) {
    return false;
  }
  if (result.operation === "doctor") {
    return legacyEvidence.doctor?.(summary) ?? false;
  }
  if (
    !result.missionId ||
    summary.missionId !== result.missionId ||
    !summary.requestHash
  ) {
    return false;
  }
  if (summary.completion) {
    return (
      completionBound(
        summary.completion,
        result.missionId,
        summary.requestHash
      ) &&
      (completionEvidence[result.operation]?.(summary.completion) ?? false)
    );
  }
  return legacyEvidence[result.operation]?.(summary) ?? false;
};

export const ownerResultSchema = z
  .object({
    code: z.string().regex(SAFE_CODE).optional(),
    missionId: z.string().regex(MISSION_ID_PATTERN).optional(),
    operation: z.enum([
      "doctor",
      "plan",
      "submit",
      "status",
      "diff",
      "sync",
      "brief",
      "enroll",
      "observe",
      "stage",
      "verify",
      "attest",
      "publish",
      "settle",
      "reconcile",
    ]),
    schemaVersion: z.literal(1),
    status: z.enum(["observed", "blocked", "pending"]),
    summary: ownerSummarySchema.optional(),
  })
  .strict()
  .superRefine((result, ctx) => {
    if (result.status === "observed" && !hasObservedEvidence(result)) {
      ctx.addIssue({
        code: "custom",
        message: "Operation-specific worker evidence is required.",
        path: ["summary"],
      });
    }
  });
export type OwnerResult = z.infer<typeof ownerResultSchema>;

export const blockedOwnerResult = (
  request: OwnerInternalRequest,
  code: string
): OwnerResult => ({
  code: SAFE_CODE.test(code) ? code : "OWNER_EXECUTOR_UNVERIFIED",
  ...("missionId" in request ? { missionId: request.missionId } : {}),
  operation: request.operation,
  schemaVersion: 1,
  status: "blocked",
});

export const ownerConfiguration = (
  environment: Readonly<Record<string, string | undefined>>
) => {
  const enabled = environment.FACTORY_OWNER_CODEX_ENABLED;
  const connector = environment.DESKTOP_COMMANDER_CONNECTOR;
  if (enabled !== undefined && enabled !== "0" && enabled !== "1") {
    return { code: "OWNER_EXECUTOR_CONFIGURATION_INVALID", enabled: false };
  }
  if (enabled !== "1") {
    return { code: "OWNER_EXECUTOR_DISABLED", enabled: false };
  }
  if (
    !(connector === DESKTOP_CONNECTOR || connector === DESKTOP_CONNECTOR_ID)
  ) {
    return { code: "OWNER_DESKTOP_CONNECTOR_NOT_CONFIGURED", enabled: false };
  }
  return { code: null, enabled: true };
};

export const implementerBackend = (
  environment: Readonly<Record<string, string | undefined>>
): "beam" | "owner-codex" | "invalid" => {
  const value = environment.FACTORY_IMPLEMENTER_BACKEND;
  if (value === undefined || value === "beam") {
    return "beam";
  }
  return value === "owner-codex" ? "owner-codex" : "invalid";
};

/** Only closed operations and validated identifiers enter this fixed command. */
const buildOwnerCommand = (request: OwnerInternalRequest) => {
  const args = ["--operation", request.operation];
  if ("missionId" in request) {
    args.push("--mission", request.missionId);
  }
  if (request.operation === "sync" && request.pullRequest !== undefined) {
    args.push("--pr", String(request.pullRequest));
  }
  if (request.operation === "enroll") {
    args.push("--issue", String(request.issueNumber));
  }
  if (request.operation === "reconcile") {
    args.push("--phase", request.phase);
  }
  if (request.operation === "attest") {
    args.push(
      "--attestation",
      Buffer.from(JSON.stringify(request.attestation)).toString("base64")
    );
  }
  return [
    "$ErrorActionPreference = 'Stop'",
    `Set-Location -LiteralPath '${OWNER_CHECKOUT}'`,
    "& '" +
      OWNER_NODE +
      "' '" +
      OWNER_CHECKOUT +
      "\\scripts\\autopilot\\controller.ts' " +
      args.map((value) => `'${value}'`).join(" "),
  ].join("\n");
};

export const ownerCommand = (input: unknown) =>
  buildOwnerCommand(ownerRequestSchema.parse(input));
export const ownerReviewCommand = (input: unknown) =>
  buildOwnerCommand(internalReviewRequestSchema.parse(input));

export const desktopText = (value: unknown) => {
  const result = z
    .object({
      content: z.array(
        z.object({ text: z.string().optional(), type: z.string() })
      ),
      isError: z.boolean().optional(),
    })
    .parse(value);
  if (result.isError) {
    throw new Error("OWNER_DESKTOP_TOOL_FAILED");
  }
  const text = result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
  if (text.length > 32_768) {
    throw new Error("OWNER_DESKTOP_RESULT_TOO_LARGE");
  }
  return text;
};

export const ownerDeviceOnline = (text: string) => {
  if (text.length > 16_384) {
    return false;
  }
  const records = text
    .split(DEVICE_BLOCK)
    .filter((block) => block.includes(`ID: ${OWNER_DEVICE_ID}`));
  if (records.length !== 1) {
    return false;
  }
  const lines = records[0].split(LINE_BREAK);
  const ids = lines.filter((line) => DEVICE_ID_PREFIX.test(line));
  const statuses = lines.filter((line) => DEVICE_STATUS_PREFIX.test(line));
  return (
    ids.length === 1 &&
    statuses.length === 1 &&
    DEVICE_ID_LINE.test(ids[0]) &&
    DEVICE_ONLINE_LINE.test(statuses[0])
  );
};

export const ownerProcessId = (text: string) => {
  const records = text
    .split(LINE_BREAK)
    .filter((line) => line.startsWith(PROCESS_PREFIX));
  if (records.length !== 1) {
    return null;
  }
  const matches = [...records[0].matchAll(PROCESS_ID)];
  if (matches.length !== 1) {
    return null;
  }
  const pid = Number(matches[0][1]);
  return Number.isSafeInteger(pid) && pid <= 2_147_483_647 ? pid : null;
};

/** A process exit or a Cloud submission never establishes task completion. */
export const ownerReceipt = (
  text: string,
  request: OwnerInternalRequest
): OwnerResult | null => {
  const lines = text
    .split(LINE_BREAK)
    .filter((line) => line.startsWith(RESULT_MARKER));
  if (lines.length === 0) {
    return null;
  }
  if (lines.length !== 1) {
    throw new Error("OWNER_EXECUTOR_RECEIPT_AMBIGUOUS");
  }
  const result = ownerResultSchema.parse(
    JSON.parse(lines[0].slice(RESULT_MARKER.length))
  );
  if (
    result.operation !== request.operation ||
    (request.operation === "enroll"
      ? result.status === "observed" &&
        result.summary?.completion?.issueNumber !== request.issueNumber
      : result.missionId !==
        ("missionId" in request ? request.missionId : undefined)) ||
    (result.summary?.missionId !== undefined &&
      result.summary.missionId !== result.missionId)
  ) {
    throw new Error("OWNER_EXECUTOR_RECEIPT_MISMATCH");
  }
  return result;
};
