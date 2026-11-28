import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertFresh,
  assertReplay,
  type Binding,
  bindingSchema,
  branchFor,
  type Check,
  CODEX_VERSION,
  cloudArguments,
  ledgerUrl,
  type Mission,
  missionSchema,
  type PullRequest,
  REQUIRED_CHECKS,
  type Receipt,
  type Review,
  requestHash,
  reviewState,
  submittedTask,
  WORK_REPOSITORY,
} from "./contract.ts";
import { assertCloudArgs, atomicJson, exclusiveJson, isWithin } from "./io.ts";

const now = Date.parse("2026-11-25T17:00:00Z");
const binding: Binding = {
  allowCloudExecution: true,
  codexVersion: CODEX_VERSION,
  environmentId: "env_test_only_never_dispatch",
  evidenceUrl: "https://chatgpt.com/codex/environments/test-only",
  executorSha: "2".repeat(40),
  guardianLogins: ["independent-guardian"],
  repository: WORK_REPOSITORY,
  schemaVersion: 1,
  verifiedAt: "2026-11-25T16:00:00Z",
  verifiedBy: "xps-admin",
};
const mission: Mission = {
  acceptance: ["No remote command is invoked by these tests."],
  baseBranch: "main",
  baseSha: "1".repeat(40),
  deadline: "2026-11-25T18:00:00Z",
  ledgerIssue: 4,
  missionId: "test-mission-001",
  objective: "Exercise offline executor contracts without a live task.",
  projectItemId: "PVTI_test_only_never_dispatch",
  repository: WORK_REPOSITORY,
  schemaVersion: 1,
};
const receipt: Receipt = {
  createdAt: "2026-11-25T17:00:00Z",
  environmentId: binding.environmentId,
  executorSha: binding.executorSha,
  mission,
  phase: "submitted",
  requestHash: requestHash(mission),
  schemaVersion: 1,
  taskId: "task_test_only",
  taskUrl: "https://chatgpt.com/codex/tasks/task_test_only",
  updatedAt: "2026-11-25T17:00:00Z",
};
const pr: PullRequest = {
  base: { ref: "main", repo: { full_name: WORK_REPOSITORY } },
  body: `EVE-MISSION:${mission.missionId}\nLedger: ${ledgerUrl(mission)}`,
  draft: false,
  head: {
    ref: branchFor(mission),
    repo: { full_name: WORK_REPOSITORY },
    sha: "3".repeat(40),
  },
  html_url: `https://github.com/${WORK_REPOSITORY}/pull/1`,
  merged: true,
  number: 1,
  state: "closed",
  user: { login: "executor-author" },
};
const checks: Check[] = REQUIRED_CHECKS.map((name) => ({
  app: { slug: "github-actions" },
  conclusion: "success",
  head_sha: pr.head.sha,
  name,
  status: "completed",
}));
const approved: Review = {
  commit_id: pr.head.sha,
  state: "APPROVED",
  user: { login: "independent-guardian" },
};

test("unknown enrollment and extra binding controls cannot enable dispatch", () => {
  assert.equal(bindingSchema.safeParse({}).success, false);
  assert.equal(
    bindingSchema.safeParse({ ...binding, allowCloudExecution: false }).success,
    false
  );
  assert.equal(
    bindingSchema.safeParse({ ...binding, environmentId: "" }).success,
    false
  );
  assert.equal(
    bindingSchema.safeParse({ ...binding, bypassPolicy: true }).success,
    false
  );
  assert.equal(
    bindingSchema.safeParse({
      ...binding,
      evidenceUrl: "https://chatgpt.com.evil.test/codex/a",
    }).success,
    false
  );
});

test("mission cannot change repository, branch or path-shaped identity", () => {
  assert.equal(missionSchema.safeParse(mission).success, true);
  assert.equal(
    missionSchema.safeParse({ ...mission, repository: "other/repo" }).success,
    false
  );
  assert.equal(
    missionSchema.safeParse({ ...mission, baseBranch: "--config" }).success,
    false
  );
  assert.equal(
    missionSchema.safeParse({ ...mission, missionId: "../escape" }).success,
    false
  );
});

test("stale enrollment and elapsed or excessively long deadlines block dispatch", () => {
  assert.doesNotThrow(() => assertFresh(binding, mission, now));
  assert.throws(() =>
    assertFresh(
      { ...binding, verifiedAt: "2026-11-01T00:00:00Z" },
      mission,
      now
    )
  );
  assert.throws(() =>
    assertFresh(
      { ...binding, verifiedAt: "2026-11-26T00:00:00Z" },
      mission,
      now
    )
  );
  assert.throws(() =>
    assertFresh(binding, { ...mission, deadline: "2026-11-25T16:00:00Z" }, now)
  );
  assert.throws(() =>
    assertFresh(binding, { ...mission, deadline: "2026-11-30T16:00:00Z" }, now)
  );
});

test("submission uses one cloud attempt with the entire objective in one argument", () => {
  const input = {
    ...mission,
    objective: 'Test shell-shaped text: $(whoami); "quoted" & more.',
  };
  const args = cloudArguments(binding, input);
  assert.equal(args.length, 9);
  assert.deepEqual(args.slice(0, 8), [
    "cloud",
    "exec",
    "--env",
    binding.environmentId,
    "--branch",
    "main",
    "--attempts",
    "1",
  ]);
  assert.ok(args[8].includes(input.objective));
  assert.doesNotThrow(() => assertCloudArgs(args));
  assert.throws(() => assertCloudArgs(["exec", "do something"]));
  assert.throws(() =>
    assertCloudArgs([...args, "--dangerously-bypass-approvals-and-sandbox"])
  );
  assert.throws(() => assertCloudArgs(["cloud", "apply", "task_test_only"]));
});

