import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  assertFresh,
  assertReplay,
  type Binding,
  bindingSchema,
  CODEX_VERSION,
  cloudArguments,
  hash,
  type Mission,
  missionSchema,
  type Receipt,
  receiptSchema,
  requestHash,
  submittedTask,
} from "./contract.ts";
import { assertLegacyOrCanonicalReady } from "./enrollment.ts";
import { assertOwner } from "./github.ts";
import { assertExecutorIdentity as identity } from "./identity.ts";
import {
  atomicJson,
  exclusiveJson,
  externalPath,
  readJson,
  runCodex,
  writePrivateText,
} from "./io.ts";
import { withStateLock } from "./state-lock.ts";

const EXPECTED_VERSION = `codex-cli ${CODEX_VERSION}`;
const SAFE_ERROR = /^[A-Z0-9_]+$/;

export const errorCode = (error: unknown) =>
  error instanceof Error && SAFE_ERROR.test(error.message)
    ? error.message
    : "INVALID_INPUT_OR_PROVIDER_RESPONSE";

const emit = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

const doctor = () => {
  const checks: Record<string, unknown> = {
    dispatchReady: false,
    environmentVerified: false,
  };
  try {
    checks.versionMatches = runCodex(["--version"]) === EXPECTED_VERSION;
    checks.chatgptAuthenticated = runCodex(["login", "status"]).includes(
      "Logged in using ChatGPT"
    );
    const listing = z
      .object({
        cursor: z.string().nullable().optional(),
        tasks: z.array(z.unknown()),
      })
      .parse(
        JSON.parse(runCodex(["cloud", "list", "--json", "--limit", "20"]))
      );
    checks.visibleTaskCount = listing.tasks.length;
    checks.environmentBlocker =
      "An owner-verified target environment binding is required; an empty task list does not prove enrollment.";
  } catch (error) {
    checks.error = errorCode(error);
  }
  emit(checks);
  process.exitCode = 2;
};

const receiptPath = (state: string, mission: Mission) =>
  join(state, `${mission.missionId}.json`);
const receiptSummary = (receipt: Receipt) => ({
  missionId: receipt.mission.missionId,
  phase: receipt.phase,
  reason: receipt.reason,
  requestHash: receipt.requestHash,
  taskUrl: receipt.taskUrl,
});

const verifyReceipt = (
  receipt: Receipt,
  mission: Mission,
  binding: Binding
) => {
  assertReplay(receipt, mission);
  if (
    receipt.environmentId !== binding.environmentId ||
    receipt.executorSha !== binding.executorSha ||
    receipt.taskUrl !== `https://chatgpt.com/codex/tasks/${receipt.taskId}`
  ) {
    throw new Error("RECEIPT_BINDING_MISMATCH");
  }
};

const submit = (
  binding: Binding,
  mission: Mission,
  state: string,
  execute: boolean
) => {
  const path = receiptPath(state, mission);
  if (existsSync(path)) {
    const receipt = readJson(path, receiptSchema);
    verifyReceipt(receipt, mission, binding);
    emit({ ...receiptSummary(receipt), replay: true, submittedAgain: false });
    return;
  }
  if (existsSync(join(state, "active-lease.json"))) {
    throw new Error("ACTIVE_OR_UNCERTAIN_TASK_REQUIRES_RECONCILIATION");
  }
  assertFresh(binding, mission);
  identity(binding);
  assertOwner();
  assertLegacyOrCanonicalReady(mission);
  if (!execute) {
    emit({
      attempts: 1,
      deadlineCancelsRemoteTask: false,
      gatesPassed: true,
      launchRequires: "--execute",
      merges: false,
      missionId: mission.missionId,
      mode: "plan",
    });
    return;
  }
  const now = new Date().toISOString();
  let receipt: Receipt = {
    createdAt: now,
    environmentId: binding.environmentId,
    executorSha: binding.executorSha,
    mission,
    phase: "submission-pending",
    requestHash: requestHash(mission),
    schemaVersion: 1,
    updatedAt: now,
  };
  exclusiveJson(join(state, "active-lease.json"), {
    acquiredAt: now,
    missionId: mission.missionId,
    requestHash: receipt.requestHash,
  });
  atomicJson(path, receipt);
  try {
    const result = submittedTask(runCodex(cloudArguments(binding, mission)));
    receipt = {
      ...receipt,
      ...result,
      phase: "submitted",
      updatedAt: new Date().toISOString(),
    };
    atomicJson(path, receipt);
    emit(receiptSummary(receipt));
  } catch (error) {
    receipt = {
      ...receipt,
      phase: "blocked",
      reason: errorCode(error),
      updatedAt: new Date().toISOString(),
    };
    atomicJson(path, receipt);
    throw new Error("SUBMISSION_OUTCOME_UNKNOWN_RECONCILE_DO_NOT_RESUBMIT", {
      cause: error,
    });
  }
};

const observe = (
  mode: "status" | "diff",
  binding: Binding,
  mission: Mission,
  state: string
) => {
  identity(binding);
  const path = receiptPath(state, mission);
  const receipt = readJson(path, receiptSchema);
  verifyReceipt(receipt, mission, binding);
  if (!receipt.taskId) {
    throw new Error("TASK_ID_REQUIRED");
  }
  const output = runCodex(
    mode === "diff"
      ? ["cloud", "diff", receipt.taskId, "--attempt", "1"]
      : ["cloud", "status", receipt.taskId]
  );
  const outputPath = join(
    state,
    `${mission.missionId}.${Date.now()}.${mode}.txt`
  );
  writePrivateText(outputPath, output);
  if (mode === "diff") {
    atomicJson(path, {
      ...receipt,
      diffSha256: hash(output),
      updatedAt: new Date().toISOString(),
    });
  }
  emit({
    ...receiptSummary(receipt),
    artifactPath: outputPath,
    observation: mode,
    sha256: hash(output),
  });
};

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      binding: { type: "string" },
      execute: { default: false, type: "boolean" },
      mission: { type: "string" },
      state: { type: "string" },
    },
    strict: true,
  });
  const [mode] = positionals;
  if (
    positionals.length !== 1 ||
    !["doctor", "submit", "status", "diff"].includes(mode)
  ) {
    throw new Error("USE_DOCTOR_SUBMIT_STATUS_OR_DIFF");
  }
  if (mode === "doctor") {
    doctor();
  } else {
    if (
      !(values.binding && values.mission && values.state) ||
      (values.execute && mode !== "submit")
    ) {
      throw new Error("BINDING_MISSION_STATE_REQUIRED_EXECUTE_ONLY_FOR_SUBMIT");
    }
    const binding = readJson(externalPath(values.binding), bindingSchema);
    const mission = readJson(values.mission, missionSchema);
    const state = externalPath(values.state, true);
    withStateLock(state, () => {
      if (mode === "submit") {
        submit(binding, mission, state, values.execute);
      } else {
        observe(mode as "status" | "diff", binding, mission, state);
      }
    });
  }
} catch (error) {
  emit({ dispatchedAgain: false, error: errorCode(error), ok: false });
  process.exitCode = 1;
}
