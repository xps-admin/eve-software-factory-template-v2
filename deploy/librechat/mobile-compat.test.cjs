"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const { installMobileCompatibility } = require("./mobile-compat.cjs");

// Run inside the exact pinned image, network disabled. These are real native
// assets, not synthetic lookalikes that could hide a mismatched bundle.
const SCRIPTS_PATTERN = /<script\b[\s\S]*?<\/script>/g;
const LINKS_PATTERN = /<link\b[^>]+>/g;
const STYLE_ID_PATTERN = /id="eve-mobile-compat"/g;
const APPLE_TITLE_PATTERN = /name="apple-mobile-web-app-title" content="EVE"/;
const THEME_PATTERN = /name="theme-color" content="#000000"/;
const VIEWPORT_PATTERN =
  /interactive-widget=resizes-content, viewport-fit=cover/;
const ZOOM_BLOCK_PATTERN = /user-scalable\s*=\s*no|maximum-scale\s*=\s*1/;
const STYLE_PATTERN = /<style id="eve-mobile-compat">([\s\S]*?)<\/style>/;
const FAVORITE_PATTERN =
  /html\[data-drawer-nav\] #mobile-drawer \[data-pinned-section\] \[data-testid="favorite-item"\]/;
const MIN_HEIGHT_PATTERN = /min-height: 44px/;
const MIN_WIDTH_PATTERN = /min-width: 44px/;
const DRAWER_PATTERN = /html\[data-drawer-nav\] #mobile-drawer \{([^}]+)\}/;
const BOTTOM_PATTERN = /padding-bottom/;
const MOBILE_ERROR_PATTERN = /MOBILE_/;
const WORKER_ERROR_PATTERN = /MOBILE_SERVICE_WORKER_SOURCE_MISMATCH/;

const NATIVE = "/app/client/dist";
const FILES = [
  "index.html",
  "index.html.gz",
  "index.html.br",
  "manifest.webmanifest",
  "sw.js",
  "registerSW.js",
  "sw-heal.js",
  "assets/favicon-16x16.png",
  "assets/favicon-32x32.png",
  "assets/apple-touch-icon-180x180.png",
  "assets/icon-192x192.png",
  "assets/maskable-icon.png",
];
const read = (dir, name) => fs.readFileSync(path.join(dir, name));
const text = (dir, name) => read(dir, name).toString("utf8");
const hash = (bytes, algorithm = "sha256") =>
  createHash(algorithm).update(bytes).digest("hex");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eve-mobile-test-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  fs.mkdirSync(path.join(dir, "assets"));
  for (const name of FILES) {
    fs.copyFileSync(path.join(NATIVE, name), path.join(dir, name));
  }
  return dir;
}

function snapshot(dir) {
  const output = {};
  function visit(relative) {
    for (const name of fs.readdirSync(path.join(dir, relative))) {
      const entry = path.join(relative, name);
      const absolute = path.join(dir, entry);
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        output[entry] = `link:${fs.readlinkSync(absolute)}`;
      } else if (stat.isDirectory()) {
        visit(entry);
      } else {
        output[entry] = hash(fs.readFileSync(absolute));
      }
    }
  }
  visit("");
  return output;
}

test("real native manifest gains EVE branding while preserving install identity and icons", (t) => {
  const dir = fixture(t);
  const before = JSON.parse(text(dir, "manifest.webmanifest"));
  const receipt = installMobileCompatibility(dir);
  const after = JSON.parse(text(dir, "manifest.webmanifest"));
  assert.deepEqual(after, {
    ...before,
    name: "EVE Factory Chat",
    short_name: "EVE",
    theme_color: "#000000",
  });
  assert.equal(after.background_color, "#000000");
  assert.equal(after.display, "standalone");
  assert.equal(after.start_url, "./");
  assert.equal(after.scope, "./");
  for (const [name, size] of [
    ["assets/icon-192x192.png", 192],
    ["assets/maskable-icon.png", 512],
    ["assets/apple-touch-icon-180x180.png", 180],
  ]) {
    const bytes = read(dir, name);
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
    assert.deepEqual(bytes, read(NATIVE, name));
  }
  assert.equal(receipt.changed, 3);
  assert.equal(receipt.compressedRemoved, 2);
  assert.equal(fs.existsSync(path.join(dir, "index.html.gz")), false);
  assert.equal(fs.existsSync(path.join(dir, "index.html.br")), false);
});

