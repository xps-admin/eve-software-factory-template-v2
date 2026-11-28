import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OwnerRequest,
  OwnerResult,
} from "../../scripts/autopilot/desktop-contract.js";

const mocks = vi.hoisted(() => ({
  attest: vi.fn(),
  call: vi.fn(),
  select: vi.fn(),
  sleep: vi.fn(),
}));
vi.mock("../../agent/lib/autopilot/owner-steps.js", () => ({
  ownerAttest: mocks.attest,
  ownerCall: mocks.call,
  selectOwnerLane: mocks.select,
}));
vi.mock("eve/workflow", () => ({
  getWorkflowMetadata: () => ({ workflowRunId: "actual-workflow-run" }),
  sleep: mocks.sleep,
}));

import runImplementer from "../../agent/tools/run_implementer.js";
import { MAX_OBSERVATIONS } from "../../scripts/autopilot/completion-limits.js";
import { CALLERS } from "../helpers.js";

const missionId = "eve-issue-21-1234567890abcdef";
const sha = "a".repeat(40);
const stage = {
  baseSha: sha,
  branch: `factory/${missionId}`,
  createdAt: "2026-11-25T12:00:00.000Z",
  diffSha256: "d".repeat(64),
  environmentId: "env_test_12345678",
  executorSha: sha,
  headSha: "b".repeat(40),
  missionId,
  repository: "xps-admin/eve-software-factory-template",
  requestHash: "c".repeat(64),
  taskId: "task_test_12345678",
  treeSha: "f".repeat(40),
};
const summary = {
  baseSha: sha,
  deadline: "2026-11-25T13:00:00.000Z",
  executorSha: sha,
  issueNumber: 21,
};
const observed = (
  operation: OwnerResult["operation"],
  completion: object
): OwnerResult => ({
  missionId,
  operation,
  schemaVersion: 1,
  status: "observed",
  summary: {
    completion: { ...summary, ...completion } as NonNullable<
      OwnerResult["summary"]
    >["completion"],
    missionId,
    requestHash: "c".repeat(64),
  },
});
const defaultCall = async (request: OwnerRequest): Promise<OwnerResult> => {
  if (request.operation === "enroll" || request.operation === "brief") {
    return observed(request.operation, {
      acceptance: ["The example is accurate."],
      objective: "Document the exact verified example.",
      phase: "enrolled",
      scopePaths: ["docs/"],
    });
  }
  if (request.operation === "observe") {
    return observed("observe", { cloudStatus: "ready", phase: "cloud" });
  }
  if (request.operation === "stage" || request.operation === "reconcile") {
    return observed(request.operation, { phase: "staged", stage });
  }
  if (request.operation === "verify") {
    return observed("verify", {
      ciCheckId: 4001,
      ciStatus: "passed",
      phase: "validated",
      reviewRecorded: false,
      stage,
    });
  }
  if (request.operation === "publish") {
    return observed("publish", {
      phase: "published",
      publication: { number: 22 },
      stage,
      verdict: "approve",
    });
  }
  if (request.operation === "settle") {
    return observed("settle", {
      boardStatus: "Review",
      leaseReleased: true,
      phase: "settled",
    });
  }
  return {
    missionId,
    operation: request.operation,
    schemaVersion: 1,
    status: "observed",
  };
};
const setup = () => {
  mocks.call.mockImplementation(defaultCall);
  mocks.select.mockResolvedValue({ issueNumber: 21, revision: sha });
  mocks.sleep.mockResolvedValue(undefined);
  mocks.attest.mockResolvedValue(
    observed("attest", { phase: "reviewed", stage, verdict: "approve" })
  );
  const report = {
    blocking_findings: [],
    childSessionId: "model-forged-id",
    criteria_results: [
      {
        criterion: "The example is accurate.",
        evidence: "Read actual pinned source and check.",
        pass: true,
      },
    ],
    suggestions: [],
    summary: "Read the actual artifact.",
    verdict: "approve",
  };
  const send = vi.fn(async (_message: string) => ({
    result: async () => ({ data: report, status: "completed" }),
  }));
  const agent = vi.fn(() => ({ send }));
  const context = {
    agent,
    callId: "actual-tool-call",
    session: {
      auth: { current: CALLERS.trusted },
      id: "actual-parent-session",
    },
  };
  const tool = runImplementer as unknown as {
    execute: (input: unknown, ctx: unknown) => Promise<unknown>;
  };
  return {
    agent,
    context,
    report,
    run: () =>
      tool.execute({ message: "Task data", ownerIssueNumber: 21 }, context),
    send,
  };
};
afterEach(() => {
  vi.resetAllMocks();
});
describe("existing durable owner workflow", () => {
  it("orders one submit, actual CI, actual independent reviewer, internal attestation and draft settlement", async () => {
    const item = setup();
    await item.run();
    expect(mocks.call.mock.calls.map(([request]) => request.operation)).toEqual(
      ["enroll", "submit", "observe", "stage", "verify", "publish", "settle"]
    );
    expect(item.agent).toHaveBeenCalledExactlyOnceWith("reviewer");
    expect(item.send.mock.calls[0][0]).toContain(stage.headSha);
    expect(mocks.attest).toHaveBeenCalledWith(
      stage,
      ["The example is accurate."],
      item.report,
      {
        ciCheckId: 4001,
        deploymentRevision: sha,
        parentSessionId: "actual-parent-session",
        toolCallId: "actual-tool-call",
        workflowRunId: "actual-workflow-run",
      },
      CALLERS.trusted
    );
    expect(JSON.stringify(mocks.attest.mock.calls[0][3])).not.toContain(
      "model-forged-id"
    );
  });
  it("reconciles an uncertain submit without issuing another submission", async () => {
    const item = setup();
    mocks.call.mockImplementation(async (request) =>
      request.operation === "submit" || request.operation === "reconcile"
        ? {
            code: "SUBMISSION_OUTCOME_UNKNOWN",
            missionId,
            operation: request.operation,
            schemaVersion: 1,
            status: "blocked",
          }
        : defaultCall(request)
    );
    await item.run();
    expect(
      mocks.call.mock.calls.filter(
        ([request]) => request.operation === "submit"
      )
    ).toHaveLength(1);
    expect(
      mocks.call.mock.calls.filter(
        ([request]) => request.operation === "reconcile"
      )
    ).toHaveLength(6);
    expect(item.agent).not.toHaveBeenCalled();
  });
  it("bounds pending Cloud observations and preserves the unresolved task", async () => {
    const item = setup();
    mocks.call.mockImplementation(async (request) =>
      request.operation === "observe"
        ? observed("observe", { cloudStatus: "pending", phase: "cloud" })
        : defaultCall(request)
    );
    expect(await item.run()).toMatchObject({
      code: "CLOUD_TASK_NOT_READY_AT_OBSERVATION_BOUND_LEASE_RETAINED",
    });
    expect(
      mocks.call.mock.calls.filter(
        ([request]) => request.operation === "observe"
      )
    ).toHaveLength(MAX_OBSERVATIONS + 1);
    expect(item.agent).not.toHaveBeenCalled();
  });
  it("does not review or publish while the real staged check is missing", async () => {
    const item = setup();
    mocks.call.mockImplementation(async (request) =>
      request.operation === "verify"
        ? observed("verify", {
            ciStatus: "pending",
            phase: "validated",
            reviewRecorded: false,
            stage,
          })
        : defaultCall(request)
    );
    expect(await item.run()).toMatchObject({
      code: "EXACT_HEAD_FACTORY_VALIDATION_REQUIRED",
    });
    expect(item.agent).not.toHaveBeenCalled();
    expect(
      mocks.call.mock.calls.some(([request]) => request.operation === "publish")
    ).toBe(false);
  });
  it("reuses an already-bound review receipt when resuming publication", async () => {
    const item = setup();
    mocks.call.mockImplementation(async (request) =>
      request.operation === "verify"
        ? observed("verify", {
            ciCheckId: 4001,
            ciStatus: "passed",
            phase: "validated",
            reviewRecorded: true,
            stage,
            verdict: "approve",
          })
        : defaultCall(request)
    );
    await item.run();
    expect(item.agent).not.toHaveBeenCalled();
    expect(mocks.attest).not.toHaveBeenCalled();
    expect(
      mocks.call.mock.calls.filter(
        ([request]) => request.operation === "publish"
      )
    ).toHaveLength(1);
  });
  it("stops before review if the enrollment belongs to a different deployed revision", async () => {
    const item = setup();
    mocks.select.mockResolvedValue({
      issueNumber: 21,
      revision: "f".repeat(40),
    });
    expect(await item.run()).toMatchObject({
      code: "OWNER_ENROLLMENT_OR_REVISION_MISMATCH",
    });
    expect(mocks.call).toHaveBeenCalledOnce();
    expect(item.agent).not.toHaveBeenCalled();
  });
});
