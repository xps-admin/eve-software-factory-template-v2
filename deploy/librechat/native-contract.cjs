"use strict";
// Run only inside the pinned LibreChat image with --network none; see README.
// The fetch substitute captures native SDK serialization without model I/O.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  CONVERTER_PATH,
  installBeamReasoningCompatibility,
  prepareNativeSource,
  ORIGINAL_SHA256,
  PATCHED_SHA256,
  VERSION,
} = require("./beam-reasoning-compat.cjs");
const nativeOriginal = fs.readFileSync(CONVERTER_PATH, "utf8");
assert.equal(
  crypto.createHash("sha256").update(nativeOriginal).digest("hex"),
  ORIGINAL_SHA256
);
const firstCompatibility = installBeamReasoningCompatibility();
assert.equal(firstCompatibility.changed, true);
assert.equal(firstCompatibility.sha256, PATCHED_SHA256);
const repeatedCompatibility = installBeamReasoningCompatibility();
assert.equal(repeatedCompatibility.changed, false);
assert.throws(() => prepareNativeSource(nativeOriginal, "4.2.8"), {
  message: "NATIVE_REASONING_VERSION_MISMATCH",
});
for (const changedSource of [
  `${nativeOriginal}\n`,
  `${fs.readFileSync(CONVERTER_PATH, "utf8")}\n`,
]) {
  assert.throws(() => prepareNativeSource(changedSource, VERSION), {
    message: "NATIVE_REASONING_SOURCE_MISMATCH",
  });
}
const r = require("node:module").createRequire("/app/eve/native-contract.cjs");
r("module-alias")({ base: "/app/api" });
const api = r("@librechat/api");
const agents = r("@librechat/agents");
const dp = r("librechat-data-provider");
const yaml = r("js-yaml");
const { HumanMessage, ToolMessage } = r("@langchain/core/messages");
const { validateRequest } = require("./gateway-guard.cjs");
const source = fs.readFileSync(path.join(__dirname, "librechat.yaml"), "utf8");
const config = yaml.load(source);
const BOOT_PATTERN = /id="deployment-theme-boot">([\s\S]*?)<\/script>/;
const SEMANTIC_STATUS_PATTERN = /error|warning|destructive/;
const timer = setTimeout(() => {
  console.error("NATIVE_CONTRACT_TIMEOUT");
  process.exit(1);
}, 20_000);

async function nativeModel(endpoint, fetcher, maxRetries = 0) {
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
  return agents.initializeModel({
    clientOptions: {
      ...options.llmConfig,
      configuration: { ...options.configOptions, fetch: fetcher },
      maxRetries,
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
}

async function captureRequest(
  endpoint,
  input = "Public synthetic wire validation"
) {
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
  const model = await nativeModel(endpoint, fetcher);
  // Only wait for the actual request at the fetch boundary, never generation.
  model.invoke(input).catch(rejectCapture);
  const payload = await captured;
  assert.equal(calls, 1);
  return payload;
}

const SYNTHETIC_REASONING =
  "Synthetic context used to request a registry result.";
async function captureToolContinuation(endpoint) {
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
    const payload = JSON.parse(init.body);
    validateRequest(payload);
    if (calls === 2) {
      resolveCapture(payload);
      return Promise.reject(new Error("SYNTHETIC_CAPTURE_COMPLETE"));
    }
    assert.equal(calls, 1);
    const base = {
      created: 0,
      id: "synthetic",
      model: "reflection/beam-free",
      object: "chat.completion.chunk",
    };
    const events = [
      {
        ...base,
        choices: [
          {
            delta: {
              reasoning_content: SYNTHETIC_REASONING,
              role: "assistant",
            },
            finish_reason: null,
            index: 0,
          },
        ],
      },
      {
        ...base,
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  function: {
                    arguments: "{}",
                    name: "eve_registry_mcp_eve_factory",
                  },
                  id: "call_synthetic_registry",
                  index: 0,
                  type: "function",
                },
              ],
            },
            finish_reason: null,
            index: 0,
          },
        ],
      },
      {
        ...base,
        choices: [{ delta: {}, finish_reason: "tool_calls", index: 0 }],
        usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 },
      },
    ];
    return Promise.resolve(
      new Response(
        events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" }, status: 200 }
      )
    );
  };
  const model = await nativeModel(endpoint, fetcher);
  const user = new HumanMessage("Public synthetic registry request");
  let first;
  // Accumulate actual native stream chunks; no provider or tool is invoked.
  for await (const chunk of await model.stream([user])) {
    first = first ? first.concat(chunk) : chunk;
    if (
      first.additional_kwargs.reasoning_content === SYNTHETIC_REASONING &&
      first.tool_calls?.[0]?.id === "call_synthetic_registry"
    ) {
      break;
    }
  }
  assert.equal(first.additional_kwargs.reasoning_content, SYNTHETIC_REASONING);
  const tool = new ToolMessage({
    content: "Synthetic registry available.",
    tool_call_id: "call_synthetic_registry",
  });
  model.invoke([user, first, tool]).catch(rejectCapture);
  const payload = await captured;
  assert.equal(calls, 2);
  const assistant = payload.messages.find(
    (message) => message.role === "assistant"
  );
  assert.equal(assistant.tool_calls[0].id, "call_synthetic_registry");
  assert.equal(payload.messages.at(-1).tool_call_id, "call_synthetic_registry");
  return assistant;
}