test("patched shell preserves every native script, stylesheet URL and template anchor", (t) => {
  const dir = fixture(t);
  const before = text(dir, "index.html");
  installMobileCompatibility(dir);
  const after = text(dir, "index.html");
  const scripts = (html) => html.match(SCRIPTS_PATTERN);
  const links = (html) => html.match(LINKS_PATTERN);
  assert.deepEqual(scripts(after), scripts(before));
  assert.deepEqual(links(after), links(before));
  for (const anchor of [
    '<html lang="en-US">',
    '<base href="/" />',
    "<title>LibreChat</title>",
  ]) {
    assert.equal(after.includes(anchor), true);
  }
  assert.equal((after.match(STYLE_ID_PATTERN) || []).length, 1);
  assert.match(after, APPLE_TITLE_PATTERN);
  assert.match(after, THEME_PATTERN);
  assert.match(after, VIEWPORT_PATTERN);
  assert.doesNotMatch(after, ZOOM_BLOCK_PATTERN);
  const [, style] = after.match(STYLE_PATTERN);
  const postcss = require("/app/node_modules/postcss");
  assert.equal(
    postcss
      .parse(style, { from: "eve-mobile.css" })
      .nodes.filter((node) => node.type === "rule").length,
    6
  );
  for (const edge of ["top", "right", "bottom", "left"]) {
    assert.equal(style.includes(`env(safe-area-inset-${edge}, 0px)`), true);
  }
  assert.match(style, FAVORITE_PATTERN);
  assert.match(style, MIN_HEIGHT_PATTERN);
  assert.match(style, MIN_WIDTH_PATTERN);
  const [, drawerRule] = style.match(DRAWER_PATTERN);
  assert.doesNotMatch(drawerRule, BOTTOM_PATTERN);
});

test("login foreground fixes the enabled action without changing disabled or unrelated controls", (t) => {
  const dir = fixture(t);
  installMobileCompatibility(dir);
  const [, style] = text(dir, "index.html").match(STYLE_PATTERN);
  const { JSDOM } = require("/app/node_modules/jsdom");
  const dom = new JSDOM(`<!doctype html><html><head><style>
    .text-text-on-status { color: rgb(255, 255, 255); }
    .bg-surface-submit { background-color: rgb(255, 255, 255); }
    button:disabled { opacity: 0.4; }
  </style></head><body><div id="root">
    <form aria-label="Login form">
      <button id="enabled" type="submit" data-testid="login-button"
        class="text-text-on-status bg-surface-submit">Continue</button>
      <button id="disabled" type="submit" data-testid="login-button" disabled
        class="text-text-on-status bg-surface-submit">Continue</button>
      <fieldset disabled><button id="inherited-disabled" type="submit"
        data-testid="login-button" class="text-text-on-status bg-surface-submit">Continue</button></fieldset>
      <button id="unrelated" type="submit" data-testid="signup-button"
        class="text-text-on-status bg-surface-submit">Create account</button>
      <button id="other-type" type="button" data-testid="login-button"
        class="text-text-on-status bg-surface-submit">Continue</button>
    </form>
  </div><button id="outside" type="submit" data-testid="login-button"
    class="text-text-on-status bg-surface-submit">Continue</button></body></html>`);
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const controls = [...document.querySelectorAll("button")];
  const before = controls.map((element) => {
    const computed = dom.window.getComputedStyle(element);
    return {
      backgroundColor: computed.backgroundColor,
      color: computed.color,
      opacity: computed.opacity,
    };
  });
  assert.equal(before[0].color, "rgb(255, 255, 255)");
  const patch = document.createElement("style");
  patch.textContent = style;
  document.head.append(patch);
  for (const mode of ["light", "dark"]) {
    document.documentElement.className = mode;
    for (const [index, element] of controls.entries()) {
      const computed = dom.window.getComputedStyle(element);
      assert.equal(
        computed.color,
        element.id === "enabled" ? "rgb(0, 0, 0)" : before[index].color,
        element.id
      );
      assert.equal(computed.backgroundColor, before[index].backgroundColor);
      assert.equal(computed.opacity, before[index].opacity);
    }
  }
});

