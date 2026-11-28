import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cloudObservation,
  createReviewAttestation,
  type Stage,
} from "../../scripts/autopilot/completion-contract.js";
import { statePath } from "../../scripts/autopilot/completion-state.js";
import {
  requestHash,
  WORK_REPOSITORY,
} from "../../scripts/autopilot/contract.js";
import {
  ownerRequestSchema,
  ownerReviewCommand,
} from "../../scripts/autopilot/desktop-contract.js";
import {
  attestReview,
  publishDraft,
  settleMission,
  verifyStage,
} from "../../scripts/autopilot/publication.js";
import { stageMission } from "../../scripts/autopilot/stage.js";
import { withStateLock } from "../../scripts/autopilot/state-lock.js";
import { fixture } from "./completion-fixtures.js";

const active: ReturnType<typeof fixture>[] = [];
const setup = () => {
  const item = fixture();
  active.push(item);
  return item;
};
afterEach(() => {
  for (const item of active.splice(0)) {
    item.dispose();
  }
});
const staged = (item: ReturnType<typeof fixture>): Stage => {
  for (let i = 0; i < 5; i += 1) {
    stageMission(item.context);
  }
  return JSON.parse(
    readFileSync(
      statePath(item.context.state, item.context.mission.missionId, "stage"),
      "utf8"
    )
  );
};
const review = (item: ReturnType<typeof fixture>, stage: Stage, pass = true) =>
  createReviewAttestation(
    stage,
    item.context.mission.acceptance,
    {
      blocking_findings: pass ? [] : ["Required criterion lacks evidence."],
      criteria_results: [
        {
          criterion: item.context.mission.acceptance[0],
          evidence: "Read the exact branch and passing check.",
          pass,
        },
      ],
      suggestions: [],
      summary: "The actual staged artifact was inspected.",
      verdict: pass ? "approve" : "request_changes",
    },
    {
      ciCheckId: 4001,
      deploymentRevision: item.context.binding.executorSha,
      parentSessionId: "session-test",
      toolCallId: "tool-test",
      workflowRunId: "workflow-test",
    }
  );