async function verifyNonRetryableError(endpoint) {
  let calls = 0;
  const model = await nativeModel(
    endpoint,
    () => {
      calls += 1;
      return Promise.resolve(
        Response.json(
          {
            error: { message: "GATEWAY_HTTP_400", type: "eve_gateway_policy" },
          },
          { status: 400 }
        )
      );
    },
    6
  );
  await assert.rejects(
    model.invoke("Synthetic request rejection"),
    (error) => error.status === 400
  );
  assert.equal(calls, 1);
}

async function verifyPlainHistory(endpoint) {
  const receivedReasoning =
    "Synthetic provider reasoning for an ordinary answer.";
  const stored = [
    {
      content: [{ text: "Synthetic first question.", type: "text" }],
      role: "user",
    },
    {
      content: [
        { think: receivedReasoning, type: "think" },
        { text: "Synthetic first answer.", type: "text" },
      ],
      role: "assistant",
    },
    { content: [{ text: "Synthetic follow-up.", type: "text" }], role: "user" },
  ];
  const formatterOptions = {
    legacyContent: true,
    preserveReasoningContent: api.shouldReplayReasoningContent({
      includeReasoningHistory: endpoint.customParams.includeReasoningHistory,
      provider: "Vercel Free",
    }),
  };
  const formatted = agents.formatAgentMessages(
    stored,
    {},
    undefined,
    undefined,
    formatterOptions
  ).messages;
  assert.equal(
    formatted[1].additional_kwargs.reasoning_content,
    receivedReasoning
  );
  const actual = await captureRequest(endpoint, formatted);
  assert.equal(actual.messages[1].reasoning_content, receivedReasoning);
  assert.equal(actual.messages[1].content, "Synthetic first answer.");
  const converter = require(CONVERTER_PATH)._convertMessagesToOpenAIParams;
  for (const otherModel of [
    "unrelated/model",
    "reflection/beam",
    "reflection/beam-free-other",
  ]) {
    const other = converter(formatted, otherModel, {
      includeReasoningContent: true,
    });
    assert.equal(Object.hasOwn(other[1], "reasoning_content"), false);
  }
  const optedOut = converter(formatted, "reflection/beam-free", {
    includeReasoningContent: false,
  });
  assert.equal(Object.hasOwn(optedOut[1], "reasoning_content"), false);
  const withoutReasoning = structuredClone(stored);
  withoutReasoning[1].content = [
    { text: "Synthetic first answer.", type: "text" },
  ];
  const incomplete = agents.formatAgentMessages(
    withoutReasoning,
    {},
    undefined,
    undefined,
    formatterOptions
  ).messages;
  const missing = await captureRequest(endpoint, incomplete);
  assert.equal(Object.hasOwn(missing.messages[1], "reasoning_content"), false);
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
  const omittedReasoning = await captureToolContinuation({
    ...endpoint,
    customParams: {
      ...endpoint.customParams,
      includeReasoningContent: false,
      includeReasoningHistory: false,
    },
  });
  assert.equal(Object.hasOwn(omittedReasoning, "reasoning_content"), false);
  const continuation = await captureToolContinuation(endpoint);
  assert.equal(continuation.reasoning_content, SYNTHETIC_REASONING);
  await verifyNonRetryableError(endpoint);
  await verifyPlainHistory(endpoint);
  verifyTheme();
  console.log(
    JSON.stringify({
      afterKeys: Object.keys(fixed),
      beforeKeys: Object.keys(original),
      blackCanvasWhiteText: true,
      missingReasoningNotInvented: true,
      modelCalls: 0,
      native400RequestCount: 1,
      nativeCompatibilityIdempotent: true,
      nativeConverterSha256: PATCHED_SHA256,
      nativePlainHistoryReplay: true,
      nativeReasoningReplay: true,
      nativeRequestAccepted: true,
      nativeThemeBothModes: true,
      originalRejected: true,
      otherModelsUnchanged: true,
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
