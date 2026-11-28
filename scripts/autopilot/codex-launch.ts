import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { z } from "zod";

// Owner-installed official Codex 0.167.0. No PATH/npm/PowerShell resolution.
export const OWNER_CODEX_NODE = "C:\\Program Files\\nodejs\\node.exe";
export const OWNER_CODEX_PACKAGE =
  "C:\\Users\\JARVIS\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\package.json";
export const OWNER_CODEX_ENTRY =
  "C:\\Users\\JARVIS\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js";
const ENTRY_SHA256 =
  "e14fc83739c13c1074b12bd1acce4010c893c7f6fbfc1593b4a31d74cabb57af";
const packageSchema = z.object({
  bin: z.object({ codex: z.literal("bin/codex.js") }),
  name: z.literal("@openai/codex"),
  version: z.literal("0.167.0"),
});
const assertPinnedFile = (path: string, maximum: number) => {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size > maximum ||
    realpathSync(path).toLowerCase() !== path.toLowerCase()
  ) {
    throw new Error("OWNER_CODEX_INSTALLATION_UNVERIFIED");
  }
};
export const assertWindowsCodexInstallation = () => {
  assertPinnedFile(OWNER_CODEX_NODE, 150 * 1024 * 1024);
  assertPinnedFile(OWNER_CODEX_PACKAGE, 64 * 1024);
  assertPinnedFile(OWNER_CODEX_ENTRY, 64 * 1024);
  packageSchema.parse(JSON.parse(readFileSync(OWNER_CODEX_PACKAGE, "utf8")));
  const digest = createHash("sha256")
    .update(readFileSync(OWNER_CODEX_ENTRY))
    .digest("hex");
  if (digest !== ENTRY_SHA256) {
    throw new Error("OWNER_CODEX_ENTRY_CHANGED");
  }
};
export const windowsCodexInvocation = (args: readonly string[]) => ({
  args: [OWNER_CODEX_ENTRY, ...args],
  program: OWNER_CODEX_NODE,
});
