import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import {
  assertWindowsCodexInstallation,
  windowsCodexInvocation,
} from "./codex-launch.ts";

export const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const MAX_FILE_BYTES = 128 * 1024;
const MAX_PROCESS_BYTES = 2 * 1024 * 1024;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const CODEX_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMDATA",
  "TERM",
  "LANG",
  "LC_ALL",
  "CODEX_HOME",
]);

export const isWithin = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === "" || !(path.startsWith("..") || isAbsolute(path));
};

export const externalPath = (path: string, directory = false) => {
  if (!isAbsolute(path) || lstatSync(path).isSymbolicLink()) {
    throw new Error("EXTERNAL_ABSOLUTE_PATH_REQUIRED");
  }
  const canonical = realpathSync(path);
  if (isWithin(realpathSync(repositoryRoot), canonical)) {
    throw new Error("OWNER_STATE_MUST_BE_OUTSIDE_CHECKOUT");
  }
  const metadata = lstatSync(canonical);
  if (directory ? !metadata.isDirectory() : !metadata.isFile()) {
    throw new Error("OWNER_PATH_TYPE_INVALID");
  }
  return canonical;
};

export const readJson = <T>(
  path: string,
  schema: z.ZodType<T>,
  maxBytes = MAX_FILE_BYTES
): T => {
  const metadata = lstatSync(path);
  if (
    metadata.isSymbolicLink() ||
    !metadata.isFile() ||
    metadata.size > maxBytes
  ) {
    throw new Error("JSON_FILE_UNSAFE_OR_TOO_LARGE");
  }
  return schema.parse(JSON.parse(readFileSync(path, "utf8")));
};

const writeDurable = (path: string, value: unknown) => {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

export const atomicJson = (path: string, value: unknown) => {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) {
    throw new Error("STATE_SYMLINK_REJECTED");
  }
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeDurable(temporary, value);
  renameSync(temporary, path);
};

export const exclusiveJson = (path: string, value: unknown) =>
  writeDurable(path, value);

export const run = (
  program: string,
  args: readonly string[],
  options: {
    input?: string;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    includeStderr?: boolean;
    preserveOutput?: boolean;
  } = {}
) => {
  const result = spawnSync(program, [...args], {
    cwd: options.cwd ?? repositoryRoot,
    encoding: "utf8",
    env: options.env ?? process.env,
    input: options.input,
    maxBuffer: MAX_PROCESS_BYTES,
    shell: false,
    timeout: 60_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `COMMAND_FAILED_${program.replaceAll(/[^A-Za-z0-9]/g, "_").toUpperCase()}`
    );
  }
  const output = options.includeStderr
    ? `${result.stdout}\n${result.stderr}`
    : result.stdout;
  return options.preserveOutput ? output : output.trim();
};

export const ghJson = (endpoint: string, body?: object): unknown => {
  const args = [
    "api",
    "--hostname",
    "github.com",
    "--method",
    body ? "POST" : "GET",
    endpoint,
  ];
  if (body) {
    args.push("--input", "-");
  }
  return JSON.parse(
    run("gh", args, { input: body ? JSON.stringify(body) : undefined })
  );
};

export const graphql = (
  query: string,
  variables: Record<string, unknown>
): unknown => ghJson("graphql", { query, variables });

export const assertCloudArgs = (args: readonly string[]) => {
  const readOnly =
    (args.length === 1 && args[0] === "--version") ||
    (args.length === 2 && args[0] === "login" && args[1] === "status") ||
    (args.length === 5 && args.join(" ") === "cloud list --json --limit 20") ||
    (args.length === 7 &&
      args.slice(0, 5).join(" ") === "cloud list --json --limit 20" &&
      args[5] === "--env" &&
      TASK_ID.test(args[6])) ||
    (args.length === 3 &&
      args[0] === "cloud" &&
      args[1] === "status" &&
      TASK_ID.test(args[2])) ||
    (args.length === 5 &&
      args[0] === "cloud" &&
      args[1] === "diff" &&
      TASK_ID.test(args[2]) &&
      args[3] === "--attempt" &&
      args[4] === "1");
  const submit =
    args.length === 9 &&
    args[0] === "cloud" &&
    args[1] === "exec" &&
    args[2] === "--env" &&
    TASK_ID.test(args[3]) &&
    args[4] === "--branch" &&
    args[5] === "main" &&
    args[6] === "--attempts" &&
    args[7] === "1" &&
    args[8].startsWith("Mission: ") &&
    args[8].length <= 32_000;
  if (!(readOnly || submit)) {
    throw new Error("UNSUPPORTED_CODEX_COMMAND");
  }
};

export const runCodex = (args: readonly string[]) => {
  assertCloudArgs(args);
  const patchOutput = args[0] === "cloud" && args[1] === "diff";
  const outputOptions = {
    includeStderr: !patchOutput,
    preserveOutput: patchOutput,
  };
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      CODEX_ENV_KEYS.has(key.toUpperCase())
    )
  );
  if (process.platform === "win32") {
    assertWindowsCodexInstallation();
    const invocation = windowsCodexInvocation(args);
    return run(invocation.program, invocation.args, { env, ...outputOptions });
  }
  return run("codex", args, { env, ...outputOptions });
};

export const writePrivateText = (path: string, value: string) => {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};
