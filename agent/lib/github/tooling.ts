import { createHash } from "node:crypto";
import type { VercelSandboxSession } from "eve/sandbox/vercel";
import { GH_BINARY } from "./cli.js";
import { GIT_BINARY } from "./git-cli.js";
import { ghShim, gitShim, SHIM_DIRECTORY } from "./shims.js";

/** Marks the end of a wrapper script inside the install command. */
const SCRIPT_END = "FACTORY_WRAPPER_SCRIPT_END";

const seed = (name: string, script: string): string[] => {
  if (script.includes(SCRIPT_END)) {
    throw new Error(`The ${name} wrapper contains the heredoc delimiter.`);
  }
  const path = `${SHIM_DIRECTORY}/${name}`;
  return [
    // A quoted delimiter keeps the shell from expanding anything in the script.
    `$SUDO tee ${path} >/dev/null <<'${SCRIPT_END}'`,
    script.trimEnd(),
    SCRIPT_END,
    `$SUDO chmod 0755 ${path}`,
    `[ "$(command -v ${name})" = ${path} ] || { echo "${name} resolves to $(command -v ${name}), not the factory wrapper at ${path}" >&2; exit 1; }`,
  ];
};

/**
 * The shell script that sets up a factory sandbox.
 * {@link installFactoryTooling} says what it installs and checks.
 */
export const GH_VERSION = "2.105.0";
export const GH_ARCHIVE_SHA256 = {
  amd64: "79e7ab5db738c48777b696e374f8b428f0647debfb424f44d2f426370407fe2f",
  arm64: "b1278c75107423d818f1937fd92cafc9e5e9b606631568f68d7fb816f5885a02",
} as const;

/** Install the CLI version whose flags the factory contract tests verify. */
export const INSTALL_GH_SCRIPT = [
  "set -e",
  'if [ "$(id -u)" = 0 ]; then SUDO=""; else SUDO="sudo -n"; fi',
  `if [ "$(${GH_BINARY} --version 2>/dev/null | awk 'NR==1 { print $3 }')" != "${GH_VERSION}" ]; then`,
  '  case "$(uname -m)" in',
  `    x86_64) GH_ARCH=amd64; GH_SHA256=${GH_ARCHIVE_SHA256.amd64} ;;`,
  `    aarch64|arm64) GH_ARCH=arm64; GH_SHA256=${GH_ARCHIVE_SHA256.arm64} ;;`,
  '    *) echo "Unsupported architecture for the pinned GitHub CLI" >&2; exit 1 ;;',
  "  esac",
  '  GH_INSTALL_DIR="$(mktemp -d /tmp/factory-gh.XXXXXXXX)"',
  `  trap 'rm -rf "$GH_INSTALL_DIR"' 0`,
  '  GH_ARCHIVE="$GH_INSTALL_DIR/gh.tar.gz"',
  `  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 10 --max-time 90 --retry 2 --retry-max-time 180 --output "$GH_ARCHIVE" "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_$GH_ARCH.tar.gz"`,
  `  printf '%s  %s\\n' "$GH_SHA256" "$GH_ARCHIVE" | sha256sum -c -`,
  '  tar -xzf "$GH_ARCHIVE" -C "$GH_INSTALL_DIR"',
  `  $SUDO install -m 0755 "$GH_INSTALL_DIR/gh_${GH_VERSION}_linux_$GH_ARCH/bin/gh" ${GH_BINARY}`,
  "fi",
  `[ "$(${GH_BINARY} --version | awk 'NR==1 { print $3 }')" = "${GH_VERSION}" ] || { echo "The GitHub CLI version does not match the factory contract" >&2; exit 1; }`,
].join("\n");

export const INSTALL_SCRIPT = [
  INSTALL_GH_SCRIPT,
  "command -v pnpm >/dev/null 2>&1 || npm install -g pnpm@12.21.0 || $SUDO npm install -g pnpm@12.21.0",
  `[ -x ${GH_BINARY} ] || { echo 'the GitHub CLI is missing at ${GH_BINARY}' >&2; exit 1; }`,
  `[ -x ${GIT_BINARY} ] || { echo 'git is missing at ${GIT_BINARY}' >&2; exit 1; }`,
  `$SUDO mkdir -p ${SHIM_DIRECTORY}`,
  ...seed("gh", ghShim()),
  ...seed("git", gitShim()),
  `${GH_BINARY} --version`,
  `${GIT_BINARY} --version`,
  "pnpm --version",
].join("\n");

/**
 * Identifies the sandbox setup, wrappers included.
 *
 * @remarks
 * A sandbox template is keyed by its own source file and create options, not
 * by the modules it imports, so a change to the installer or to a wrapper
 * alone would not rebuild the template. Each sandbox passes this value in
 * its create options (`env`), and it is a digest of the whole install
 * script, so any change there re-keys every template with no number to
 * bump.
 */
export const FACTORY_TOOLING_VERSION = createHash("sha256")
  .update(INSTALL_SCRIPT)
  .digest("hex")
  .slice(0, 16);

/**
 * Prepares a factory sandbox beyond eve's base image.
 *
 * @remarks
 * Runs in a sandbox's `prepare` callback, once per template snapshot, never
 * per session.
 *
 * - `gh` is pinned to an official GitHub CLI release. Its architecture-specific
 *   archive must match the recorded SHA-256 before extraction or installation.
 *   git already ships in the image.
 * - pnpm is installed when the image lacks it, because the documented
 *   `FACTORY_SETUP_COMMAND` is `pnpm install`.
 * - The `gh` and `git` wrappers (`shims.ts`) are written to
 *   `/usr/local/bin`, which comes before `/usr/bin` on `PATH`, so the names
 *   an agent types resolve to them.
 *
 * The checks pin the paths the factory relies on: a missing binary, or a
 * `PATH` that does not put the wrappers first, fails the build, not the
 * first run.
 *
 * @throws When the install script exits nonzero, with the end of its
 * output.
 */
export async function installFactoryTooling(
  sandbox: VercelSandboxSession
): Promise<void> {
  const result = await sandbox.run({ command: INSTALL_SCRIPT });
  if (result.exitCode !== 0) {
    throw new Error(
      `Installing the factory's sandbox tooling failed (exit ${result.exitCode}): ${String(
        result.stderr || result.stdout
      )
        .trim()
        .slice(-2000)}`
    );
  }
}
