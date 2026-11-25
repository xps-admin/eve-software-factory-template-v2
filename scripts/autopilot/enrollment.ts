import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { MISSION, publicMissionSchema, SHA } from "./completion-contract.ts";
import { MISSION_WINDOW_MS } from "./completion-limits.ts";
import {
  assertFresh,
  type Binding,
  hash,
  type Mission,
  PROJECT_ID,
  STATUS_FIELD_ID,
  STATUS_OPTIONS,
  WORK_REPOSITORY,
} from "./contract.ts";
import { assertBase, readItem } from "./github.ts";
import { atomicJson, exclusiveJson, graphql, readJson } from "./io.ts";
import {
  assertGitHubOwner,
  type OwnerGitHub,
  ownerGitHub,
} from "./owner-github.ts";
import { assertPublicText, safeScopePath } from "./paths.ts";

const SECTION = /^### /m;
const LINES = /\r?\n/;
const BULLET = /^(?:-|\*)\s+(?:\[[ xX]\]\s+)?/;
const QUERY = `query($number:Int!){
  repository(owner:"xps-admin",name:"eve-software-factory-template"){
    nameWithOwner isPrivate
    issue(number:$number){
      number title body state updatedAt lastEditedAt
      labels(first:100){totalCount nodes{name}}
      projectItems(first:20){totalCount nodes{
        id project{id public owner{... on User{login}}}
        status:fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{
          name optionId field{... on ProjectV2SingleSelectField{id}}
        }}
      }}
    }
  }
}`;
const issueSchema = z.object({
  data: z.object({
    repository: z.object({
      isPrivate: z.literal(false),
      issue: z.object({
        body: z.string().min(20).max(16_384),
        labels: z.object({
          nodes: z.array(z.object({ name: z.string() })).max(100),
          totalCount: z.number().int().max(100),
        }),
        lastEditedAt: z.string().datetime().nullable(),
        number: z.number().int().positive(),
        projectItems: z.object({
          nodes: z
            .array(
              z.object({
                id: z.string(),
                project: z.object({
                  id: z.string(),
                  owner: z.object({ login: z.string() }).nullable(),
                  public: z.boolean(),
                }),
                status: z
                  .object({
                    field: z.object({ id: z.string() }),
                    name: z.string(),
                    optionId: z.string(),
                  })
                  .nullable(),
              })
            )
            .max(20),
          totalCount: z.number().int().max(20),
        }),
        state: z.enum(["OPEN", "CLOSED"]),
        title: z.string().min(1).max(256),
        updatedAt: z.string().datetime(),
      }),
      nameWithOwner: z.literal(WORK_REPOSITORY),
    }),
  }),
});
export type IssueSnapshot = z.infer<
  typeof issueSchema
>["data"]["repository"]["issue"];

export interface EnrollmentDependencies {
  api: OwnerGitHub;
  now: () => number;
  query: (number: number) => unknown;
}
const defaults: EnrollmentDependencies = {
  api: ownerGitHub,
  now: Date.now,
  query: (number) => graphql(QUERY, { number }),
};

export const issueFingerprint = (issue: IssueSnapshot) =>
  hash(
    JSON.stringify({
      body: issue.body,
      lastEditedAt: issue.lastEditedAt,
      number: issue.number,
      title: issue.title,
    })
  );

export const authorizedIssue = (
  number: number,
  deps = defaults,
  requireReady = false
) => {
  const { issue } = issueSchema.parse(deps.query(number)).data.repository;
  if (
    issue.number !== number ||
    issue.state !== "OPEN" ||
    issue.labels.totalCount !== issue.labels.nodes.length ||
    issue.projectItems.totalCount !== issue.projectItems.nodes.length ||
    !issue.labels.nodes.some((label) => label.name === "factory")
  ) {
    throw new Error("CANONICAL_ISSUE_NOT_AUTHORIZED");
  }
  const items = issue.projectItems.nodes.filter(
    (item) => item.project.id === PROJECT_ID
  );
  if (
    items.length !== 1 ||
    items[0].project.public ||
    items[0].project.owner?.login !== "xps-admin" ||
    items[0].status?.field.id !== STATUS_FIELD_ID ||
    (requireReady && items[0].status.optionId !== STATUS_OPTIONS.Ready)
  ) {
    throw new Error("CANONICAL_READY_ITEM_REQUIRED");
  }
  const events = z
    .array(
      z.object({
        actor: z.object({ login: z.string() }).nullable(),
        created_at: z.string().datetime(),
        event: z.string(),
        label: z.object({ name: z.string() }).optional(),
      })
    )
    .max(99)
    .parse(
      deps.api.get(
        `repos/${WORK_REPOSITORY}/issues/${number}/events?per_page=100`
      )
    );
  const handoffs = events.filter(
    (event) =>
      ["labeled", "unlabeled"].includes(event.event) &&
      event.label?.name === "factory"
  );
  const latest = handoffs.at(-1);
  if (
    !latest?.actor ||
    latest.event !== "labeled" ||
    (issue.lastEditedAt &&
      Date.parse(issue.lastEditedAt) > Date.parse(latest.created_at))
  ) {
    throw new Error("ISSUE_HANDOFF_REAUTHORIZATION_REQUIRED");
  }
  const permission = z
    .object({ permission: z.string() })
    .parse(
      deps.api.get(
        `repos/${WORK_REPOSITORY}/collaborators/${encodeURIComponent(latest.actor.login)}/permission`
      )
    );
  if (
    !["admin", "maintain", "write", "triage"].includes(permission.permission)
  ) {
    throw new Error("ISSUE_HANDOFF_ACTOR_UNAUTHORIZED");
  }
  return { issue, item: items[0] };
};

