import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { bindingSchema, missionSchema, requestHash } from "./contract.ts";
import {
  blockedOwnerResult,
  OWNER_CHECKOUT,
  OWNER_NODE,
  OWNER_STATE,
  type OwnerRequest,
  type OwnerResult,
  ownerRequestSchema,
  ownerResultSchema,
  ownerSummarySchema,
  RESULT_MARKER,
} from "./desktop-contract.ts";
import { externalPath, readJson, repositoryRoot } from "./io.ts";

const SAFE_ERROR = /^[A-Z][A-Z0-9_]{0,119}$/;

const bindingPath = join(OWNER_STATE, "binding.json");
const missionPath = join(OWNER_STATE, "mission.json");
const receiptsPath = join(OWNER_STATE, "receipts");

export const ownerWorkerInvocation = (request: OwnerRequest) => {
  if (request.operation === "doctor") {
    return { args: ["doctor"], script: "worker.ts" };
  }
  const args = [
    "--binding",
    bindingPath,
    "--mission",
    missionPath,
    "--state",
    receiptsPath,
  ];
  if (request.operation === "sync") {
    if (request.pullRequest !== undefined) {
      args.push("--pr", String(request.pullRequest));
    }
    args.push("--write");
    return { args, script: "sync.ts" };
  }
  args.unshift(request.operation === "plan" ? "submit" : request.operation);
  if (request.operation === "submit") {
    args.push("--execute");
  }
  return { args, script: "worker.ts" };
};

const assertCheckout = () => {
  if (
    realpathSync(repositoryRoot).toLowerCase() !==
      OWNER_CHECKOUT.toLowerCase() ||
    realpathSync(process.execPath).toLowerCase() !== OWNER_NODE.toLowerCase()
  ) {
    throw new Error("OWNER_EXECUTOR_LOCATION_UNVERIFIED");
  }
};

const assertPrivateState = () => {
  // No input, environment value, or model text reaches this PowerShell script.
  const paths = [OWNER_STATE, bindingPath, missionPath, receiptsPath];
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    "$allowed = @($owner, 'S-1-5-18', 'S-1-5-32-544')",
    `$paths = @(${paths.map((path) => `'${path}'`).join(",")})`,
    "foreach ($path in $paths) {",
    "  $acl = Get-Acl -LiteralPath $path",
    "  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $owner) { exit 3 }",
    "  foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {",
    "    if ($rule.AccessControlType -eq 'Allow' -and $allowed -notcontains $rule.IdentityReference.Value) { exit 4 }",
    "  }",
    "}",
    "Write-Output 'private'",
  ].join("\n");
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
      maxBuffer: 4096,
      shell: false,
      timeout: 5000,
      windowsHide: true,
    }
  );
  if (result.status !== 0 || result.stdout.trim() !== "private") {
    throw new Error("OWNER_STATE_NOT_PRIVATE");
  }
};

interface EnrolledMission {
  missionId: string;
  projectItemId: string;
  requestHash: string;
}

const assertEnrolledMission = (
  request: OwnerRequest
): EnrolledMission | null => {
  if (request.operation === "doctor") {
    return null;
  }
  if (!existsSync(bindingPath)) {
    throw new Error("CODEX_ENVIRONMENT_UNVERIFIED");
  }
  if (!(existsSync(missionPath) && existsSync(receiptsPath))) {
    throw new Error("OWNER_MISSION_ENROLLMENT_REQUIRED");
  }
  for (const [path, directory] of [
    [OWNER_STATE, true],
    [bindingPath, false],
    [missionPath, false],
    [receiptsPath, true],
  ] as const) {
    if (externalPath(path, directory).toLowerCase() !== path.toLowerCase()) {
      throw new Error("OWNER_STATE_LOCATION_UNVERIFIED");
    }
  }
  assertPrivateState();
  readJson(bindingPath, bindingSchema);
  const mission = readJson(missionPath, missionSchema);
  if (mission.missionId !== request.missionId) {
    throw new Error("OWNER_MISSION_BINDING_MISMATCH");
  }
  return {
    missionId: mission.missionId,
    projectItemId: mission.projectItemId,
    requestHash: requestHash(mission),
  };
};

interface ProcessResult {
  status: number | null;
  stderr: string;
  stdout: string;
}

export interface OwnerControllerDependencies {
  assertCheckout: () => void;
  assertEnrolledMission: (request: OwnerRequest) => EnrolledMission | null;
  platform: string;
  run: (invocation: ReturnType<typeof ownerWorkerInvocation>) => ProcessResult;
}

const dependencies: OwnerControllerDependencies = {
  assertCheckout,
  assertEnrolledMission,
  platform: process.platform,
  run: ({ script, args }) => {
    const result = spawnSync(
      OWNER_NODE,
      [join(repositoryRoot, "scripts", "autopilot", script), ...args],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        maxBuffer: 64 * 1024,
        shell: false,
        timeout: 65_000,
        windowsHide: true,
      }
    );
    return {
      status: result.status,
      stderr: result.stderr ?? "",
      stdout: result.stdout ?? "",
    };
  },
};

