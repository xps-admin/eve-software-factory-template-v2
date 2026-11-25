"use strict";
const http = require("node:http");
const { Readable } = require("node:stream");
const MODEL = "reflection/beam-free";
const UPSTREAM = "https://ai-gateway.vercel.sh/v1";
const DECIMAL_ZERO = /^0(?:\.0+)?$/;
const FUNCTION_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const ALLOWED = new Set([
  "model",
  "messages",
  "stream",
  "stream_options",
  "max_tokens",
  "max_completion_tokens",
  "temperature",
  "top_p",
  "stop",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "response_format",
  "seed",
  "frequency_penalty",
  "presence_penalty",
  "reasoning_effort",
]);

async function freeModel(fetcher = fetch) {
  const response = await fetcher(`${UPSTREAM}/models`, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error("MODEL_CATALOG_UNAVAILABLE");
  }
  const catalog = (await response.json()).data;
  if (!Array.isArray(catalog)) {
    throw new Error("FREE_MODEL_UNAVAILABLE");
  }
  const candidates = catalog.filter((entry) => entry.id === MODEL);
  if (candidates.length !== 1) {
    throw new Error("FREE_MODEL_UNAVAILABLE");
  }
  const [model] = candidates;
  const prices = model?.pricing;
  if (
    !prices ||
    typeof prices !== "object" ||
    Array.isArray(prices) ||
    prices.input === undefined ||
    prices.output === undefined ||
    !Object.values(prices).every(
      (price) =>
        (typeof price === "number" && price === 0 && !Object.is(price, -0)) ||
        (typeof price === "string" &&
          price.trim() === price &&
          DECIMAL_ZERO.test(price))
    )
  ) {
    throw new Error("FREE_MODEL_UNAVAILABLE");
  }
  return model;
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clientFunction(tool) {
  if (
    !record(tool) ||
    tool.type !== "function" ||
    Object.keys(tool).some((key) => !["type", "function"].includes(key)) ||
    !record(tool.function)
  ) {
    return false;
  }
  const definition = tool.function;
  return (
    typeof definition.name === "string" &&
    FUNCTION_NAME.test(definition.name) &&
    Object.keys(definition).every((key) =>
      ["name", "description", "parameters", "strict"].includes(key)
    ) &&
    (definition.description === undefined ||
      typeof definition.description === "string") &&
    (definition.parameters === undefined || record(definition.parameters)) &&
    (definition.strict === undefined || typeof definition.strict === "boolean")
  );
}

function validateTools(body) {
  if (
    body.tools !== undefined &&
    (!Array.isArray(body.tools) ||
      body.tools.length > 64 ||
      !body.tools.every(clientFunction))
  ) {
    throw new Error("SERVER_TOOLS_NOT_ALLOWED");
  }
  const choice = body.tool_choice;
  if (choice === undefined || ["none", "auto", "required"].includes(choice)) {
    return;
  }
  if (
    !record(choice) ||
    choice.type !== "function" ||
    Object.keys(choice).some((key) => !["type", "function"].includes(key)) ||
    !record(choice.function) ||
    Object.keys(choice.function).length !== 1 ||
    typeof choice.function.name !== "string" ||
    !FUNCTION_NAME.test(choice.function.name) ||
    !body.tools?.some((tool) => tool.function.name === choice.function.name)
  ) {
    throw new Error("SERVER_TOOLS_NOT_ALLOWED");
  }
}

function validateRequest(body) {
  if (!body || body.model !== MODEL || !Array.isArray(body.messages)) {
    throw new Error("MODEL_NOT_ALLOWED");
  }
  if (Object.keys(body).some((key) => !ALLOWED.has(key))) {
    throw new Error("REQUEST_OPTION_NOT_ALLOWED");
  }
  validateTools(body);
  const limits = [body.max_tokens, body.max_completion_tokens].filter(
    (limit) => limit !== undefined && limit !== null
  );
  if (
    limits.some(
      (limit) => !Number.isInteger(limit) || limit < 1 || limit > 8192
    )
  ) {
    throw new Error("OUTPUT_LIMIT_EXCEEDED");
  }
  return {
    ...body,
    model: MODEL,
    ...(limits.length === 0 ? { max_tokens: 4096 } : {}),
  };
}

function fail(res, status, code) {
  if (!res.headersSent) {
    res.writeHead(status, { "Content-Type": "application/json" });
  }
  res.end(
    JSON.stringify({ error: { message: code, type: "eve_gateway_policy" } })
  );
}

async function readPayload(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) {
      throw new Error("REQUEST_TOO_LARGE");
    }
    chunks.push(chunk);
  }
  return validateRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

