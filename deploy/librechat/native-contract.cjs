"use strict";
// Run only inside the pinned LibreChat image with --network none; see README.
// The fetch substitute captures native SDK serialization without model I/O.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const r = require("node:module").createRequire("/app/eve/native-contract.cjs");
r("module-alias")({ base: "/app/api" });
const api = r("@librechat/api");
const agents = r("@librechat/agents");
const dp = r("librechat-data-provider");
const yaml = r("js-yaml");
const { validateRequest } = require("./gateway-guard.cjs");
const source = fs.readFileSync(path.join(__dirname, "librechat.yaml"), "utf8");
const config = yaml.load(source);
const BOOT_PATTERN = /id="deployment-theme-boot">([\s\S]*?)<\/script>/;
const SEMANTIC_STATUS_PATTERN = /error|warning|destructive/;
const timer = setTimeout(() => {
  console.error("NATIVE_CONTRACT_TIMEOUT");
  process.exit(1);
}, 20_000);

async function captureRequest(endpoint) {
  const options = await api.initializeCustom({
    db: {
      getUserKeyValues: () => {
        throw new Error("UNEXPECTED_USER_KEY_LOOKUP");
      },
    },
    endpoint: "Vercel Free",
    inferenceParameters: {},
    model_parameters: {
      max_tokens: 4096,
      model: "reflection/beam-free",
      temperature: 0.2,
    },
    runtime: {
      appConfig: { endpoints: { ...config.endpoints, custom: [endpoint] } },
      requestBody: {},
      user: { id: "synthetic-owner" },
    },
  });
  let resolveCapture;
  let rejectCapture;
  const captured = new Promise((resolve, reject) => {
    resolveCapture = resolve;
    rejectCapture = reject;
  });
  let calls = 0;
  const fetcher = (url, init) => {
    calls += 1;
    assert.equal(String(url), "http://127.0.0.1:3081/v1/chat/completions");
    resolveCapture(JSON.parse(init.body));
    return Promise.reject(new Error("SYNTHETIC_CAPTURE_COMPLETE"));
  };
  const model = agents.initializeModel({
    clientOptions: {
      ...options.llmConfig,
      configuration: { ...options.configOptions, fetch: fetcher },
      maxRetries: 0,
    },
    provider: agents.Providers.OPENAI,
    tools: [
      {
        function: {
          description: "Read the configured registry",
          name: "eve_registry_mcp_eve_factory",
          parameters: {
            additionalProperties: false,
            properties: {},
            type: "object",
          },
        },
        type: "function",
      },
    ],
  });
  // Only wait for the actual request at the fetch boundary, never generation.
  model.invoke("Public synthetic wire validation").catch(rejectCapture);
  const payload = await captured;
  assert.equal(calls, 1);
  return payload;
}

function verifyTheme() {
  const theme = dp.deploymentThemeSchema.parse(config.interface.theme);
  const html = api.injectDeploymentThemeBoot(
    "<html><head></head><body></body></html>",
    theme
  );
  const boot = JSON.parse(html.match(BOOT_PATTERN)[1]);
  const surfaces = [
    "rgb-surface-primary",
    "rgb-surface-primary-alt",
    "rgb-surface-primary-contrast",
    "rgb-surface-canvas",
    "rgb-surface-sidebar",
    "rgb-surface-chat",
  ];
  const textRoles = [
    "rgb-text-primary",
    "rgb-text-secondary",
    "rgb-text-secondary-alt",
    "rgb-text-tertiary",
  ];
  for (const mode of ["dark", "light"]) {
    const resolved = dp.resolveTheme(theme, mode);
    const properties = Object.fromEntries(boot.modes[mode].properties);
    for (const role of surfaces) {
      assert.equal(resolved.colors[role], "0 0 0");
      assert.equal(properties[`--${role.slice(4)}`], "0 0 0");
    }
    for (const role of textRoles) {
      assert.equal(resolved.colors[role], "255 255 255");
      assert.equal(properties[`--${role.slice(4)}`], "255 255 255");
    }
    for (const [role, value] of Object.entries(
      mode === "dark" ? dp.darkTheme : dp.defaultTheme
    )) {
      if (SEMANTIC_STATUS_PATTERN.test(role)) {
        assert.equal(resolved.colors[role], value);
      }
    }
  }
}

(async () => {
  const [endpoint] = config.endpoints.custom;
  const original = await captureRequest({
    ...endpoint,
    dropParams: (endpoint.dropParams ?? []).filter((key) => key !== "user"),
  });
  assert.equal(original.user, "synthetic-owner");
  assert.throws(() => validateRequest(original), {
    message: "REQUEST_OPTION_NOT_ALLOWED",
  });
  const fixed = await captureRequest(endpoint);
  assert.equal(Object.hasOwn(fixed, "user"), false);
  assert.equal(Object.hasOwn(fixed, "n"), false);
  assert.equal(fixed.stream, true);
  assert.equal(fixed.max_tokens, 4096);
  assert.equal(fixed.tools[0].type, "function");
  validateRequest(fixed);
  verifyTheme();
  console.log(
    JSON.stringify({
      afterKeys: Object.keys(fixed),
      beforeKeys: Object.keys(original),
      blackCanvasWhiteText: true,
      modelCalls: 0,
      nativeRequestAccepted: true,
      nativeThemeBothModes: true,
      originalRejected: true,
      pass: true,
      semanticStatusColorsPreserved: true,
      sourceSha256: crypto.createHash("sha256").update(source).digest("hex"),
    })
  );
  clearTimeout(timer);
  process.exit(0);
})().catch((error) => {
  console.error("NATIVE_CONTRACT_FAILED", error.name, error.message);
  clearTimeout(timer);
  process.exit(1);
});
