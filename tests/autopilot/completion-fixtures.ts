import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import type { CompletionContext } from "../../scripts/autopilot/completion-state.js";
import {
  bindingSchema,
  branchFor,
  missionSchema,
  receiptSchema,
  requestHash,
  WORK_REPOSITORY,
} from "../../scripts/autopilot/contract.js";
import { gitBlobHash } from "../../scripts/autopilot/index-stage.js";
import { exclusiveJson } from "../../scripts/autopilot/io.js";
import { gitCommitHash } from "../../scripts/autopilot/stage.js";
export const now = Date.parse("2026-11-25T12:00:00.000Z");
export const protection = {
  allow_deletions: { enabled: false },
  allow_force_pushes: { enabled: false },
  enforce_admins: { enabled: true },
  required_conversation_resolution: { enabled: true },
  required_pull_request_reviews: {
    dismiss_stale_reviews: true,
    require_last_push_approval: true,
    required_approving_review_count: 1,
  },
  required_status_checks: {
    checks: [{ app_id: 15_368, context: "Factory validation" }],
    strict: true,
  },
};
const createControl = (base: string) => ({
  applyBeforeFailure: false,
  base,
  ci: "success",
  ciApp: 15_368,
  ciHead: "",
  ciPresent: true,
  cloud: "ready",
  failKey: "",
  owner: "xps-admin",
  protected: true,
});
export const fixture = (
  overrides: Partial<ReturnType<typeof createControl>> = {}
) => {
  const state = mkdtempSync(join(tmpdir(), "eve-completion-test-"));
  const binding = bindingSchema.parse({
    allowCloudExecution: true,
    codexVersion: "0.167.0",
    environmentId: "env_test_12345678",
    evidenceUrl:
      "https://chatgpt.com/codex/settings/environments/env_test_12345678",
    executorSha: "e".repeat(40),
    guardianLogins: ["guardian-one"],
    repository: WORK_REPOSITORY,
    schemaVersion: 1,
    verifiedAt: "2026-11-25T11:00:00.000Z",
    verifiedBy: "xps-admin",
  });
  const mission = missionSchema.parse({
    acceptance: ["The documented example is accurate."],
    baseBranch: "main",
    baseSha: "a".repeat(40),
    deadline: "2026-11-25T13:00:00.000Z",
    issueBodyHash: "a".repeat(64),
    issueUpdatedAt: "2026-11-25T11:00:00.000Z",
    ledgerIssue: 21,
    ledgerRepository: WORK_REPOSITORY,
    missionId: "eve-issue-21-1234567890abcdef",
    objective: "Document the verified factory example clearly.",
    projectItemId: "PVTI_test_123456789012345",
    repository: WORK_REPOSITORY,
    schemaVersion: 1,
    scopePaths: ["docs/"],
  });
  const receipt = receiptSchema.parse({
    createdAt: "2026-11-25T12:00:00.000Z",
    environmentId: binding.environmentId,
    executorSha: binding.executorSha,
    mission,
    phase: "submitted",
    requestHash: requestHash(mission),
    schemaVersion: 1,
    taskId: "task_test_12345678",
    taskUrl: "https://chatgpt.com/codex/tasks/task_test_12345678",
    updatedAt: "2026-11-25T12:00:00.000Z",
  });
  exclusiveJson(join(state, "active-lease.json"), {
    acquiredAt: receipt.createdAt,
    missionId: mission.missionId,
    requestHash: receipt.requestHash,
  });
  const objects = new Map<string, unknown>();
  const pulls: unknown[] = [];
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const control = { ...createControl(mission.baseSha), ...overrides };
  const prefix = `repos/${WORK_REPOSITORY}`;
  const refPath = `${prefix}/git/ref/heads/${encodeURIComponent(branchFor(mission))}`;
  const checks = () => ({
    check_runs: control.ciPresent
      ? [
          {
            app: { id: control.ciApp, slug: "github-actions" },
            conclusion: control.ci === "pending" ? null : control.ci,
            head_sha:
              control.ciHead ||
              (objects.get(refPath) as { object: { sha: string } } | undefined)
                ?.object.sha,
            id: 4001,
            name: "Factory validation",
            status: control.ci === "pending" ? "in_progress" : "completed",
          },
        ]
      : [],
    total_count: control.ciPresent ? 1 : 0,
  });
  const get = vi.fn((path: string) => {
    if (path === "user") {
      return { id: 272_631_204, login: control.owner };
    }
    if (path.endsWith("/branches/main/protection")) {
      return control.protected ? protection : {};
    }
    if (path.endsWith("/commits/main")) {
      return { sha: control.base };
    }
    if (path.includes("/check-runs?")) {
      return checks();
    }
    if (path.includes("/pulls?")) {
      return pulls.map((value) => ({
        number: (value as { number: number }).number,
      }));
    }
    if (path.endsWith("/pulls/22")) {
      return pulls[0];
    }
    return objects.get(path) ?? null;
  });
  const post = vi.fn((path: string, input: object) => {
    const body = input as Record<string, unknown>;
    writes.push({ body, path });
    const key = path.split("/").at(-1) ?? "";
    if (key === control.failKey && !control.applyBeforeFailure) {
      throw new Error("GITHUB_WRITE_OUTCOME_UNKNOWN");
    }
    let result: unknown;
    if (key === "blobs") {
      const sha = gitBlobHash(Buffer.from(body.content as string, "base64"));
      result = { sha };
      objects.set(`${path}/${sha}`, result);
    } else if (key === "trees") {
      result = { sha: "c".repeat(40) };
      objects.set(`${path}/${"c".repeat(40)}`, result);
    } else if (key === "commits") {
      const sha = gitCommitHash(
        body.tree as string,
        (body.parents as string[])[0],
        272_631_204,
        (body.author as { date: string }).date,
        (body.message as string).replace(/\n$/, "")
      );
      result = { sha };
      objects.set(`${path}/${sha}`, result);
    } else if (key === "refs") {
      result = { object: { sha: body.sha, type: "commit" }, ref: body.ref };
      objects.set(refPath, result);
    } else if (key === "pulls") {
      const head = (objects.get(refPath) as { object: { sha: string } }).object
        .sha;
      result = {
        base: { ref: "main", repo: { full_name: WORK_REPOSITORY } },
        body: body.body,
        draft: true,
        head: {
          ref: branchFor(mission),
          repo: { full_name: WORK_REPOSITORY },
          sha: head,
        },
        html_url: `https://github.com/${WORK_REPOSITORY}/pull/22`,
        merged: false,
        number: 22,
        state: "open",
        user: { login: "xps-admin" },
      };
      pulls.push(result);
    } else {
      throw new Error("UNEXPECTED_TEST_WRITE");
    }
    if (key === control.failKey) {
      throw new Error("GITHUB_WRITE_OUTCOME_UNKNOWN");
    }
    return result;
  });
  const bytes = Buffer.from("Safe documented example.\n");
  const context: CompletionContext = {
    api: { get, post },
    authorize: vi.fn(),
    binding,
    cloud: vi.fn((args) =>
      args[1] === "list"
        ? JSON.stringify({
            tasks: [
              {
                attempt_total: 1,
                environment_id: binding.environmentId,
                id: receipt.taskId,
                is_review: false,
                status: control.cloud,
                url: receipt.taskUrl,
              },
            ],
          })
        : "diff --git a/docs/example.md b/docs/example.md\n"
    ),
    mission,
    now: () => now,
    prepare: vi.fn(() => ({
      baseTree: "b".repeat(40),
      changes: [
        {
          content: bytes.toString("base64"),
          path: "docs/example.md",
          sha: gitBlobHash(bytes),
        },
      ],
      treeSha: "c".repeat(40),
    })),
    receipt,
    state,
  };
  return {
    context,
    control,
    dispose: () => rmSync(state, { force: true, recursive: true }),
    get,
    objects,
    post,
    pulls,
    refPath,
    writes,
  };
};
