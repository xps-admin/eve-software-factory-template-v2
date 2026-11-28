// Foreman evaluator canary only. No worker dispatch, approval or automatic retry.
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MODEL = "google/gemini-decision-1";
export const RUN_ID = "SM-AUTOPILOT-20261127-gemini-decision-preview-01";
const STATE = "Synthetic canary: the sum of two and three is five.";
const QUESTIONS = {
  expected: {
    instructions:
      "Does the sample explicitly state that two plus three equals five?",
    type: "boolean",
  },
};

export async function runCanary({
  decide,
  claimDirectory,
  enabled,
  environment,
}) {
  if (enabled !== "1" || environment !== "preview") {
    throw new Error("PREVIEW_OPERATOR_ENABLE_REQUIRED");
  }
  if (
    typeof decide !== "function" ||
    typeof claimDirectory !== "string" ||
    !claimDirectory
  ) {
    throw new Error("EVALUATOR_OR_CLAIM_DIRECTORY_MISSING");
  }
  // Single-host guard; must use a durable operator-owned directory. Do not
  // substitute this for the controller's shared transactional job ledger.
  const claim = await open(
    resolve(claimDirectory, `${RUN_ID}.jsonl`),
    "ax",
    0o600
  );
  async function record(value) {
    await claim.writeFile(`${JSON.stringify(value)}\n`);
    await claim.sync();
  }
  try {
    await record({
      model: MODEL,
      runId: RUN_ID,
      state: "CLAIMED_NO_AUTOMATIC_RETRY",
    });
    try {
      const response = await decide({
        abortSignal: AbortSignal.timeout(10_000),
        maxRetries: 0,
        model: MODEL,
        questions: QUESTIONS,
        state: STATE,
      });
      const probability = response?.answers?.expected?.probability;
      if (
        typeof probability !== "number" ||
        !Number.isFinite(probability) ||
        probability < 0 ||
        probability > 1
      ) {
        throw new Error("INVALID_DECISION");
      }
      const receipt = {
        model: MODEL,
        probability,
        runId: RUN_ID,
        state: probability < 0.9 ? "EVALUATOR_REVIEW" : "EVALUATOR_PASS",
        workerDispatched: false,
      };
      await record(receipt);
      return receipt;
    } catch {
      // Provider errors can include sensitive diagnostics. Do not persist them.
      const receipt = {
        model: MODEL,
        runId: RUN_ID,
        state: "FAILED_OR_UNCERTAIN_NO_RETRY",
        workerDispatched: false,
      };
      await record(receipt);
      return receipt;
    }
  } finally {
    await claim.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const { FOREMAN_EVALUATOR_CANARY, VERCEL_ENV, FOREMAN_CANARY_CLAIM_DIR } =
      process.env;
    const receipt = await runCanary({
      claimDirectory: FOREMAN_CANARY_CLAIM_DIR,
      async decide(request) {
        const { experimental_decide } = await import("ai");
        return experimental_decide(request);
      },
      enabled: FOREMAN_EVALUATOR_CANARY,
      environment: VERCEL_ENV,
    });
    console.log(JSON.stringify(receipt));
    if (receipt.state !== "EVALUATOR_PASS") {
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(
      error?.code === "EEXIST"
        ? "ALREADY_CLAIMED_CHECK_RECEIPT"
        : "CANARY_NOT_COMPLETED_CHECK_RECEIPT"
    );
    process.exitCode = 1;
  }
}
