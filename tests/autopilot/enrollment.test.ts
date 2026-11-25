import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROJECT_ID,
  STATUS_FIELD_ID,
  STATUS_OPTIONS,
  WORK_REPOSITORY,
} from "../../scripts/autopilot/contract.js";
import {
  authorizedIssue,
  type EnrollmentDependencies,
  enrollIssue,
  issueBrief,
} from "../../scripts/autopilot/enrollment.js";
import { fixture, now } from "./completion-fixtures.js";

const active: ReturnType<typeof fixture>[] = [];
afterEach(() => {
  for (const item of active.splice(0)) {
    item.dispose();
  }
});
const body =
  "### Requested outcome\nDocument the exact validated example for the factory.\n\n### Scope and constraints\nAllowed paths: docs/\nChange only the example documentation.\n\n### Acceptance criteria\n- The documented example is accurate.";
const setup = () => {
  const item = fixture();
  active.push(item);
  const snapshot = {
    data: {
      repository: {
        isPrivate: false,
        issue: {
          body,
          labels: { nodes: [{ name: "factory" }], totalCount: 1 },
          lastEditedAt: "2026-11-25T11:00:00.000Z",
          number: 21,
          projectItems: {
            nodes: [
              {
                id: item.context.mission.projectItemId,
                project: {
                  id: PROJECT_ID,
                  owner: { login: "xps-admin" },
                  public: false,
                },
                status: {
                  field: { id: STATUS_FIELD_ID },
                  name: "Ready",
                  optionId: STATUS_OPTIONS.Ready as string,
                },
              },
            ],
            totalCount: 1,
          },
          state: "OPEN",
          title: "Document the example",
          updatedAt: "2026-11-25T11:30:00.000Z",
        },
        nameWithOwner: WORK_REPOSITORY,
      },
    },
  };
  const query = vi.fn(() => snapshot);
  const control = {
    actor: "xps-admin",
    appliedAt: "2026-11-25T11:20:00.000Z",
    event: "labeled",
    permission: "write",
  };
  const get = vi.fn((path: string) => {
    if (path.endsWith("/events?per_page=100")) {
      return [
        {
          actor: { login: control.actor },
          created_at: control.appliedAt,
          event: control.event,
          label: { name: "factory" },
        },
      ];
    }
    if (path.endsWith("/permission")) {
      return { permission: control.permission };
    }
    return item.get(path);
  });
  const deps: EnrollmentDependencies = {
    api: { get, post: item.post },
    now: () => now,
    query,
  };
  return {
    control,
    deps,
    issue: snapshot.data.repository.issue,
    item,
    snapshot,
  };
};
describe("canonical public Ready issue enrollment", () => {
  it("accepts only the exact private board Ready item with an authorized current handoff", () => {
    const data = setup();
    expect(authorizedIssue(21, data.deps, true).item.id).toBe(
      data.item.context.mission.projectItemId
    );
    expect(issueBrief(body).scopePaths).toEqual(["docs/"]);
  });
  it.each([
    "private",
    "foreign-repository",
    "closed",
    "label",
    "board",
    "status",
    "permission",
    "unlabeled",
    "edited",
  ])("blocks %s before enrollment", (field) => {
    const data = setup();
    if (field === "private") {
      data.snapshot.data.repository.isPrivate = true;
    }
    if (field === "foreign-repository") {
      data.snapshot.data.repository.nameWithOwner =
        "foreign/repository" as typeof WORK_REPOSITORY;
    }
    if (field === "closed") {
      data.issue.state = "CLOSED";
    }
    if (field === "label") {
      data.issue.labels.nodes[0].name = "other";
    }
    if (field === "board") {
      data.issue.projectItems.nodes[0].project.id = "foreign";
    }
    if (field === "status") {
      data.issue.projectItems.nodes[0].status.optionId = STATUS_OPTIONS.Blocked;
    }
    if (field === "permission") {
      data.control.permission = "read";
    }
    if (field === "unlabeled") {
      data.control.event = "unlabeled";
    }
    if (field === "edited") {
      data.issue.lastEditedAt = "2026-11-25T11:25:00.000Z";
    }
    expect(() => authorizedIssue(21, data.deps, true)).toThrow();
    expect(data.item.post).not.toHaveBeenCalled();
  });
  it("persists an immutable mission from two consistent snapshots and replays it", () => {
    const data = setup();
    const state = join(data.item.context.state, "enrollment");
    // This fixture owns a new isolated state directory, not the active execution lease.
    mkdirSync(state);
    const first = enrollIssue(21, data.item.context.binding, state, data.deps);
    const second = enrollIssue(21, data.item.context.binding, state, data.deps);
    expect(second).toEqual(first);
    expect(first.ledgerRepository).toBe(WORK_REPOSITORY);
    expect(first.missionId).toMatch(/^eve-issue-21-[a-f0-9]{16}$/);
    expect(existsSync(join(state, "missions", `${first.missionId}.json`))).toBe(
      true
    );
  });
  it("does not enroll over an existing active or uncertain execution lease", () => {
    const data = setup();
    expect(() =>
      enrollIssue(
        21,
        data.item.context.binding,
        data.item.context.state,
        data.deps
      )
    ).toThrow("ACTIVE_OR_UNCERTAIN_TASK");
  });
  it.each([
    body.replace("Allowed paths: docs/", "Allowed paths: .github/"),
    body.replace("Allowed paths: docs/", ""),
    body +
      "\n\n### Acceptance criteria\nA second interpretation is not allowed.",
  ])("rejects an ambiguous or unauthorized brief", (candidate) => {
    expect(() => issueBrief(candidate)).toThrow();
  });
});
