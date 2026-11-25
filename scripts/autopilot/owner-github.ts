import { spawnSync } from "node:child_process";
import { z } from "zod";
import { WORK_REPOSITORY } from "./contract.ts";

const SHA = /^[a-f0-9]{40}$/;
const HTTP_STATUS = /^HTTP\/[0-9.]+ ([0-9]{3})\b/m;
const HEADER_END = /\r?\n\r?\n/;
export interface OwnerGitHub {
  get: (path: string, allowMissing?: boolean) => unknown;
  post: (path: string, body: object) => unknown;
}

const request = (
  method: "GET" | "POST",
  path: string,
  body?: object,
  allowMissing = false
): unknown => {
  if (
    !(
      (path === "user" && method === "GET") ||
      path.startsWith(`repos/${WORK_REPOSITORY}/`)
    )
  ) {
    throw new Error("GITHUB_TARGET_REJECTED");
  }
  if (path.includes("..") || path.includes("\\") || path.includes("#")) {
    throw new Error("GITHUB_PATH_REJECTED");
  }
  const args = [
    "api",
    "--include",
    "--hostname",
    "github.com",
    "--method",
    method,
    path,
  ];
  if (body) {
    args.push("--input", "-");
  }
  const result = spawnSync("gh", args, {
    cwd: process.env.TEMP,
    encoding: "utf8",
    env: {
      ...process.env,
      GH_HOST: "github.com",
      GH_PROMPT_DISABLED: "1",
      GH_REPO: WORK_REPOSITORY,
      NO_COLOR: "1",
    },
    input: body ? JSON.stringify(body) : undefined,
    maxBuffer: 2 * 1024 * 1024,
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  const output = result.stdout ?? "";
  const status = Number(output.match(HTTP_STATUS)?.[1]);
  if (result.error || !Number.isInteger(status)) {
    throw new Error("GITHUB_READ_OR_WRITE_UNVERIFIED");
  }
  if (allowMissing && method === "GET" && status === 404) {
    return null;
  }
  if (result.error || result.status !== 0 || status < 200 || status >= 300) {
    throw new Error(
      method === "POST"
        ? "GITHUB_WRITE_OUTCOME_UNKNOWN"
        : "GITHUB_READ_UNVERIFIED"
    );
  }
  const headerEnd = output.match(HEADER_END);
  if (!headerEnd || headerEnd.index === undefined) {
    throw new Error("GITHUB_RESPONSE_UNVERIFIED");
  }
  return JSON.parse(output.slice(headerEnd.index + headerEnd[0].length));
};

export const ownerGitHub: OwnerGitHub = {
  get: (path, allowMissing) => request("GET", path, undefined, allowMissing),
  post: (path, body) => request("POST", path, body),
};

export const assertGitHubOwner = (api: OwnerGitHub) =>
  z
    .object({ id: z.number().int().positive(), login: z.literal("xps-admin") })
    .parse(api.get("user"));

export const assertTargetProtection = (api: OwnerGitHub) => {
  const protection = z
    .object({
      allow_deletions: z.object({ enabled: z.literal(false) }),
      allow_force_pushes: z.object({ enabled: z.literal(false) }),
      enforce_admins: z.object({ enabled: z.literal(true) }),
      required_conversation_resolution: z.object({ enabled: z.literal(true) }),
      required_pull_request_reviews: z.object({
        dismiss_stale_reviews: z.literal(true),
        require_last_push_approval: z.literal(true),
        required_approving_review_count: z.number().int().min(1),
      }),
      required_status_checks: z.object({
        checks: z.array(
          z.object({ app_id: z.number().int(), context: z.string() })
        ),
        strict: z.literal(true),
      }),
    })
    .parse(api.get(`repos/${WORK_REPOSITORY}/branches/main/protection`));
  const checks = protection.required_status_checks.checks.filter(
    (check) => check.context === "Factory validation" && check.app_id === 15_368
  );
  if (checks.length !== 1) {
    throw new Error("TARGET_PROTECTION_UNVERIFIED");
  }
};

export const remoteHead = (api: OwnerGitHub, branch: string) => {
  const raw = api.get(
    `repos/${WORK_REPOSITORY}/git/ref/heads/${encodeURIComponent(branch)}`,
    true
  );
  if (raw === null) {
    return null;
  }
  const ref = z
    .object({
      object: z.object({
        sha: z.string().regex(SHA),
        type: z.literal("commit"),
      }),
      ref: z.literal(`refs/heads/${branch}`),
    })
    .parse(raw);
  return ref.object.sha;
};

export const requiredCi = (api: OwnerGitHub, head: string) => {
  if (!SHA.test(head)) {
    throw new Error("CI_HEAD_INVALID");
  }
  const result = z
    .object({
      check_runs: z
        .array(
          z.object({
            app: z
              .object({ id: z.number().int(), slug: z.string() })
              .nullable(),
            conclusion: z.string().nullable(),
            head_sha: z.string(),
            id: z.number().int().positive(),
            name: z.string(),
            status: z.string(),
          })
        )
        .max(99),
      total_count: z.number().int().min(0).max(99),
    })
    .parse(
      api.get(
        `repos/${WORK_REPOSITORY}/commits/${head}/check-runs?per_page=100&filter=latest`
      )
    );
  if (result.total_count !== result.check_runs.length) {
    throw new Error("CI_EVIDENCE_INCOMPLETE");
  }
  const checks = result.check_runs.filter(
    (check) =>
      check.name === "Factory validation" &&
      check.head_sha === head &&
      check.app?.id === 15_368 &&
      check.app.slug === "github-actions"
  );
  if (checks.length > 1) {
    throw new Error("CI_EVIDENCE_AMBIGUOUS");
  }
  const [observedCheck] = checks;
  if (observedCheck?.status !== "completed") {
    return { ciStatus: "pending" as const };
  }
  return {
    ciCheckId: observedCheck.id,
    ciStatus:
      observedCheck.conclusion === "success"
        ? ("passed" as const)
        : ("failed" as const),
  };
};