test("native worker differs only by the actual new manifest content revision", (t) => {
  const dir = fixture(t);
  const before = text(dir, "sw.js");
  const previousManifest = text(dir, "manifest.webmanifest");
  installMobileCompatibility(dir);
  const after = text(dir, "sw.js");
  const currentManifest = text(dir, "manifest.webmanifest");
  const oldEntry =
    '{url:"manifest.webmanifest",revision:"' +
    hash(previousManifest, "md5") +
    '"}';
  const newEntry =
    '{url:"manifest.webmanifest",revision:"' +
    hash(currentManifest, "md5") +
    '"}';
  assert.equal(before.split(oldEntry).length, 2);
  assert.equal(after.split(newEntry).length, 2);
  assert.equal(after.replace(newEntry, oldEntry), before);
  for (const name of FILES.filter(
    (candidate) =>
      candidate.startsWith("assets/") ||
      ["registerSW.js", "sw-heal.js"].includes(candidate)
  )) {
    assert.deepEqual(read(dir, name), read(NATIVE, name));
  }
});

test("second startup is byte-identical and performs no further replacements", (t) => {
  const dir = fixture(t);
  const first = installMobileCompatibility(dir);
  const once = snapshot(dir);
  const second = installMobileCompatibility(dir);
  assert.equal(second.changed, 0);
  assert.equal(second.compressedRemoved, 0);
  assert.deepEqual(second.sha256, first.sha256);
  assert.deepEqual(snapshot(dir), once);
});

test("each altered public asset fails before any other file or companion changes", (t) => {
  for (const name of [
    "index.html",
    "manifest.webmanifest",
    "sw.js",
    "registerSW.js",
    "assets/icon-192x192.png",
  ]) {
    const dir = fixture(t);
    fs.appendFileSync(path.join(dir, name), "\nsource-drift");
    const before = snapshot(dir);
    assert.throws(() => installMobileCompatibility(dir), MOBILE_ERROR_PATTERN);
    assert.deepEqual(snapshot(dir), before);
  }
});

test("a changed service-worker routing byte cannot pass as an existing mobile patch", (t) => {
  const dir = fixture(t);
  installMobileCompatibility(dir);
  const file = path.join(dir, "sw.js");
  const source = fs.readFileSync(file, "utf8");
  assert.equal(source.includes("StaleWhileRevalidate"), true);
  fs.writeFileSync(
    file,
    source.replace("StaleWhileRevalidate", "NetworkFirst")
  );
  const before = snapshot(dir);
  assert.throws(() => installMobileCompatibility(dir), WORKER_ERROR_PATTERN);
  assert.deepEqual(snapshot(dir), before);
});

test("unexpected, corrupt and unrelated compressed companions are never deleted", (t) => {
  for (const [name, bytes, code] of [
    [
      "index.html.zst",
      Buffer.from("unknown"),
      "MOBILE_ASSET_COMPANION_UNKNOWN",
    ],
    ["index.html.gz", Buffer.from("invalid"), "MOBILE_ASSET_COMPANION_INVALID"],
    [
      "index.html.gz",
      gzipSync(Buffer.from("unrelated html")),
      "MOBILE_ASSET_COMPANION_MISMATCH",
    ],
  ]) {
    const dir = fixture(t);
    fs.writeFileSync(path.join(dir, name), bytes);
    const before = snapshot(dir);
    assert.throws(() => installMobileCompatibility(dir), { message: code });
    assert.deepEqual(snapshot(dir), before);
  }
});

test("asset symlinks are rejected without following or modifying their targets", (t) => {
  const dir = fixture(t);
  const index = path.join(dir, "index.html");
  fs.unlinkSync(index);
  fs.symlinkSync(path.join(NATIVE, "index.html"), index);
  const before = snapshot(dir);
  assert.throws(() => installMobileCompatibility(dir), {
    message: "MOBILE_ASSET_FILE_REJECTED",
  });
  assert.deepEqual(snapshot(dir), before);
});

test("an interrupted known mixed state resumes without duplicate styles or stale compressed HTML", (t) => {
  const completed = fixture(t);
  const expected = installMobileCompatibility(completed);
  for (const modified of [
    ["index.html"],
    ["manifest.webmanifest", "sw.js"],
    ["index.html", "manifest.webmanifest"],
  ]) {
    const dir = fixture(t);
    for (const name of modified) {
      fs.copyFileSync(path.join(completed, name), path.join(dir, name));
    }
    const receipt = installMobileCompatibility(dir);
    assert.deepEqual(receipt.sha256, expected.sha256);
    assert.deepEqual(snapshot(dir), snapshot(completed));
  }
});