function factoryRelay(env = process.env) {
  if (env.EVE_FACTORY_GATEWAY !== "1") {
    throw new Error("FACTORY_RELAY_NOT_CONFIGURED");
  }
  const base = new URL(env.EVE_BASE_URL || "");
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error("INVALID_FACTORY_RELAY_URL");
  }
  if (
    typeof env.FACTORY_INTAKE_TOKEN !== "string" ||
    env.FACTORY_INTAKE_TOKEN.length < 32
  ) {
    throw new Error("FACTORY_RELAY_AUTH_MISSING");
  }
  return {
    headers: {
      Authorization: `Bearer ${env.FACTORY_INTAKE_TOKEN}`,
      "Content-Type": "application/json",
      ...(env.VERCEL_AUTOMATION_BYPASS_SECRET
        ? { "x-vercel-protection-bypass": env.VERCEL_AUTOMATION_BYPASS_SECRET }
        : {}),
    },
    url: new URL("/chat/v1/chat/completions", base),
  };
}

async function forwardCompletion(req, res, fetcher) {
  const payload = await readPayload(req);
  await freeModel(fetcher);
  const relay = factoryRelay();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 180_000);
  res.on("close", () => {
    clearTimeout(timeout);
    abort.abort();
  });
  const upstream = await fetcher(relay.url, {
    body: JSON.stringify(payload),
    headers: relay.headers,
    method: "POST",
    redirect: "error",
    signal: abort.signal,
  });
  if (!upstream.ok) {
    await upstream.body?.cancel();
    clearTimeout(timeout);
    return fail(res, upstream.status, `GATEWAY_HTTP_${upstream.status}`);
  }
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": upstream.headers.get("content-type") || "application/json",
  });
  Readable.fromWeb(upstream.body)
    .on("error", () => res.destroy())
    .pipe(res);
}

const ERROR_STATUS = {
  FACTORY_RELAY_AUTH_MISSING: 503,
  FACTORY_RELAY_NOT_CONFIGURED: 503,
  FREE_MODEL_UNAVAILABLE: 503,
  INVALID_FACTORY_RELAY_URL: 503,
  MODEL_CATALOG_UNAVAILABLE: 503,
  MODEL_NOT_ALLOWED: 400,
  OUTPUT_LIMIT_EXCEEDED: 400,
  REQUEST_OPTION_NOT_ALLOWED: 400,
  REQUEST_TOO_LARGE: 413,
  SERVER_TOOLS_NOT_ALLOWED: 400,
};

function createServer(fetcher = fetch) {
  return http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer eve-local-gateway") {
      return fail(res, 401, "UNAUTHORIZED");
    }
    if (
      !["GET /v1/models", "POST /v1/chat/completions"].includes(
        `${req.method} ${req.url}`
      )
    ) {
      return fail(res, 404, "NOT_FOUND");
    }
    try {
      if (req.method === "GET") {
        const model = await freeModel(fetcher);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ data: [model], object: "list" }));
      }
      await forwardCompletion(req, res, fetcher);
    } catch (error) {
      const code = Object.hasOwn(ERROR_STATUS, error.message)
        ? error.message
        : "GATEWAY_REQUEST_FAILED";
      fail(res, ERROR_STATUS[code] || 503, code);
    }
  });
}
module.exports = {
  createServer,
  factoryRelay,
  freeModel,
  MODEL,
  validateRequest,
};
if (require.main === module) {
  createServer().listen(3081, "127.0.0.1");
}
