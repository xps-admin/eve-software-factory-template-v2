import { z } from "zod";
import {
  type BoardStatus,
  EVIDENCE_FIELD_ID,
  type Mission,
  PROJECT_ID,
  SOURCE_REPOSITORY,
  STATUS_FIELD_ID,
  STATUS_OPTIONS,
  WORK_REPOSITORY,
} from "./contract.ts";
import { ghJson, graphql } from "./io.ts";

const SHA = /^[a-f0-9]{40}$/;
const itemSchema = z.object({
  data: z.object({
    node: z.object({
      content: z.object({
        number: z.number().int().positive(),
        repository: z.object({
          isPrivate: z.boolean(),
          nameWithOwner: z.enum([SOURCE_REPOSITORY, WORK_REPOSITORY]),
        }),
        state: z.enum(["OPEN", "CLOSED"]),
      }),
      evidence: z.object({ text: z.string() }).nullable(),
      id: z.string(),
      project: z.object({
        id: z.literal(PROJECT_ID),
        owner: z.object({ login: z.literal("xps-admin") }),
        public: z.literal(false),
      }),
      status: z.object({ name: z.string() }).nullable(),
    }),
  }),
});

const ITEM_QUERY = `query($item:ID!){
  node(id:$item){... on ProjectV2Item{
    id project{id public owner{... on User{login}}}
    content{... on Issue{number state repository{nameWithOwner isPrivate}}}
    status:fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}
    evidence:fieldValueByName(name:"Evidence"){... on ProjectV2ItemFieldTextValue{text}}
  }}
}`;

export const readItem = (mission: Mission) => {
  const item = itemSchema.parse(
    graphql(ITEM_QUERY, { item: mission.projectItemId })
  ).data.node;
  if (
    item.id !== mission.projectItemId ||
    item.content.number !== mission.ledgerIssue ||
    item.content.repository.nameWithOwner !==
      (mission.ledgerRepository ?? SOURCE_REPOSITORY) ||
    item.content.repository.isPrivate !==
      (mission.ledgerRepository !== WORK_REPOSITORY)
  ) {
    throw new Error("LEDGER_ITEM_NOT_BOUND_TO_MISSION");
  }
  return item;
};

export const assertOwner = () => {
  z.object({ login: z.literal("xps-admin") }).parse(ghJson("user"));
};

export const assertBase = (mission: Mission) => {
  const result = z
    .object({ sha: z.string().regex(SHA) })
    .parse(ghJson(`repos/${WORK_REPOSITORY}/commits/${mission.baseBranch}`));
  if (result.sha !== mission.baseSha) {
    throw new Error("TARGET_BASE_CHANGED");
  }
};

const repoSchema = z.object({ full_name: z.string() });
export const pullRequestSchema = z.object({
  base: z.object({ ref: z.string(), repo: repoSchema }),
  body: z.string().nullable(),
  draft: z.boolean(),
  head: z.object({
    ref: z.string(),
    repo: repoSchema.nullable(),
    sha: z.string().regex(SHA),
  }),
  html_url: z.string().url(),
  merged: z.boolean(),
  number: z.number().int().positive(),
  state: z.enum(["open", "closed"]),
  user: z.object({ login: z.string() }),
});
const checksSchema = z.object({
  check_runs: z
    .array(
      z.object({
        app: z.object({ slug: z.string() }).nullable(),
        conclusion: z.string().nullable(),
        head_sha: z.string().regex(SHA),
        name: z.string(),
        status: z.string(),
      })
    )
    .max(100),
  total_count: z.number().int().min(0).max(100),
});
const reviewsSchema = z
  .array(
    z.object({
      commit_id: z.string().regex(SHA),
      state: z.string(),
      user: z.object({ login: z.string() }).nullable(),
    })
  )
  .max(99);

export const readPullRequestEvidence = (number: number) => {
  const pr = pullRequestSchema.parse(
    ghJson(`repos/${WORK_REPOSITORY}/pulls/${number}`)
  );
  if (
    pr.number !== number ||
    pr.html_url !== `https://github.com/${WORK_REPOSITORY}/pull/${number}`
  ) {
    throw new Error("PR_RESPONSE_IDENTITY_INVALID");
  }
  const checks = checksSchema.parse(
    ghJson(
      `repos/${WORK_REPOSITORY}/commits/${pr.head.sha}/check-runs?per_page=100&filter=latest`
    )
  );
  if (checks.total_count !== checks.check_runs.length) {
    throw new Error("CI_EVIDENCE_INCOMPLETE");
  }
  const reviews = reviewsSchema.parse(
    ghJson(`repos/${WORK_REPOSITORY}/pulls/${number}/reviews?per_page=100`)
  );
  return { checks: checks.check_runs, pr, reviews };
};

const UPDATE_FIELDS = `mutation($project:ID!,$item:ID!,$statusField:ID!,$status:String!,$evidenceField:ID!,$evidence:String!){
  status:updateProjectV2ItemFieldValue(input:{
    projectId:$project,itemId:$item,fieldId:$statusField,value:{singleSelectOptionId:$status}
  }){projectV2Item{id}}
  evidence:updateProjectV2ItemFieldValue(input:{
    projectId:$project,itemId:$item,fieldId:$evidenceField,value:{text:$evidence}
  }){projectV2Item{id}}
}`;

export const syncFields = (
  mission: Mission,
  status: BoardStatus,
  evidence: string
) => {
  assertOwner();
  readItem(mission);
  let writeUnknown = false;
  try {
    graphql(UPDATE_FIELDS, {
      evidence,
      evidenceField: EVIDENCE_FIELD_ID,
      item: mission.projectItemId,
      project: PROJECT_ID,
      status: STATUS_OPTIONS[status],
      statusField: STATUS_FIELD_ID,
    });
  } catch {
    writeUnknown = true;
  }
  const observed = readItem(mission);
  if (
    observed.status?.name !== status ||
    observed.evidence?.text !== evidence
  ) {
    throw new Error(
      writeUnknown ? "BOARD_WRITE_OUTCOME_UNKNOWN" : "BOARD_WRITE_NOT_CONFIRMED"
    );
  }
};
