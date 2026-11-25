const TRAILING_SLASH = /\/$/;
const UNSUPPORTED_PATCH =
  /^(?:GIT binary patch|Binary files |(?:new|old|deleted) mode (?!100644)|(?:new|deleted) file mode (?!100644)|rename |copy |similarity index |dissimilarity index )/m;
const INDEX_LINE = /^index [a-f0-9]+\.\.[a-f0-9]+(?: 100644)?\r?$/;
const PATH =
  /^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*\/?$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const SECRET_NAME =
  /(?:^|\/)(?:auth|credentials|secrets)(?:\.|\/|$)|\.(?:pem|key|p12|pfx|sqlite|db)$/i;
const SECRET_TEXT =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{32,})\b/;
const PROTECTED = [
  "agent/channels/",
  "agent/instructions",
  "agent/lib/autopilot/",
  "agent/lib/github/",
  "agent/lib/intake/",
  "agent/lib/trust",
  "agent/lib/models",
  "scripts/autopilot/",
  "deploy/",
];
const ROOT_FILES = new Set(["README.md", "CHANGELOG.md", "LICENSE"]);
const ROOT_DIRS = ["agent/", "docs/", "tests/", "evals/", "scripts/"];
export const MAX_PATCH_BYTES = 262_144;
export const MAX_CHANGED_FILES = 32;
export const MAX_BLOB_BYTES = 262_144;
export const MAX_TOTAL_BLOB_BYTES = 1_048_576;

export const safeScopePath = (path: string) => {
  if (path.length > 180 || !PATH.test(path) || path.includes("..")) {
    return false;
  }
  const parts = path.replace(TRAILING_SLASH, "").split("/");
  if (
    parts.length > 16 ||
    parts.some((part) => part.endsWith(".") || DEVICE.test(part))
  ) {
    return false;
  }
  const lower = path.toLowerCase();
  return (
    !(
      SECRET_NAME.test(path) ||
      PROTECTED.some((prefix) => lower.startsWith(prefix)) ||
      lower.endsWith("/agent.ts")
    ) &&
    (ROOT_FILES.has(path) ||
      ROOT_DIRS.some((prefix) => path.startsWith(prefix)))
  );
};

export const assertAllowedPath = (path: string, scopes: readonly string[]) => {
  if (
    !safeScopePath(path) ||
    path.endsWith("/") ||
    !scopes.some((scope) =>
      scope.endsWith("/") ? path.startsWith(scope) : path === scope
    )
  ) {
    throw new Error("PATCH_PATH_NOT_AUTHORIZED");
  }
};

export const assertPublicText = (text: string) => {
  if (text.includes("\0") || SECRET_TEXT.test(text)) {
    throw new Error("PATCH_SECRET_OR_BINARY_REJECTED");
  }
};

/** Deliberately supports ordinary UTF-8 text files only; Git validates hunks later. */
export const inspectPatch = (patch: string, scopes: readonly string[]) => {
  if (!patch || Buffer.byteLength(patch, "utf8") > MAX_PATCH_BYTES) {
    throw new Error("PATCH_SIZE_INVALID");
  }
  assertPublicText(patch);
  if (UNSUPPORTED_PATCH.test(patch)) {
    throw new Error("PATCH_MODE_OR_FORMAT_UNSUPPORTED");
  }
  const headers = [
    ...patch.matchAll(/^diff --git a\/([^\r\n]+) b\/([^\r\n]+)\r?$/gm),
  ];
  if (
    headers.length < 1 ||
    headers.length > MAX_CHANGED_FILES ||
    !patch.startsWith("diff --git ")
  ) {
    throw new Error("PATCH_FILE_BOUND_INVALID");
  }
  const paths = headers.map((match) => {
    if (match[1] !== match[2]) {
      throw new Error("PATCH_RENAME_UNSUPPORTED");
    }
    assertAllowedPath(match[1], scopes);
    return match[1];
  });
  if (new Set(paths.map((path) => path.toLowerCase())).size !== paths.length) {
    throw new Error("PATCH_DUPLICATE_PATH");
  }
  for (const line of patch.split("\n")) {
    if (line.startsWith("index ") && !INDEX_LINE.test(line)) {
      throw new Error("PATCH_MODE_OR_FORMAT_UNSUPPORTED");
    }
  }
  return paths;
};
