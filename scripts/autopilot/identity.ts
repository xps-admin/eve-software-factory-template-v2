import { type Binding, CODEX_VERSION, SOURCE_REPOSITORY } from "./contract.ts";
import { run, runCodex } from "./io.ts";

export const assertExecutorIdentity = (binding: Binding) => {
  if (
    run("git", ["rev-parse", "HEAD"]) !== binding.executorSha ||
    run("git", [
      "status",
      "--porcelain",
      "--",
      "scripts/autopilot",
      "agent/lib/autopilot",
      "agent/tools/owner_codex.ts",
      "agent/tools/run_implementer.ts",
      "agent/instructions/owner-codex.ts",
    ]) !== ""
  ) {
    throw new Error("EXECUTOR_REVISION_UNVERIFIED_OR_DIRTY");
  }
  const remote = run("git", ["remote", "get-url", "origin"]);
  if (
    ![
      `https://github.com/${SOURCE_REPOSITORY}.git`,
      `https://github.com/${SOURCE_REPOSITORY}`,
      `git@github.com:${SOURCE_REPOSITORY}.git`,
    ].includes(remote)
  ) {
    throw new Error("EXECUTOR_REPOSITORY_UNVERIFIED");
  }
  if (runCodex(["--version"]) !== `codex-cli ${CODEX_VERSION}`) {
    throw new Error("CODEX_VERSION_REQUIRES_REVALIDATION");
  }
  if (!runCodex(["login", "status"]).includes("Logged in using ChatGPT")) {
    throw new Error("CODEX_CHATGPT_AUTH_REQUIRED");
  }
};
