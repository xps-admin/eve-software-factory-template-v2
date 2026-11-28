import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  type BoardStatus,
  bindingSchema,
  ledgerUrl,
  missionSchema,
  receiptSchema,
  requestHash,
  reviewState,
  WORK_REPOSITORY,
} from "./contract.ts";
import { readItem, readPullRequestEvidence, syncFields } from "./github.ts";
import { externalPath, readJson, run } from "./io.ts";

const NUMBER = /^[1-9][0-9]{0,9}$/;
const SAFE_ERROR = /^[A-Z0-9_]+$/;

try {
  const { values } = parseArgs({
    options: {
      binding: { type: "string" },
      mission: { type: "string" },
      pr: { type: "string" },
      state: { type: "string" },
      write: { default: false, type: "boolean" },
    },
    strict: true,
  });
  if (!(values.binding && values.mission && values.state)) {
    throw new Error("BINDING_MISSION_STATE_REQUIRED");
  }
  const binding = readJson(externalPath(values.binding), bindingSchema);
  const mission = readJson(values.mission, missionSchema);
  if (mission.ledgerRepository === WORK_REPOSITORY) {
    throw new Error("CANONICAL_MISSION_REQUIRES_COMPLETION_SETTLEMENT");
  }
  const state = externalPath(values.state, true);
  const receipt = readJson(
    join(state, `${mission.missionId}.json`),
    receiptSchema
  );
  if (
    receipt.requestHash !== requestHash(mission) ||
    receipt.requestHash !== requestHash(receipt.mission) ||
    receipt.environmentId !== binding.environmentId ||
    receipt.executorSha !== binding.executorSha ||
    run("git", ["rev-parse", "HEAD"]) !== binding.executorSha ||
    run("git", ["status", "--porcelain", "--", "scripts/autopilot"]) !== ""
  ) {
    throw new Error("RECEIPT_OR_EXECUTOR_BINDING_MISMATCH");
  }
  if (
    receipt.taskId &&
    receipt.taskUrl !== `https://chatgpt.com/codex/tasks/${receipt.taskId}`
  ) {
    throw new Error("TASK_RECEIPT_INVALID");
  }
  let status: BoardStatus = "Blocked";
  let reason = receipt.reason ?? "Submission has no confirmed task receipt.";
  let prUrl = "";
  let head = "";
  if (receipt.phase === "submitted" && receipt.taskId) {
    status =
      Date.parse(mission.deadline) > Date.now() ? "In progress" : "Blocked";
    reason =
      status === "In progress"
        ? "Cloud submission recorded; completion and review are not yet established."
        : "Deadline elapsed; inspect the remote task. No automatic cancellation occurred.";
  }
  if (values.pr) {
    if (
      !NUMBER.test(values.pr) ||
      receipt.phase !== "submitted" ||
      !receipt.taskId
    ) {
      throw new Error("CONFIRMED_TASK_AND_VALID_PR_REQUIRED");
    }
    const observed = readPullRequestEvidence(Number(values.pr));
    ({ status, reason } = reviewState(
      mission,
      binding,
      observed.pr,
      observed.checks,
      observed.reviews
    ));
    prUrl = observed.pr.html_url;
    head = observed.pr.head.sha;
  }
  const evidence = [
    `mission=${mission.missionId}`,
    `request=${receipt.requestHash}`,
    `ledger=${ledgerUrl(mission)}`,
    `phase=${receipt.phase}`,
    receipt.taskUrl ? `task=${receipt.taskUrl}` : "",
    prUrl ? `pr=${prUrl}` : "",
    head ? `head=${head}` : "",
    receipt.diffSha256 ? `diffSha256=${receipt.diffSha256}` : "",
    `reason=${reason}`,
  ]
    .filter(Boolean)
    .join("\n");
  const current = readItem(mission);
  const unchanged =
    current.status?.name === status && current.evidence?.text === evidence;
  if (values.write && !unchanged) {
    syncFields(mission, status, evidence);
  }
  process.stdout.write(
    `${JSON.stringify(
      {
        confirmed: values.write,
        evidence,
        leaseReleased: false,
        mode: values.write ? "write" : "plan",
        projectItemId: mission.projectItemId,
        status,
        unchanged,
      },
      null,
      2
    )}\n`
  );
} catch (error) {
  const code =
    error instanceof Error && SAFE_ERROR.test(error.message)
      ? error.message
      : "INVALID_INPUT_OR_PROVIDER_RESPONSE";
  process.stderr.write(`${JSON.stringify({ error: code, ok: false })}\n`);
  process.exitCode = 1;
}
