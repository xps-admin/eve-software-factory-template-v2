import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Mission } from "./contract.ts";
import { WORK_REPOSITORY } from "./contract.ts";
import {
  assertAllowedPath,
  assertPublicText,
  inspectPatch,
  MAX_BLOB_BYTES,
  MAX_CHANGED_FILES,
  MAX_TOTAL_BLOB_BYTES,
} from "./paths.ts";

const RAW_METADATA =
  /^:([0-9]{6}) ([0-9]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AMD])$/;
const SHA = /^[a-f0-9]{40}$/;
const GIT =
  process.platform === "win32"
    ? "C:\\Program Files\\Git\\cmd\\git.exe"
    : "/usr/bin/git";
const SAFE_KEYS = new Set([
  "PATH",
  "SYSTEMROOT",
  "WINDIR",
  "SYSTEMDRIVE",
  "TEMP",
  "TMP",
  "COMSPEC",
]);
const decoded = (value: Buffer) =>
  new TextDecoder("utf-8", { fatal: true }).decode(value);
export const gitBlobHash = (content: Buffer) =>
  createHash("sha1")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");

export interface ChangedBlob {
  content?: string;
  path: string;
  sha: string | null;
}
export interface PreparedPatch {
  baseTree: string;
  changes: ChangedBlob[];
  treeSha: string;
}

const changedBlobs = (
  raw: string[],
  scopes: string[],
  runGit: (args: string[], input?: string) => Buffer
) => {
  const changes: ChangedBlob[] = [];
  let bytes = 0;
  for (let index = 0; index < raw.length - 1; index += 2) {
    const metadata = raw[index].match(RAW_METADATA);
    const path = z
      .string()
      .min(1)
      .parse(raw[index + 1]);
    if (metadata === null) {
      throw new Error("INDEX_METADATA_UNSUPPORTED");
    }
    assertAllowedPath(path, scopes);
    const [, beforeMode, afterMode, , sha, status] = metadata;
    if (
      !(
        ["000000", "100644"].includes(beforeMode) &&
        ["000000", "100644"].includes(afterMode)
      )
    ) {
      throw new Error("INDEX_SPECIAL_MODE_REJECTED");
    }
    if (status === "D") {
      changes.push({ path, sha: null });
      continue;
    }
    const content = runGit(["cat-file", "blob", sha]);
    bytes += content.length;
    if (content.length > MAX_BLOB_BYTES || bytes > MAX_TOTAL_BLOB_BYTES) {
      throw new Error("INDEX_BLOB_LIMIT");
    }
    const text = decoded(content);
    assertPublicText(text);
    if (gitBlobHash(content) !== sha) {
      throw new Error("INDEX_BLOB_HASH_MISMATCH");
    }
    changes.push({ content: content.toString("base64"), path, sha });
  }
  return changes;
};

export const prepareIndex = (
  mission: Mission,
  patch: string,
  state: string,
  source = `https://github.com/${WORK_REPOSITORY}.git`,
  testOnlyGit?: string
): PreparedPatch => {
  const scopes = mission.scopePaths ?? [];
  const expectedPaths = inspectPatch(patch, scopes);
  const directory = mkdtempSync(join(state, "index-"));
  const git = testOnlyGit ?? GIT;
  // Config and credentials are isolated only for deterministic Git, never for Codex.
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      SAFE_KEYS.has(key.toUpperCase())
    )
  );
  const emptyConfig = join(directory, "empty.config");
  writeFileSync(emptyConfig, "", { flag: "wx", mode: 0o600 });
  Object.assign(env, {
    GIT_ATTR_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  });
  const runGit = (args: string[], input?: string) => {
    const result = spawnSync(
      git,
      [
        "-c",
        `core.hooksPath=${join(directory, "no-hooks")}`,
        "-c",
        "credential.helper=",
        "-c",
        "protocol.allow=never",
        "-c",
        `protocol.${testOnlyGit ? "file" : "https"}.allow=always`,
        ...args,
      ],
      {
        cwd: directory,
        env,
        input,
        maxBuffer: MAX_TOTAL_BLOB_BYTES * 2,
        shell: false,
        timeout: 30_000,
        windowsHide: true,
      }
    );
    if (result.error || result.status !== 0) {
      throw new Error("INDEX_ONLY_GIT_FAILED", {
        cause: new Error(
          String(result.stderr ?? result.error ?? "").slice(0, 2000)
        ),
      });
    }
    return result.stdout;
  };
  try {
    runGit(["init", "--bare", "."]);
    runGit([
      "fetch",
      "--no-tags",
      "--depth=1",
      "--no-write-fetch-head",
      source,
      mission.baseSha,
    ]);
    runGit(["read-tree", mission.baseSha]);
    const baseTree = decoded(
      runGit(["rev-parse", `${mission.baseSha}^{tree}`])
    ).trim();
    runGit(
      ["apply", "--cached", "--check", "--whitespace=error-all", "-"],
      patch
    );
    runGit(["apply", "--cached", "--whitespace=error-all", "-"], patch);
    const treeSha = decoded(runGit(["write-tree"])).trim();
    if (!(SHA.test(baseTree) && SHA.test(treeSha)) || treeSha === baseTree) {
      throw new Error("INDEX_TREE_INVALID");
    }
    const raw = decoded(
      runGit([
        "diff-index",
        "--cached",
        "--raw",
        "--no-renames",
        "-z",
        mission.baseSha,
      ])
    ).split("\0");
    const changes = changedBlobs(raw, scopes, runGit);
    if (
      changes.length !== expectedPaths.length ||
      changes.length > MAX_CHANGED_FILES ||
      changes.some((change) => !expectedPaths.includes(change.path))
    ) {
      throw new Error("INDEX_PATH_SET_MISMATCH");
    }
    const allPaths = decoded(
      runGit(["ls-tree", "--name-only", "-r", "-z", treeSha])
    )
      .split("\0")
      .filter(Boolean);
    for (const change of changes) {
      if (
        change.sha &&
        allPaths.filter(
          (path) => path.toLowerCase() === change.path.toLowerCase()
        ).length !== 1
      ) {
        throw new Error("INDEX_CASE_COLLISION");
      }
    }
    return { baseTree, changes, treeSha };
  } finally {
    // A fresh directory owned by this invocation; it never contains a checkout.
    rmSync(directory, { force: true, recursive: true });
  }
};
