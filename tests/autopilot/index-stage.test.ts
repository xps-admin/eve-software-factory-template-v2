import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareIndex } from "../../scripts/autopilot/index-stage.js";
import { run as runProcess } from "../../scripts/autopilot/io.js";
import { inspectPatch, safeScopePath } from "../../scripts/autopilot/paths.js";
import { gitCommitHash } from "../../scripts/autopilot/stage.js";
import { fixture } from "./completion-fixtures.js";

const git =
  process.platform === "win32"
    ? "C:\\Program Files\\Git\\cmd\\git.exe"
    : "/usr/bin/git";
const roots: string[] = [];
afterEach(() => {
  for (const path of roots.splice(0)) {
    rmSync(path, { force: true, recursive: true });
  }
});
const run = (
  cwd: string,
  args: string[],
  input?: string,
  env?: NodeJS.ProcessEnv
) => {
  const result = spawnSync(
    git,
    ["-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
      input,
      shell: false,
      timeout: 10_000,
    }
  );
  if (result.status !== 0) {
    throw new Error(result.stderr);
  }
  return result.stdout;
};
describe("index-only artifact staging", () => {
  it("stages an actual text diff without checking out code, and computes the same tree and commit as Git", () => {
    const root = mkdtempSync(join(tmpdir(), "eve-index-test-"));
    roots.push(root);
    const source = join(root, "source");
    mkdirSync(source);
    mkdirSync(join(source, "docs"));
    run(source, ["init", "--object-format=sha1"]);
    run(source, ["config", "user.name", "Fixture"]);
    run(source, ["config", "user.email", "fixture@example.invalid"]);
    writeFileSync(join(source, "docs/example.md"), "Before.\n");
    run(source, ["add", "docs/example.md"]);
    run(source, ["commit", "-m", "Initial fixture"]);
    const base = run(source, ["rev-parse", "HEAD"]).trim();
    writeFileSync(
      join(source, "docs/example.md"),
      "Before.\nAfter safe documentation.\n"
    );
    const patch = run(source, ["diff", "--no-ext-diff", "--no-renames"]);
    const item = fixture();
    try {
      const exact = runProcess(
        process.execPath,
        [
          "-e",
          "process.stdout.write(process.env.PATCH_FIXTURE); process.stderr.write('ignored diagnostic')",
        ],
        { env: { ...process.env, PATCH_FIXTURE: patch }, preserveOutput: true }
      );
      expect(exact).toBe(patch);
      expect(exact.endsWith("\n")).toBe(true);
      const prepared = prepareIndex(
        { ...item.context.mission, baseSha: base },
        exact,
        root,
        source,
        git
      );
      run(source, ["add", "docs/example.md"]);
      expect(prepared.treeSha).toBe(run(source, ["write-tree"]).trim());
      expect(prepared.changes).toHaveLength(1);
      expect(
        Buffer.from(prepared.changes[0].content ?? "", "base64").toString(
          "utf8"
        )
      ).toBe("Before.\nAfter safe documentation.\n");
      const date = "2026-11-25T12:00:00.000Z";
      const identity = "272631204+xps-admin@users.noreply.github.com";
      const head = run(
        source,
        ["commit-tree", prepared.treeSha, "-p", base, "-F", "-"],
        "EVE fixture\n",
        {
          GIT_AUTHOR_DATE: date,
          GIT_AUTHOR_EMAIL: identity,
          GIT_AUTHOR_NAME: "xps-admin",
          GIT_COMMITTER_DATE: date,
          GIT_COMMITTER_EMAIL: identity,
          GIT_COMMITTER_NAME: "xps-admin",
        }
      ).trim();
      expect(
        gitCommitHash(prepared.treeSha, base, 272_631_204, date, "EVE fixture")
      ).toBe(head);
      expect(existsSync(join(root, "docs/example.md"))).toBe(false);
    } finally {
      item.dispose();
    }
  });
  it.each([
    "../escape",
    "docs/../escape",
    "docs/.env",
    "docs/NUL.txt",
    "docs/a.",
    "docs/a\\b",
    "/docs/a",
    "docs/a:stream",
    ".github/workflows/evil.yml",
    "agent/lib/github/lease.ts",
    "scripts/autopilot/controller.ts",
    "deploy/new.ts",
    "agent/channels/github.ts",
    "docs/credentials.json",
    "agent/agent.ts",
  ])("rejects unsupported path %s", (path) => {
    expect(safeScopePath(path)).toBe(false);
  });
  it.each([
    "new file mode 120000",
    "old mode 100644\nnew mode 100755",
    "GIT binary patch",
    "rename from docs/a",
    "copy from docs/a",
  ])("rejects unsupported patch format %s", (metadata) => {
    expect(() =>
      inspectPatch(`diff --git a/docs/a b/docs/a\n${metadata}\n`, ["docs/"])
    ).toThrow();
  });
  it("rejects scope escape, duplicate case-folded paths, secret material and excessive bytes", () => {
    expect(() =>
      inspectPatch("diff --git a/agent/test.ts b/agent/test.ts\n", ["docs/"])
    ).toThrow("PATCH_PATH_NOT_AUTHORIZED");
    expect(() =>
      inspectPatch(
        "diff --git a/docs/A b/docs/A\ndiff --git a/docs/a b/docs/a\n",
        ["docs/"]
      )
    ).toThrow("PATCH_DUPLICATE_PATH");
    expect(() =>
      inspectPatch(
        "diff --git a/docs/a b/docs/a\n+-----BEGIN PRIVATE KEY-----\n",
        ["docs/"]
      )
    ).toThrow("PATCH_SECRET");
    expect(() => inspectPatch("x".repeat(262_145), ["docs/"])).toThrow(
      "PATCH_SIZE"
    );
  });
});