test("identical mission is a receipt replay and changed input cannot reuse its identity", () => {
  assert.doesNotThrow(() => assertReplay(receipt, mission));
  assert.throws(() =>
    assertReplay(receipt, {
      ...mission,
      objective: `${mission.objective} Changed.`,
    })
  );
  assert.throws(() =>
    assertReplay(
      { ...receipt, mission: { ...mission, ledgerIssue: 999 } },
      mission
    )
  );
});

test("uncertain submission remains blocked instead of being retried", () => {
  assert.throws(() => assertReplay({ ...receipt, taskId: undefined }, mission));
  assert.throws(() =>
    submittedTask("Network timeout; no recognized task URL.")
  );
  assert.throws(() =>
    submittedTask("https://evil.test/codex/tasks/task_test_only")
  );
  assert.deepEqual(
    submittedTask("Created https://chatgpt.com/codex/tasks/task_test_only"),
    {
      taskId: "task_test_only",
      taskUrl: "https://chatgpt.com/codex/tasks/task_test_only",
    }
  );
});

test("durable intent lock prevents a second writer", () => {
  const directory = mkdtempSync(join(tmpdir(), "eve-executor-test-"));
  try {
    const path = join(directory, "lease.json");
    exclusiveJson(path, { missionId: mission.missionId });
    assert.throws(() => exclusiveJson(path, { missionId: "second-mission" }));
    const receiptFile = join(directory, "receipt.json");
    atomicJson(receiptFile, { phase: "submission-pending" });
    atomicJson(receiptFile, { phase: "submitted" });
    assert.equal(
      JSON.parse(readFileSync(receiptFile, "utf8")).phase,
      "submitted"
    );
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("checkout containment test rejects sibling-prefix confusion", () => {
  assert.equal(isWithin("/repo", "/repo/scripts"), true);
  assert.equal(isWithin("/repo", "/repo-other/state"), false);
});

test("PR from another repository or mission cannot update the ledger", () => {
  assert.throws(() =>
    reviewState(
      mission,
      binding,
      {
        ...pr,
        head: { ...pr.head, repo: { full_name: "attacker/repo" } },
      },
      checks,
      [approved]
    )
  );
  assert.throws(() =>
    reviewState(mission, binding, { ...pr, body: `${pr.body}0` }, checks, [
      approved,
    ])
  );
  assert.throws(() =>
    reviewState(
      mission,
      binding,
      {
        ...pr,
        body: `EVE-MISSION:${mission.missionId}0\nLedger: ${ledgerUrl(mission)}`,
      },
      checks,
      [approved]
    )
  );
});

test("missing, foreign-app, stale-head and failed CI each block Done", () => {
  assert.equal(
    reviewState(mission, binding, pr, checks.slice(1), [approved]).status,
    "Blocked"
  );
  assert.equal(
    reviewState(
      mission,
      binding,
      pr,
      checks.map((check) => ({
        ...check,
        app: { slug: "untrusted-app" },
      })),
      [approved]
    ).status,
    "Blocked"
  );
  assert.equal(
    reviewState(
      mission,
      binding,
      pr,
      checks.map((check) => ({
        ...check,
        head_sha: "4".repeat(40),
      })),
      [approved]
    ).status,
    "Blocked"
  );
  assert.equal(
    reviewState(
      mission,
      binding,
      pr,
      checks.map((check) => ({
        ...check,
        conclusion: "failure",
      })),
      [approved]
    ).status,
    "Blocked"
  );
});

test("passing unmerged draft remains in Review", () => {
  assert.equal(
    reviewState(
      mission,
      binding,
      { ...pr, draft: true, merged: false, state: "open" },
      checks,
      []
    ).status,
    "Review"
  );
});

test("self-review, stale review and dismissed approval cannot certify Done", () => {
  assert.equal(
    reviewState(
      mission,
      { ...binding, guardianLogins: [pr.user.login] },
      pr,
      checks,
      [
        {
          ...approved,
          user: { login: pr.user.login },
        },
      ]
    ).status,
    "Blocked"
  );
  assert.equal(
    reviewState(mission, binding, pr, checks, [
      { ...approved, commit_id: "4".repeat(40) },
    ]).status,
    "Blocked"
  );
  assert.equal(
    reviewState(mission, binding, pr, checks, [
      approved,
      { ...approved, state: "DISMISSED" },
    ]).status,
    "Blocked"
  );
});

test("Done requires merged exact-head CI and independent configured review", () => {
  assert.equal(
    reviewState(mission, binding, pr, checks, [approved]).status,
    "Done"
  );
  assert.equal(
    reviewState(mission, binding, { ...pr, merged: false }, checks, [approved])
      .status,
    "Blocked"
  );
});

test("an outstanding authorized Guardian veto blocks Done despite another approval", () => {
  const veto: Review = {
    commit_id: pr.head.sha,
    state: "CHANGES_REQUESTED",
    user: { login: "second-guardian" },
  };
  const authorized = {
    ...binding,
    guardianLogins: [...binding.guardianLogins, "second-guardian"],
  };
  assert.equal(
    reviewState(mission, authorized, pr, checks, [approved, veto]).status,
    "Blocked"
  );
  assert.equal(
    reviewState(mission, authorized, pr, checks, [
      approved,
      veto,
      { ...veto, state: "DISMISSED" },
    ]).status,
    "Done"
  );
});

test("ambiguous Cloud task URLs require reconciliation", () => {
  assert.throws(() =>
    submittedTask(
      "https://chatgpt.com/codex/tasks/task_one_test https://chatgpt.com/codex/tasks/task_two_test"
    )
  );
});
