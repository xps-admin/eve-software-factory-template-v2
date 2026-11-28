import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  GH_ARCHIVE_SHA256,
  GH_VERSION,
  INSTALL_GH_SCRIPT,
} from "#lib/github/tooling.js";

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "factory-gh-install-"));
});
afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

/** Run the production shell with only download, architecture, and destination replaced. */
const fixture = (architecture = "x86_64", corrupt = false) => {
  const dir = mkdtempSync(join(root, "case-"));
  const bin = join(dir, "bin");
  const archiveRoot = join(dir, "archive");
  mkdirSync(bin);
  const binary = join(dir, "gh");
  const log = join(dir, "downloads");
  for (const arch of ["amd64", "arm64"]) {
    const output = join(archiveRoot, `gh_${GH_VERSION}_linux_${arch}`, "bin");
    mkdirSync(output, { recursive: true });
    const gh = join(output, "gh");
    writeFileSync(
      gh,
      `#!/bin/sh\nprintf 'gh version ${GH_VERSION} (fixture)\\n'\n`
    );
    chmodSync(gh, 0o755);
  }
  const archive = join(dir, "fixture.tar.gz");
  const packed = spawnSync("tar", ["-czf", archive, "-C", archiveRoot, "."], {
    encoding: "utf8",
  });
  expect(packed.status).toBe(0);
  const digest = createHash("sha256")
    .update(readFileSync(archive))
    .digest("hex");
  const curl = join(bin, "curl");
  writeFileSync(
    curl,
    [
      "#!/bin/sh",
      "set -eu",
      'printf "download\\n" >> "$FACTORY_DOWNLOAD_LOG"',
      'while [ "$#" -gt 0 ]; do',
      '  if [ "$1" = "--output" ]; then shift; output="$1"; fi',
      "  shift",
      "done",
      'cp "$FACTORY_TEST_ARCHIVE" "$output"',
      "",
    ].join("\n")
  );
  chmodSync(curl, 0o755);
  const uname = join(bin, "uname");
  writeFileSync(uname, `#!/bin/sh\nprintf '%s\\n' '${architecture}'\n`);
  chmodSync(uname, 0o755);
  const script = INSTALL_GH_SCRIPT.replace(
    'if [ "$(id -u)" = 0 ]; then SUDO=""; else SUDO="sudo -n"; fi',
    'SUDO=""'
  )
    .replaceAll("/usr/bin/gh", binary)
    .replaceAll(GH_ARCHIVE_SHA256.amd64, corrupt ? "0".repeat(64) : digest)
    .replaceAll(GH_ARCHIVE_SHA256.arm64, corrupt ? "0".repeat(64) : digest);
  const run = () =>
    spawnSync("sh", ["-c", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        FACTORY_DOWNLOAD_LOG: log,
        FACTORY_TEST_ARCHIVE: archive,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
      },
    });
  return { binary, log, run };
};

describe("the pinned GitHub CLI installer", () => {
  test.each(["x86_64", "aarch64", "arm64"])(
    "installs and verifies the expected release for %s",
    (arch) => {
      const h = fixture(arch);
      const result = h.run();
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(
        spawnSync(h.binary, ["--version"], { encoding: "utf8" }).stdout
      ).toBe(`gh version ${GH_VERSION} (fixture)\n`);
      expect(readFileSync(h.log, "utf8")).toBe("download\n");
      expect(h.run().status).toBe(0);
      expect(readFileSync(h.log, "utf8")).toBe("download\n");
    }
  );
  test("replaces an outdated executable only after successful verification", () => {
    const h = fixture();
    writeFileSync(h.binary, "#!/bin/sh\nprintf 'gh version 2.46.0\\n'\n");
    chmodSync(h.binary, 0o755);
    expect(h.run().status).toBe(0);
    expect(
      spawnSync(h.binary, ["--version"], { encoding: "utf8" }).stdout
    ).toContain(GH_VERSION);
  });
  test("a checksum mismatch fails without replacing the installed executable", () => {
    const h = fixture("x86_64", true);
    const original = "#!/bin/sh\nprintf 'gh version 2.46.0\\n'\n";
    writeFileSync(h.binary, original);
    chmodSync(h.binary, 0o755);
    const result = h.run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("checksum");
    expect(readFileSync(h.binary, "utf8")).toBe(original);
  });
  test("an unsupported architecture fails before any download or installation", () => {
    const h = fixture("unsupported");
    const result = h.run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Unsupported architecture");
    expect(existsSync(h.log)).toBe(false);
    expect(existsSync(h.binary)).toBe(false);
  });
});