const assertSyncEvidence = (
  payload: Record<string, unknown>,
  enrolled: EnrolledMission
) => {
  const evidence =
    typeof payload.evidence === "string" ? payload.evidence.split("\n") : [];
  const missions = evidence.filter((line) => line.startsWith("mission="));
  const requests = evidence.filter((line) => line.startsWith("request="));
  if (
    payload.projectItemId !== enrolled.projectItemId ||
    missions.length !== 1 ||
    missions[0] !== `mission=${enrolled.missionId}` ||
    requests.length !== 1 ||
    requests[0] !== `request=${enrolled.requestHash}`
  ) {
    throw new Error("OWNER_WORKER_SYNC_EVIDENCE_MISMATCH");
  }
};

const bindWorkerSummary = (
  payload: Record<string, unknown>,
  summary: ReturnType<typeof ownerSummarySchema.parse>,
  request: OwnerRequest,
  enrolled: EnrolledMission | null
) => {
  if (!enrolled) {
    return summary;
  }
  if (
    summary.requestHash !== undefined &&
    summary.requestHash !== enrolled.requestHash
  ) {
    throw new Error("OWNER_WORKER_REQUEST_HASH_MISMATCH");
  }
  if (request.operation === "sync") {
    assertSyncEvidence(payload, enrolled);
  } else if (
    summary.missionId !== enrolled.missionId ||
    (request.operation !== "plan" &&
      summary.requestHash !== enrolled.requestHash)
  ) {
    throw new Error("OWNER_WORKER_MISSION_EVIDENCE_MISSING");
  }
  return {
    ...summary,
    missionId: enrolled.missionId,
    requestHash: enrolled.requestHash,
  };
};

const readWorkerReceipt = (
  result: ProcessResult,
  request: OwnerRequest,
  enrolled: EnrolledMission | null
): OwnerResult => {
  const payload = JSON.parse(result.stdout.trim() || result.stderr.trim());
  const summary = ownerSummarySchema.parse(payload);
  if (
    summary.missionId &&
    (!("missionId" in request) || summary.missionId !== request.missionId)
  ) {
    throw new Error("OWNER_MISSION_BINDING_MISMATCH");
  }
  if (
    summary.error ||
    (result.status !== 0 && request.operation !== "doctor")
  ) {
    return {
      ...blockedOwnerResult(
        request,
        summary.error ?? "OWNER_WORKER_FAILED_RECONCILE"
      ),
      summary,
    };
  }
  if (
    request.operation === "doctor" &&
    result.status !== 0 &&
    result.status !== 2
  ) {
    return blockedOwnerResult(request, "CODEX_OWNER_RUNTIME_UNVERIFIED");
  }
  const observed = ownerResultSchema.safeParse({
    ...blockedOwnerResult(
      request,
      request.operation === "doctor"
        ? "CODEX_ENVIRONMENT_UNVERIFIED"
        : "OWNER_WORKER_RECEIPT_OBSERVED"
    ),
    status: "observed",
    summary: bindWorkerSummary(payload, summary, request, enrolled),
  });
  if (!observed.success) {
    throw new Error("OWNER_WORKER_EVIDENCE_INCOMPLETE_RECONCILE");
  }
  return observed.data;
};

export const runOwnerController = (
  input: unknown,
  deps: OwnerControllerDependencies = dependencies
): OwnerResult => {
  const request = ownerRequestSchema.parse(input);
  let workerStarted = false;
  try {
    if (deps.platform !== "win32") {
      throw new Error("WINDOWS_OWNER_EXECUTOR_REQUIRED");
    }
    deps.assertCheckout();
    const enrolled = deps.assertEnrolledMission(request);
    if (
      request.operation !== "doctor" &&
      (!enrolled || enrolled.missionId !== request.missionId)
    ) {
      throw new Error("OWNER_MISSION_BINDING_MISMATCH");
    }
    workerStarted = true;
    return readWorkerReceipt(
      deps.run(ownerWorkerInvocation(request)),
      request,
      enrolled
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const fallback = workerStarted
      ? "OWNER_WORKER_OUTCOME_UNKNOWN_RECONCILE"
      : "OWNER_ENVIRONMENT_OR_MISSION_BINDING_INVALID";
    return blockedOwnerResult(request, SAFE_ERROR.test(code) ? code : fallback);
  }
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        mission: { type: "string" },
        operation: { type: "string" },
        pr: { type: "string" },
      },
      strict: true,
    });
    if (positionals.length !== 0) {
      throw new Error("OWNER_CONTROLLER_ARGUMENTS_REJECTED");
    }
    const request = ownerRequestSchema.parse({
      operation: values.operation,
      ...(values.mission ? { missionId: values.mission } : {}),
      ...(values.pr ? { pullRequest: Number(values.pr) } : {}),
    });
    const result = runOwnerController(request);
    process.stdout.write(`${RESULT_MARKER + JSON.stringify(result)}\n`);
    process.exitCode = result.status === "blocked" ? 1 : 0;
  } catch {
    process.stderr.write("OWNER_CONTROLLER_ARGUMENTS_REJECTED\n");
    process.exitCode = 1;
  }
}
