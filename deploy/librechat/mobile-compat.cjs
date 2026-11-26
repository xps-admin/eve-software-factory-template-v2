"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { gunzipSync, brotliDecompressSync } = require("node:zlib");

// LibreChat v0.8.9, image sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b.
// This is a startup-only patch of public presentation assets, before any listener.
const ORIGINAL = Object.freeze({
  "index.html":
    "2885e5d95f7028bed4eb5574d61753aa846e4274b6d208b8fb49c852646ff5e4",
  "manifest.webmanifest":
    "0f67b1555f98a50e694ae92d4d5dea15c437d72c225423c527b35980df2a19af",
  "sw.js": "157f32c2f5ebdf859ccebde0515aa0cd5aa901d09baf6af32ab1398b96682391",
});
const UNCHANGED = Object.freeze({
  "assets/apple-touch-icon-180x180.png":
    "80fd9c887f137e015f4ee0f8d7324aff65f4caadcb065196b9cb52351c8f1974",
  "assets/favicon-16x16.png":
    "b187f0d9fce56e5245887adb8231a7c43273ededa7c2d73686dc48af55d8de17",
  "assets/favicon-32x32.png":
    "eabc65588da24b722a86644f10e2808293590191e8f78b3c8ef009ef82a31311",
  "assets/icon-192x192.png":
    "8c1542988875ee55075617e1b1895e5ba1728740d42202a2144f8ddcd73bc07a",
  "assets/maskable-icon.png":
    "fd6c0d7d5b8ecc8ebcb3278254b87087321f8c73929271492e1ff3f52a09d185",
  "registerSW.js":
    "e12c8db54e3cc247034427f2b661b305a78fea7e7cdec1eac179fecec3da0fc7",
  "sw-heal.js":
    "c293b182e3caf30b26a749de891fef859e8de1b212114b9af8104debe3b72a49",
});
const MAX_ASSET_BYTES = 128 * 1024;
// Exact native bytes: JSON property order is part of the pinned digest.
const ORIGINAL_MANIFEST =
  '{"name":"LibreChat","short_name":"LibreChat","description":"","start_url":"./","display":"standalone","background_color":"#000000","theme_color":"#009688","lang":"en","scope":"./","icons":[{"src":"assets/favicon-32x32.png","sizes":"32x32","type":"image/png"},{"src":"assets/favicon-16x16.png","sizes":"16x16","type":"image/png"},{"src":"assets/apple-touch-icon-180x180.png","sizes":"180x180","type":"image/png"},{"src":"assets/icon-192x192.png","sizes":"192x192","type":"image/png"},{"src":"assets/maskable-icon.png","sizes":"512x512","type":"image/png","purpose":"maskable"}]}\n';
const MANIFEST = `${JSON.stringify({
  ...JSON.parse(ORIGINAL_MANIFEST),
  name: "EVE Factory Chat",
  short_name: "EVE",
  theme_color: "#000000",
})}\n`;

const MOBILE_STYLE = `<style id="eve-mobile-compat">
#root button[data-testid="login-button"][type="submit"]:not(:disabled) {
  color: #000;
}
/* Native drawer mode follows the user's UI scale, not a second breakpoint.
   The app pane and drawer remain separate; the native drawer footer already
   supplies its bottom inset. Do not double that padding. */
html[data-drawer-nav] #root [data-testid="app-pane"] {
  box-sizing: border-box;
  padding-top: env(safe-area-inset-top, 0px);
  padding-right: env(safe-area-inset-right, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  padding-left: env(safe-area-inset-left, 0px);
}
html[data-drawer-nav] #mobile-drawer {
  box-sizing: border-box;
  padding-top: env(safe-area-inset-top, 0px);
  padding-right: env(safe-area-inset-right, 0px);
  padding-left: env(safe-area-inset-left, 0px);
}
html[data-drawer-nav] #mobile-drawer [data-pinned-section] [data-testid="favorite-item"] {
  min-height: 44px;
}
html[data-drawer-nav] #mobile-drawer [data-pinned-section] [data-testid="favorite-item"] > div:first-child {
  padding-inline-end: 48px;
}
html[data-drawer-nav] #mobile-drawer [data-pinned-section] [data-testid="favorite-unpin-button"] {
  min-width: 44px;
  min-height: 44px;
}
</style>`;
const INDEX_EDITS = [
  [
    '<meta name="theme-color" content="#171717" />',
    '<meta name="theme-color" content="#000000" />',
  ],
  [
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
    '<meta name="apple-mobile-web-app-capable" content="yes" />' +
      '<meta name="apple-mobile-web-app-title" content="EVE" />',
  ],
  [
    "width=device-width, initial-scale=1, interactive-widget=resizes-content",
    "width=device-width, initial-scale=1, interactive-widget=resizes-content, viewport-fit=cover",
  ],
  ["</head>", `${MOBILE_STYLE}</head>`],
];
const digest = (value, algorithm = "sha256") =>
  createHash(algorithm).update(value).digest("hex");

function fail(code) {
  throw new Error(code);
}

function replaceOnce(value, before, after) {
  if (value.split(before).length !== 2) {
    fail("MOBILE_ASSET_ANCHOR_MISMATCH");
  }
  return value.replace(before, () => after);
}