export const issueBrief = (body: string) => {
  assertPublicText(body);
  const sections = new Map<string, string>();
  const chunks = body.split(SECTION).slice(1);
  for (const chunk of chunks) {
    const firstBreak = chunk.indexOf("\n");
    const key = chunk.slice(0, firstBreak).trim();
    if (sections.has(key)) {
      throw new Error("ISSUE_SECTION_AMBIGUOUS");
    }
    sections.set(key, chunk.slice(firstBreak + 1).trim());
  }
  const outcome = sections.get("Requested outcome") ?? "";
  const constraints = sections.get("Scope and constraints") ?? "";
  if (outcome.length < 20 || constraints.length < 10) {
    throw new Error("ISSUE_BRIEF_INCOMPLETE");
  }
  const acceptance = (sections.get("Acceptance criteria") ?? "")
    .split(LINES)
    .map((line) => line.replace(BULLET, "").trim())
    .filter(Boolean);
  const scopes = [...constraints.matchAll(/^Allowed paths: ([^\r\n]+)$/gm)];
  if (scopes.length !== 1) {
    throw new Error("ISSUE_ALLOWED_PATHS_REQUIRED");
  }
  const scopePaths = scopes[0][1].split(",").map((path) => path.trim());
  if (
    scopePaths.length < 1 ||
    scopePaths.length > 16 ||
    scopePaths.some((path) => !safeScopePath(path)) ||
    new Set(scopePaths).size !== scopePaths.length
  ) {
    throw new Error("ISSUE_PATH_SCOPE_UNSUPPORTED");
  }
  return {
    acceptance,
    objective: `${outcome}\n\nScope and constraints:\n${constraints}`,
    scopePaths,
  };
};

export const canonicalMissionPath = (state: string, missionId: string) => {
  if (!MISSION.test(missionId)) {
    throw new Error("MISSION_ID_INVALID");
  }
  return join(state, "missions", `${missionId}.json`);
};

export const enrollIssue = (
  number: number,
  binding: Binding,
  state: string,
  deps = defaults
): Mission => {
  assertGitHubOwner(deps.api);
  const { issue, item } = authorizedIssue(number, deps, true);
  const brief = issueBrief(issue.body);
  const base = z
    .object({ sha: z.string().regex(SHA) })
    .parse(deps.api.get(`repos/${WORK_REPOSITORY}/commits/main`)).sha;
  const fingerprint = issueFingerprint(issue);
  const id = `eve-issue-${number}-${hash(`${fingerprint}:${base}`).slice(0, 16)}`;
  const path = canonicalMissionPath(state, id);
  if (existsSync(path)) {
    const existing = readJson(path, publicMissionSchema);
    if (existing.issueBodyHash !== fingerprint || existing.baseSha !== base) {
      throw new Error("ENROLLMENT_REPLAY_MISMATCH");
    }
    assertFresh(binding, existing, deps.now());
    return existing;
  }
  if (existsSync(join(state, "active-lease.json"))) {
    throw new Error("ACTIVE_OR_UNCERTAIN_TASK_REQUIRES_RECONCILIATION");
  }
  const now = deps.now();
  const mission = publicMissionSchema.parse({
    ...brief,
    baseBranch: "main",
    baseSha: base,
    deadline: new Date(now + MISSION_WINDOW_MS).toISOString(),
    issueBodyHash: fingerprint,
    issueUpdatedAt: issue.updatedAt,
    ledgerIssue: number,
    ledgerRepository: WORK_REPOSITORY,
    missionId: id,
    projectItemId: item.id,
    repository: WORK_REPOSITORY,
    schemaVersion: 1,
  });
  assertFresh(binding, mission, now);
  // Persist exactly the snapshot that is still authorized immediately before enrollment.
  const fresh = authorizedIssue(number, deps, true);
  if (
    issueFingerprint(fresh.issue) !== fingerprint ||
    fresh.item.id !== item.id
  ) {
    throw new Error("ISSUE_CHANGED_DURING_ENROLLMENT");
  }
  mkdirSync(join(state, "missions"), { mode: 0o700, recursive: true });
  exclusiveJson(path, mission);
  atomicJson(join(state, "current-mission.json"), { missionId: id });
  return mission;
};

export const assertCanonicalMission = (
  mission: Mission,
  deps = defaults,
  requireReady = false
) => {
  publicMissionSchema.parse(mission);
  const { issue, item } = authorizedIssue(
    mission.ledgerIssue,
    deps,
    requireReady
  );
  if (
    issueFingerprint(issue) !== mission.issueBodyHash ||
    item.id !== mission.projectItemId
  ) {
    throw new Error("CANONICAL_ISSUE_SNAPSHOT_CHANGED");
  }
};

export const assertLegacyOrCanonicalReady = (mission: Mission) => {
  if (mission.ledgerRepository === WORK_REPOSITORY) {
    assertCanonicalMission(mission, defaults, true);
  }
  assertBase(mission);
  const item = readItem(mission);
  if (item.content.state !== "OPEN" || item.status?.name !== "Ready") {
    throw new Error("LEDGER_ITEM_MUST_BE_OPEN_AND_READY");
  }
};
