"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");

const VERSION = "4.2.7";
const ORIGINAL_SHA256 =
  "ea32aa89fc5e75770b4bb84011da8b4471a2dd4679ec7ab49d9d8413de12d2c6";
const PATCHED_SHA256 =
  "535c25cd271902f935b789989209e196d510cbba9b64311a5aaecac0f5720824";
const PACKAGE_ROOT = "/app/node_modules/@librechat/agents";
const CONVERTER_PATH = `${PACKAGE_ROOT}/dist/cjs/llm/openai/utils/index.cjs`;
const BEFORE = "(hasReasoningToolCallContext || messageHasToolCalls)";
const AFTER =
  '(model === "reflection/beam-free" || hasReasoningToolCallContext || messageHasToolCalls)';
const digest = (source) =>
  crypto.createHash("sha256").update(source).digest("hex");

// Beam requires the provider's original reasoning on ordinary assistant turns
// too. Preserve every native opt-in, message-type and nonempty-content check;
// extend only its tool-context predicate for the one configured model.
function prepareNativeSource(source, version) {
  if (version !== VERSION) {
    throw new Error("NATIVE_REASONING_VERSION_MISMATCH");
  }
  if (typeof source !== "string") {
    throw new Error("NATIVE_REASONING_SOURCE_MISMATCH");
  }
  const hash = digest(source);
  if (hash === PATCHED_SHA256) {
    return source;
  }
  if (hash !== ORIGINAL_SHA256 || source.split(BEFORE).length !== 2) {
    throw new Error("NATIVE_REASONING_SOURCE_MISMATCH");
  }
  const patched = source.replace(BEFORE, AFTER);
  if (digest(patched) !== PATCHED_SHA256) {
    throw new Error("NATIVE_REASONING_PATCH_MISMATCH");
  }
  return patched;
}

function installBeamReasoningCompatibility() {
  const { version } = JSON.parse(
    fs.readFileSync(`${PACKAGE_ROOT}/package.json`, "utf8")
  );
  const original = fs.readFileSync(CONVERTER_PATH, "utf8");
  const patched = prepareNativeSource(original, version);
  if (patched !== original) {
    fs.writeFileSync(CONVERTER_PATH, patched);
  }
  if (digest(fs.readFileSync(CONVERTER_PATH, "utf8")) !== PATCHED_SHA256) {
    throw new Error("NATIVE_REASONING_READBACK_MISMATCH");
  }
  return {
    changed: patched !== original,
    sha256: PATCHED_SHA256,
    version: VERSION,
  };
}

module.exports = {
  CONVERTER_PATH,
  installBeamReasoningCompatibility,
  ORIGINAL_SHA256,
  PATCHED_SHA256,
  prepareNativeSource,
  VERSION,
};