function canonicalIndex(value) {
  if (digest(value) === ORIGINAL["index.html"]) {
    return value;
  }
  let restored = value;
  for (const [before, after] of [...INDEX_EDITS].reverse()) {
    restored = replaceOnce(restored, after, before);
  }
  if (digest(restored) !== ORIGINAL["index.html"]) {
    fail("MOBILE_INDEX_SOURCE_MISMATCH");
  }
  return restored;
}

function readRegular(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ASSET_BYTES) {
    fail("MOBILE_ASSET_FILE_REJECTED");
  }
  return fs.readFileSync(file);
}

function validateCompanions(dist, original, next) {
  // Validate every companion before changing anything. The pinned image ships
  // index.html.gz/.br; serving either stale copy would hide the patched shell.
  // Unknown suffixes or content are rejected, never silently deleted.
  const companions = [];
  const names = fs.readdirSync(dist);
  for (const name of Object.keys(ORIGINAL)) {
    for (const candidate of names.filter((entry) =>
      entry.startsWith(`${name}.`)
    )) {
      const suffix = candidate.slice(name.length);
      if (![".gz", ".br"].includes(suffix)) {
        fail("MOBILE_ASSET_COMPANION_UNKNOWN");
      }
      const bytes = readRegular(path.join(dist, candidate));
      let content;
      try {
        content = (suffix === ".gz" ? gunzipSync : brotliDecompressSync)(
          bytes,
          { maxOutputLength: MAX_ASSET_BYTES }
        );
      } catch {
        fail("MOBILE_ASSET_COMPANION_INVALID");
      }
      if (
        !(
          content.equals(Buffer.from(original[name])) ||
          content.equals(Buffer.from(next[name]))
        )
      ) {
        fail("MOBILE_ASSET_COMPANION_MISMATCH");
      }
      companions.push(candidate);
    }
  }
  return companions;
}

function prepareAssets(dist) {
  const directory = fs.lstatSync(dist);
  if (!directory.isDirectory() || directory.isSymbolicLink()) {
    fail("MOBILE_ASSET_DIRECTORY_REJECTED");
  }
  for (const [name, expected] of Object.entries(UNCHANGED)) {
    if (digest(readRegular(path.join(dist, name))) !== expected) {
      fail("MOBILE_NATIVE_ASSET_MISMATCH");
    }
  }

  const current = Object.fromEntries(
    Object.keys(ORIGINAL).map((name) => [
      name,
      readRegular(path.join(dist, name)).toString("utf8"),
    ])
  );
  if (digest(ORIGINAL_MANIFEST) !== ORIGINAL["manifest.webmanifest"]) {
    fail("MOBILE_MANIFEST_CONTRACT_MISMATCH");
  }
  if (
    ![ORIGINAL_MANIFEST, MANIFEST].includes(current["manifest.webmanifest"])
  ) {
    fail("MOBILE_MANIFEST_SOURCE_MISMATCH");
  }

  const index = canonicalIndex(current["index.html"]);
  let nextIndex = index;
  for (const [before, after] of INDEX_EDITS) {
    nextIndex = replaceOnce(nextIndex, before, after);
  }

  const oldEntry =
    '{url:"manifest.webmanifest",revision:"' +
    digest(ORIGINAL_MANIFEST, "md5") +
    '"}';
  const newEntry = `{url:"manifest.webmanifest",revision:"${digest(MANIFEST, "md5")}"}`;
  let serviceWorker = current["sw.js"];
  if (digest(serviceWorker) !== ORIGINAL["sw.js"]) {
    serviceWorker = replaceOnce(serviceWorker, newEntry, oldEntry);
  }
  if (digest(serviceWorker) !== ORIGINAL["sw.js"]) {
    fail("MOBILE_SERVICE_WORKER_SOURCE_MISMATCH");
  }
  const original = {
    "index.html": index,
    "manifest.webmanifest": ORIGINAL_MANIFEST,
    "sw.js": serviceWorker,
  };
  const next = {
    "index.html": nextIndex,
    "manifest.webmanifest": MANIFEST,
    // No routing, registration, lifecycle or private-data caching change.
    "sw.js": replaceOnce(serviceWorker, oldEntry, newEntry),
  };

  const companions = validateCompanions(dist, original, next);
  return { companions, current, next };
}

function installMobileCompatibility(dist = "/app/client/dist") {
  const { companions, current, next } = prepareAssets(dist);
  const pending = [];
  try {
    // All bytes and compressed forms passed preflight before the first write.
    // Each replacement is atomic. If interrupted between replacements, a later
    // startup accepts only the same known original/patched states and finishes.
    for (const [name, value] of Object.entries(next)) {
      if (current[name] === value) {
        continue;
      }
      const temporary = path.join(
        dist,
        `.eve-mobile-${process.pid}-${randomBytes(8).toString("hex")}`
      );
      fs.writeFileSync(temporary, value, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o644,
      });
      pending.push({ name, temporary });
    }
    for (const { name, temporary } of pending) {
      fs.renameSync(temporary, path.join(dist, name));
    }
    for (const name of companions) {
      fs.unlinkSync(path.join(dist, name));
    }
  } finally {
    for (const { temporary } of pending) {
      fs.rmSync(temporary, { force: true });
    }
  }
  return {
    changed: pending.length,
    compressedRemoved: companions.length,
    sha256: Object.fromEntries(
      Object.entries(next).map(([name, value]) => [name, digest(value)])
    ),
    version: "pwa-1",
  };
}

module.exports = { installMobileCompatibility };