describe("bounded Cloud completion", () => {
  it("creates one exact artifact per invocation and replays without duplicate writes", () => {
    const item = setup();
    const stage = staged(item);
    expect(item.writes.map((write) => write.path.split("/").at(-1))).toEqual([
      "blobs",
      "trees",
      "commits",
      "refs",
    ]);
    expect(stageMission(item.context)).toMatchObject({
      completion: { phase: "staged", stage },
    });
    expect(item.post).toHaveBeenCalledTimes(4);
  });
  it.each(["blobs", "trees", "commits", "refs"])(
    "retains an unresolved %s intent without repeating POST",
    (key) => {
      const item = setup();
      item.control.failKey = key;
      const count = ["blobs", "trees", "commits", "refs"].indexOf(key);
      for (let i = 0; i < count; i += 1) {
        stageMission(item.context);
      }
      expect(() => stageMission(item.context)).toThrow(
        "GITHUB_WRITE_OUTCOME_UNKNOWN"
      );
      const before = item.post.mock.calls.length;
      expect(() => stageMission(item.context)).toThrow(
        "STAGE_WRITE_OUTCOME_UNKNOWN_RECONCILE"
      );
      expect(() => stageMission(item.context, true)).toThrow(
        "STAGE_WRITE_OUTCOME_UNKNOWN_RECONCILE"
      );
      expect(item.post).toHaveBeenCalledTimes(before);
    }
  );
  it.each(["blobs", "trees", "commits", "refs"])(
    "adopts confirmed %s after a lost response without repeating it",
    (key) => {
      const item = setup();
      item.control.failKey = key;
      item.control.applyBeforeFailure = true;
      const count = ["blobs", "trees", "commits", "refs"].indexOf(key);
      for (let i = 0; i < count; i += 1) {
        stageMission(item.context);
      }
      expect(() => stageMission(item.context)).toThrow();
      const before = item.post.mock.calls.length;
      expect(stageMission(item.context, true).completion).toBeDefined();
      expect(item.post).toHaveBeenCalledTimes(before);
      item.control.failKey = "";
      for (let i = 0; i < 5; i += 1) {
        stageMission(item.context);
      }
      expect(item.post).toHaveBeenCalledTimes(4);
    }
  );
  it.each(["base", "owner", "protection", "lease"])(
    "blocks %s drift before a Git write",
    (drift) => {
      const item = setup();
      if (drift === "base") {
        item.control.base = "f".repeat(40);
      }
      if (drift === "owner") {
        item.control.owner = "foreign";
      }
      if (drift === "protection") {
        item.control.protected = false;
      }
      if (drift === "lease") {
        writeFileSync(
          join(item.context.state, "active-lease.json"),
          JSON.stringify({
            acquiredAt: "2026-11-25T12:00:00.000Z",
            missionId: "foreign-mission",
            requestHash: "0".repeat(64),
          })
        );
      }
      expect(() => stageMission(item.context)).toThrow();
      expect(item.post).not.toHaveBeenCalled();
    }
  );
  it("blocks a changed immutable mission before provider writes", () => {
    const item = setup();
    item.context.mission = {
      ...item.context.mission,
      objective: "A changed objective with the same id.",
    };
    expect(() => stageMission(item.context)).toThrow("MISSION_ID_REUSED");
    expect(item.post).not.toHaveBeenCalled();
  });
  it.each(["pending", "applied", "error"])(
    "does not stage Cloud status %s",
    (status) => {
      const item = setup();
      item.control.cloud = status;
      expect(() => stageMission(item.context)).toThrow("CLOUD_PATCH_NOT_READY");
      expect(item.post).not.toHaveBeenCalled();
    }
  );
  it("requires the exact environment, single attempt and task in the documented list", () => {
    const item = setup();
    const {
      tasks: [task],
    } = JSON.parse(item.context.cloud(["cloud", "list"]));
    for (const invalid of [
      { ...task, environment_id: "foreign" },
      { ...task, attempt_total: 2 },
      { ...task, is_review: true },
      { ...task, url: "https://example.com" },
    ]) {
      expect(() =>
        cloudObservation(
          { tasks: [invalid] },
          item.context.receipt,
          item.context.binding
        )
      ).toThrow();
    }
    expect(() =>
      cloudObservation(
        { tasks: [task, task] },
        item.context.receipt,
        item.context.binding
      )
    ).toThrow();
  });
});
describe("independent review and draft publication", () => {
  it.each(["missing", "wrong-app", "wrong-head", "failure", "pending"])(
    "blocks approval when actual CI is %s",
    (state) => {
      const item = setup();
      const stage = staged(item);
      if (state === "missing") {
        item.control.ciPresent = false;
      }
      if (state === "wrong-app") {
        item.control.ciApp = 1;
      }
      if (state === "wrong-head") {
        item.control.ciHead = "f".repeat(40);
      }
      if (state === "failure" || state === "pending") {
        item.control.ci = state;
      }
      expect(verifyStage(item.context)).toHaveProperty("completion");
      expect(() => attestReview(item.context, review(item, stage))).toThrow(
        "STAGED_CI_REQUIRED"
      );
    }
  );
  it("rejects public attestation and arbitrary argv, while the internal command is bounded", () => {
    const item = setup();
    const stage = staged(item);
    const attestation = review(item, stage);
    const input = {
      attestation,
      missionId: stage.missionId,
      operation: "attest",
    };
    expect(ownerRequestSchema.safeParse(input).success).toBe(false);
    expect(ownerReviewCommand(input)).toContain("'--attestation'");
    expect(() => ownerReviewCommand({ ...input, command: "whoami" })).toThrow();
  });
  it("binds approval to exact criteria, source, actual CI and staged head", () => {
    const item = setup();
    const stage = staged(item);
    const attestation = review(item, stage);
    expect(() =>
      attestReview(item.context, { ...attestation, headSha: "f".repeat(40) })
    ).toThrow();
    expect(() =>
      attestReview(item.context, { ...attestation, criteriaCount: 2 })
    ).toThrow();
    expect(() =>
      attestReview(item.context, { ...attestation, ciCheckId: 9 })
    ).toThrow();
    expect(() =>
      attestReview(item.context, {
        ...attestation,
        deploymentRevision: "f".repeat(40),
      })
    ).toThrow();
    expect(() =>
      attestReview(item.context, { ...attestation, criteriaPassed: 0 })
    ).toThrow();
    attestReview(item.context, attestation);
    expect(() =>
      attestReview(item.context, {
        ...attestation,
        reportSha256: "0".repeat(64),
      })
    ).toThrow("ALREADY_RECORDED");
  });
  it("publishes exactly one draft and replay observes the same PR", () => {
    const item = setup();
    const stage = staged(item);
    attestReview(item.context, review(item, stage));
    const first = publishDraft(item.context);
    const second = publishDraft(item.context);
    expect(second).toEqual(first);
    const creates = item.writes.filter((write) =>
      write.path.endsWith("/pulls")
    );
    expect(creates).toHaveLength(1);
    expect(creates[0].body).toMatchObject({
      base: "main",
      draft: true,
      maintainer_can_modify: false,
    });
    expect(JSON.stringify(creates[0])).not.toContain("chatgpt.com");
  });
  it("does not repeat an uncertain PR creation when readback is absent", () => {
    const item = setup();
    const stage = staged(item);
    attestReview(item.context, review(item, stage));
    item.control.failKey = "pulls";
    expect(() => publishDraft(item.context)).toThrow(
      "PR_CREATE_OUTCOME_UNKNOWN"
    );
    expect(() => publishDraft(item.context)).toThrow(
      "PR_CREATE_OUTCOME_UNKNOWN"
    );
    expect(() => publishDraft(item.context, true)).toThrow(
      "PR_CREATE_OUTCOME_UNKNOWN"
    );
    expect(
      item.writes.filter((write) => write.path.endsWith("/pulls"))
    ).toHaveLength(1);
  });
  it("adopts a draft after a lost create response and rejects a conflicting head", () => {
    const item = setup();
    const stage = staged(item);
    attestReview(item.context, review(item, stage));
    item.control.failKey = "pulls";
    item.control.applyBeforeFailure = true;
    expect(publishDraft(item.context)).toMatchObject({
      completion: { phase: "published" },
    });
    item.objects.set(item.refPath, {
      object: { sha: "f".repeat(40), type: "commit" },
      ref: `refs/heads/${stage.branch}`,
    });
    expect(() => publishDraft(item.context)).toThrow("STAGED_HEAD_CHANGED");
  });
  it("blocks rejected review and changed draft identity", () => {
    const item = setup();
    const stage = staged(item);
    attestReview(item.context, review(item, stage, false));
    expect(() => publishDraft(item.context)).toThrow(
      "INDEPENDENT_REVIEW_NOT_APPROVED"
    );
  });
});
describe("lease settlement", () => {
  it("preserves the lease after unknown board write and releases only after durable confirmed settlement", () => {
    const item = setup();
    const stage = staged(item);
    attestReview(item.context, review(item, stage, false));
    expect(() =>
      settleMission(item.context, {
        evidence: vi.fn(),
        sync: vi.fn(() => {
          throw new Error("BOARD_WRITE_OUTCOME_UNKNOWN");
        }),
      })
    ).toThrow();
    expect(existsSync(join(item.context.state, "active-lease.json"))).toBe(
      true
    );
    const sync = vi.fn();
    expect(
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toMatchObject({
      completion: {
        boardStatus: "Blocked",
        leaseReleased: true,
        phase: "settled",
      },
    });
    expect(sync).toHaveBeenCalledOnce();
    expect(
      existsSync(
        statePath(
          item.context.state,
          item.context.mission.missionId,
          "settlement"
        )
      )
    ).toBe(true);
    expect(existsSync(join(item.context.state, "active-lease.json"))).toBe(
      false
    );
  });
  it("rejects a stale canonical issue before Cloud reads or board writes", () => {
    const item = setup();
    item.context.authorize = vi.fn(() => {
      throw new Error("CANONICAL_ISSUE_SNAPSHOT_CHANGED");
    });
    const sync = vi.fn();
    expect(() =>
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toThrow("CANONICAL_ISSUE_SNAPSHOT_CHANGED");
    expect(item.context.cloud).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
    expect(existsSync(join(item.context.state, "active-lease.json"))).toBe(
      true
    );
  });
  it("replays durable terminal evidence without overwriting new work or deleting its lease", () => {
    const item = setup();
    item.control.cloud = "error";
    const sync = vi.fn();
    const first = settleMission(item.context, { evidence: vi.fn(), sync });
    const newerLease = {
      acquiredAt: "2026-11-25T14:00:00.000Z",
      missionId: "eve-issue-21-new-enrollment",
      requestHash: "f".repeat(64),
    };
    writeFileSync(
      join(item.context.state, "active-lease.json"),
      JSON.stringify(newerLease)
    );
    item.context.authorize = vi.fn(() => {
      throw new Error("CANONICAL_ISSUE_SNAPSHOT_CHANGED");
    });
    vi.mocked(item.context.cloud).mockClear();
    item.get.mockClear();
    sync.mockClear();
    expect(settleMission(item.context, { evidence: vi.fn(), sync })).toEqual(
      first
    );
    expect(sync).not.toHaveBeenCalled();
    expect(item.get).not.toHaveBeenCalled();
    expect(item.context.cloud).not.toHaveBeenCalled();
    expect(item.context.authorize).not.toHaveBeenCalled();
    expect(
      JSON.parse(
        readFileSync(join(item.context.state, "active-lease.json"), "utf8")
      )
    ).toEqual(newerLease);
  });
  it("cleans its leftover lease after a durable settlement without repeating the board write", () => {
    const item = setup();
    item.control.cloud = "error";
    const sync = vi.fn();
    const lease = readFileSync(
      join(item.context.state, "active-lease.json"),
      "utf8"
    );
    const first = settleMission(item.context, { evidence: vi.fn(), sync });
    writeFileSync(join(item.context.state, "active-lease.json"), lease);
    expect(settleMission(item.context, { evidence: vi.fn(), sync })).toEqual(
      first
    );
    expect(sync).toHaveBeenCalledOnce();
    expect(existsSync(join(item.context.state, "active-lease.json"))).toBe(
      false
    );
  });
  it("requires a matching active lease for first settlement", () => {
    const item = setup();
    unlinkSync(join(item.context.state, "active-lease.json"));
    const sync = vi.fn();
    expect(() =>
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toThrow("SETTLEMENT_ACTIVE_LEASE_REQUIRED");
    expect(sync).not.toHaveBeenCalled();
    expect(item.context.cloud).not.toHaveBeenCalled();
  });
  it("settles a confirmed Cloud error after the deadline while retaining fresh canonical authorization", () => {
    const item = setup();
    item.control.cloud = "error";
    item.context.now = () => Date.parse("2026-11-26T12:00:00.000Z");
    const sync = vi.fn();
    expect(
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toMatchObject({
      completion: { boardStatus: "Blocked", leaseReleased: true },
    });
    expect(item.context.authorize).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenCalledOnce();
  });
  it("settles failed exact-head CI but retains unknown CI without manufacturing review", () => {
    const item = setup();
    staged(item);
    const sync = vi.fn();
    item.control.ci = "pending";
    expect(() =>
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toThrow("REQUIRED_REVIEW_OR_FAILED_CI_EVIDENCE_MISSING");
    expect(sync).not.toHaveBeenCalled();
    item.control.ci = "failure";
    expect(
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toMatchObject({
      completion: { boardStatus: "Blocked", leaseReleased: true },
    });
    expect(sync).toHaveBeenCalledOnce();
  });
  it("rejects a tampered durable settlement before external reads or writes", () => {
    const item = setup();
    item.control.cloud = "error";
    const sync = vi.fn();
    settleMission(item.context, { evidence: vi.fn(), sync });
    const path = statePath(
      item.context.state,
      item.context.mission.missionId,
      "settlement"
    );
    const stored = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(
      path,
      JSON.stringify({ ...stored, requestHash: "f".repeat(64) })
    );
    item.get.mockClear();
    sync.mockClear();
    expect(() =>
      settleMission(item.context, { evidence: vi.fn(), sync })
    ).toThrow("SETTLEMENT_RECEIPT_BINDING_MISMATCH");
    expect(sync).not.toHaveBeenCalled();
    expect(item.get).not.toHaveBeenCalled();
  });
  it("retains a lease for a nonterminal or unknown Cloud task", () => {
    const item = setup();
    item.control.cloud = "pending";
    expect(() =>
      settleMission(item.context, { evidence: vi.fn(), sync: vi.fn() })
    ).toThrow("REMOTE_TASK_NOT_TERMINAL");
    expect(existsSync(join(item.context.state, "active-lease.json"))).toBe(
      true
    );
  });
  it("serializes state mutations and never removes a live competing lock", () => {
    const item = setup();
    withStateLock(item.context.state, () => {
      expect(() => withStateLock(item.context.state, () => null)).toThrow(
        "OWNER_OPERATION_BUSY"
      );
    });
    expect(existsSync(join(item.context.state, "operation.lock"))).toBe(false);
    expect(requestHash(item.context.mission)).toHaveLength(64);
    expect(WORK_REPOSITORY).toBe("xps-admin/eve-software-factory-template");
  });
});
