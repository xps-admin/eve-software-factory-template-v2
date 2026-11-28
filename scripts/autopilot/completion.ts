import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  cloudObservation,
  internalReviewRequestSchema,
  publicMissionSchema,
  reviewAttestationSchema,
} from "./completion-contract.ts";
import {
  boundSummary,
  completionContext,
  completionSummary,
} from "./completion-state.ts";
import {
  assertFresh,
  assertReplay,
  bindingSchema,
  receiptSchema,
  requestHash,
} from "./contract.ts";
import {
  type OwnerInternalRequest,
  ownerInternalRequestSchema,
} from "./desktop-contract.ts";
import { assertCanonicalMission, enrollIssue } from "./enrollment.ts";
import { assertExecutorIdentity } from "./identity.ts";
import { externalPath, readJson } from "./io.ts";
import {
  attestReview,
  publishDraft,
  settleMission,
  verifyStage,
} from "./publication.ts";
import { stageMission } from "./stage.ts";
import { withStateLock } from "./state-lock.ts";

const SAFE_ERROR = /^[A-Z][A-Z0-9_]{0,119}$/;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export const decodeAttestation = (encoded: string) => {
  if (encoded.length > 16_384 || !BASE64.test(encoded)) {
    throw new Error("REVIEW_ENCODING_INVALID");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) {
    throw new Error("REVIEW_ENCODING_INVALID");
  }
  return reviewAttestationSchema.parse(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  );
};
const execute = (
  request: OwnerInternalRequest,
  bindingFile: string,
  missionFile: string | undefined,
  state: string
) => {
  const binding = readJson(externalPath(bindingFile), bindingSchema);
  assertExecutorIdentity(binding);
  if (request.operation === "enroll") {
    const mission = enrollIssue(request.issueNumber, binding, state);
    return {
      completion: {
        ...completionSummary({ binding, mission }),
        acceptance: mission.acceptance,
        objective: mission.objective,
        phase: "enrolled",
        scopePaths: mission.scopePaths,
      },
      missionId: mission.missionId,
      requestHash: requestHash(mission),
    };
  }
  if (!missionFile) {
    throw new Error("CANONICAL_MISSION_REQUIRED");
  }
  const mission = readJson(externalPath(missionFile), publicMissionSchema);
  if (!("missionId" in request) || request.missionId !== mission.missionId) {
    throw new Error("COMPLETION_MISSION_MISMATCH");
  }
  if (request.operation === "brief") {
    assertFresh(binding, mission);
    assertCanonicalMission(mission);
    return {
      completion: {
        ...completionSummary({ binding, mission }),
        acceptance: mission.acceptance,
        objective: mission.objective,
        phase: "enrolled",
        scopePaths: mission.scopePaths,
      },
      missionId: mission.missionId,
      requestHash: requestHash(mission),
    };
  }
  if (request.operation === "reconcile" && request.phase === "submit") {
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
      throw new Error("SUBMISSION_RECONCILIATION_UNVERIFIED");
    }
    return {
      missionId: mission.missionId,
      phase: receipt.phase,
      requestHash: requestHash(mission),
      taskUrl: receipt.taskUrl,
    };
  }
  const ctx = completionContext(binding, mission, state);
  switch (request.operation) {
    case "observe":
      return boundSummary(ctx, {
        cloudStatus: cloudObservation(
          JSON.parse(
            ctx.cloud([
              "cloud",
              "list",
              "--json",
              "--limit",
              "20",
              "--env",
              binding.environmentId,
            ])
          ),
          ctx.receipt,
          binding
        ),
        phase: "cloud",
      });
    case "stage":
      return stageMission(ctx);
    case "verify":
      return verifyStage(ctx);
    case "attest":
      return attestReview(
        ctx,
        internalReviewRequestSchema.parse(request).attestation
      );
    case "publish":
      return publishDraft(ctx);
    case "settle":
      return settleMission(ctx);
    case "reconcile":
      return request.phase === "stage"
        ? stageMission(ctx, true)
        : publishDraft(ctx, true);
    default:
      throw new Error("COMPLETION_OPERATION_UNSUPPORTED");
  }
};
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: false,
      options: {
        attestation: { type: "string" },
        binding: { type: "string" },
        issue: { type: "string" },
        mission: { type: "string" },
        "mission-id": { type: "string" },
        operation: { type: "string" },
        phase: { type: "string" },
        state: { type: "string" },
      },
      strict: true,
    });
    if (positionals.length || !values.binding || !values.state) {
      throw new Error("COMPLETION_ARGUMENTS_INVALID");
    }
    const request = ownerInternalRequestSchema.parse({
      operation: values.operation,
      ...(values.issue ? { issueNumber: Number(values.issue) } : {}),
      ...(values["mission-id"] ? { missionId: values["mission-id"] } : {}),
      ...(values.phase ? { phase: values.phase } : {}),
      ...(values.attestation
        ? { attestation: decodeAttestation(values.attestation) }
        : {}),
    });
    const bindingFile = values.binding;
    const state = externalPath(values.state, true);
    const result = withStateLock(state, () =>
      execute(request, bindingFile, values.mission, state)
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const code =
      error instanceof Error && SAFE_ERROR.test(error.message)
        ? error.message
        : "COMPLETION_EVIDENCE_INVALID";
    process.stdout.write(`${JSON.stringify({ error: code, ok: false })}\n`);
    process.exitCode = 1;
  }
}
