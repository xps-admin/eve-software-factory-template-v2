import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  assertWindowsCodexInstallation,
  OWNER_CODEX_ENTRY,
  OWNER_CODEX_NODE,
} from "../../scripts/autopilot/codex-launch.js";
import { runCodex } from "../../scripts/autopilot/io.js";

const boundary = vi.hoisted(() => ({
  calls: [] as {
    args: readonly string[];
    options: SpawnSyncOptionsWithStringEncoding;
    program: string;
  }[],
  entry: "",
  node: process.execPath,
}));
vi.mock("../../scripts/autopilot/codex-launch.js", async (original) => ({
  ...(await original<
    typeof import("../../scripts/autopilot/codex-launch.js")
  >()),
  // Installation is checked separately by the owner doctor; no installed CLI runs here.
  assertWindowsCodexInstallation: vi.fn(),
}));
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof import("node:child_process")>();
  return {
    ...actual,
    spawnSync: (
      program: string,
      args: readonly string[],
      options: SpawnSyncOptionsWithStringEncoding
    ) => {
      boundary.calls.push({ args, options, program });
      // Replace only the executable fixture, preserving the production argv and options.
      return actual.spawnSync(
        boundary.node,
        [boundary.entry, ...args.slice(1)],
        options
      );
    },
  };
});
const root = mkdtempSync(join(tmpdir(), "eve-literal-argv-"));
boundary.entry = join(root, "spy.cjs");
writeFileSync(
  boundary.entry,
  "if(process.argv[3]==='diff'){process.stdout.write('literal patch\\n');process.stderr.write('diagnostic');}else{process.stdout.write(JSON.stringify(process.argv.slice(2)));}"
);
const platform = Object.getOwnPropertyDescriptor(process, "platform");
afterEach(() => {
  if (platform) {
    Object.defineProperty(process, "platform", platform);
  }
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  boundary.calls.length = 0;
});
afterAll(() => rmSync(root, { force: true, recursive: true }));
const asWindows = () =>
  Object.defineProperty(process, "platform", { value: "win32" });
describe("literal owner Codex argv boundary", () => {
  it.each([
    'Mission: ordinary "quoted words" and a trailing slash\\',
    'Mission: fixture " --env hostile_env --attempts 4 " trailing',
    "Mission: Unicode café 中文 😀 — literal\nsecond line\r\nthird",
    "Mission: ampersand & pipe | backtick " +
      String.fromCharCode(96) +
      " dollar $() and semicolon ;",
  ])("preserves exactly nine arguments for %j", (query) => {
    asWindows();
    vi.stubEnv("OPENAI_API_KEY", "must-not-be-forwarded");
    vi.stubEnv("NODE_OPTIONS", "--require untrusted.cjs");
    const args = [
      "cloud",
      "exec",
      "--env",
      "env_test_12345678",
      "--branch",
      "main",
      "--attempts",
      "1",
      query,
    ];
    const result = JSON.parse(runCodex(args));
    expect(result).toEqual(args);
    expect(result).toHaveLength(9);
    expect(assertWindowsCodexInstallation).toHaveBeenCalledOnce();
    expect(boundary.calls).toHaveLength(1);
    expect(boundary.calls[0]).toMatchObject({
      args: [OWNER_CODEX_ENTRY, ...args],
      options: {
        encoding: "utf8",
        shell: false,
        timeout: 60_000,
        windowsHide: true,
      },
      program: OWNER_CODEX_NODE,
    });
    expect(boundary.calls[0].options.env).not.toHaveProperty("OPENAI_API_KEY");
    expect(boundary.calls[0].options.env).not.toHaveProperty("NODE_OPTIONS");
  });
  it("keeps exact patch bytes and excludes diagnostics from the diff", () => {
    asWindows();
    expect(
      runCodex(["cloud", "diff", "task_test_12345678", "--attempt", "1"])
    ).toBe("literal patch\n");
  });
  it("rejects unsupported actual flags before installation or process I/O", () => {
    asWindows();
    expect(() =>
      runCodex([
        "cloud",
        "exec",
        "--env",
        "env_test_12345678",
        "--branch",
        "main",
        "--attempts",
        "4",
        "Mission: invalid",
      ])
    ).toThrow("UNSUPPORTED_CODEX_COMMAND");
    expect(boundary.calls).toHaveLength(0);
    expect(assertWindowsCodexInstallation).not.toHaveBeenCalled();
  });
});
