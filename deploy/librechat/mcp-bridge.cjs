"use strict";
const readline = require("node:readline");
const crypto = require("node:crypto");
const roster = require("./agents.json");
const SAFE_ERROR = /^[A-Z0-9_]+$/;
const TICKET_ID = /^[A-Za-z0-9_-]{1,200}$/;
const LINE_BREAK = /[\r\n]/;
const OWNER_BLOCKERS = new Set([
  "OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED",
  "OWNER_EXECUTOR_DISABLED",
  "OWNER_EXECUTOR_CONFIGURATION_INVALID",
  "OWNER_DESKTOP_CONNECTOR_NOT_CONFIGURED",
]);
const definitions = [
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
      readOnlyHint: false,
    },
    description:
      "Foreman only: submit an explicitly authorized engineering objective to the existing EVE factory. For an explicit Codex Cloud request, set execution to {backend:owner-codex, issueNumber:the authorized Ready target issue}; never omit that selector or substitute native Beam. Reuse the same requestKey when retrying. Disabled/unverified owner execution must be reported as blocked. Acceptance is queued work, not completed execution.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        body: { maxLength: 20_000, minLength: 1, type: "string" },
        execution: {
          additionalProperties: false,
          properties: {
            backend: { const: "owner-codex", type: "string" },
            issueNumber: {
              maximum: 2_147_483_647,
              minimum: 1,
              type: "integer",
            },
          },
          required: ["backend", "issueNumber"],
          type: "object",
        },
        requestKey: { maxLength: 128, minLength: 8, type: "string" },
        title: { maxLength: 240, minLength: 1, type: "string" },
      },
      required: ["title", "body", "requestKey"],
      type: "object",
    },
    name: "eve_submit_ticket",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
      readOnlyHint: true,
    },
    description:
      "Read a ticket receipt using its opaque EVE ticket ID. Report the actual state and evidence links. This does not start or schedule work.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        ticketId: { maxLength: 200, minLength: 1, type: "string" },
      },
      required: ["ticketId"],
      type: "object",
    },
    name: "eve_get_ticket",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Read the configured chat team and its execution boundaries. Registration is not a claim that a worker is running.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "eve_registry",
  },
];

function authorize(env) {
  const email = env.EVE_CHAT_USER_EMAIL?.toLowerCase();
  if (
    !email ||
    email !== env.EVE_ALLOWED_CHAT_EMAIL?.toLowerCase() ||
    !env.EVE_CHAT_USER_ID ||
    env.EVE_CHAT_USER_ID.includes("{{")
  ) {
    throw new Error("CHAT_OWNER_REQUIRED");
  }
}
function validatedExecution(value) {
  if (value === undefined) {
    return;
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    value.backend !== "owner-codex" ||
    !Number.isSafeInteger(value.issueNumber) ||
    value.issueNumber < 1 ||
    value.issueNumber > 2_147_483_647 ||
    Object.keys(value).some((key) => !["backend", "issueNumber"].includes(key))
  ) {
    throw new Error("INVALID_OWNER_EXECUTION");
  }
  return { backend: "owner-codex", issueNumber: value.issueNumber };
}
async function factoryHttpError(response) {
  let code;
  if (typeof response.text === "function") {
    const errorText = await response.text();
    if (errorText.length <= 4096) {
      try {
        ({ code } = JSON.parse(errorText));
      } catch {
        /* Unknown response remains a generic HTTP error. */
      }
    }
  }
  return new Error(
    OWNER_BLOCKERS.has(code) ? code : `FACTORY_HTTP_${response.status}`
  );
}
async function callTool(name, args, env = process.env, fetcher = fetch) {
  authorize(env);
  if (name === "eve_registry") {
    return {
      agents: roster.map(({ key, name: agentName, description }) => ({
        description,
        executionState: "not checked",
        key,
        name: agentName,
        registration: "configured",
      })),
      codingWorker: {
        configuredPath: "Owner-side ChatGPT-authenticated Codex on JARVIS",
        executionState: "unverified until actual runtime receipts",
      },
      executionController: "EVE Foreman V2",
    };
  }
  const base = new URL(env.EVE_BASE_URL || "");
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error("INVALID_FACTORY_URL");
  }
  if (!env.FACTORY_INTAKE_TOKEN || env.FACTORY_INTAKE_TOKEN.length < 32) {
    throw new Error("FACTORY_AUTH_NOT_CONFIGURED");
  }
  const headers = {
    Authorization: `Bearer ${env.FACTORY_INTAKE_TOKEN}`,
    "Content-Type": "application/json",
  };
  if (env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    headers["x-vercel-protection-bypass"] = env.VERCEL_AUTOMATION_BYPASS_SECRET;
  }
  let path;
  let options;
  if (name === "eve_get_ticket") {
    if (typeof args.ticketId !== "string" || !TICKET_ID.test(args.ticketId)) {
      throw new Error("INVALID_TICKET_ID");
    }
    path = `/intake/v1/tickets/${encodeURIComponent(args.ticketId)}`;
    options = { method: "GET" };
  } else if (name === "eve_submit_ticket") {
    const execution = validatedExecution(args.execution);
    if (
      typeof args.title !== "string" ||
      args.title.trim().length < 1 ||
      args.title.length > 240 ||
      LINE_BREAK.test(args.title) ||
      typeof args.body !== "string" ||
      args.body.length < 1 ||
      args.body.length > 20_000 ||
      typeof args.requestKey !== "string" ||
      args.requestKey.length < 8 ||
      args.requestKey.length > 128 ||
      Object.keys(args).some(
        (key) => !["title", "body", "requestKey", "execution"].includes(key)
      )
    ) {
      throw new Error("INVALID_TICKET_INPUT");
    }
    const identity = crypto
      .createHash("sha256")
      .update(`${env.EVE_CHAT_USER_ID}:${args.requestKey}`)
      .digest("hex");
    path = "/intake/v1/tickets";
    options = {
      body: JSON.stringify({
        body: args.body,
        ...(execution ? { execution } : {}),
        externalId: `librechat:${identity}`,
        title: args.title,
      }),
      method: "POST",
    };
  } else {
    throw new Error("UNKNOWN_TOOL");
  }
  const response = await fetcher(new URL(path, base), {
    ...options,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw await factoryHttpError(response);
  }
  const text = await response.text();
  if (text.length > 1024 * 1024) {
    throw new Error("FACTORY_RESPONSE_TOO_LARGE");
  }
  return JSON.parse(text);
}

async function handle(message) {
  if (message.id === undefined) {
    return null;
  }
  const ok = (result) => ({ id: message.id, jsonrpc: "2.0", result });
  if (message.method === "initialize") {
    return ok({
      capabilities: { tools: {} },
      protocolVersion: "2024-11-05",
      serverInfo: { name: "eve-factory", version: "1.0.0" },
    });
  }
  if (message.method === "ping") {
    return ok({});
  }
  if (message.method === "tools/list") {
    return ok({ tools: definitions });
  }
  if (message.method === "tools/call") {
    try {
      return ok({
        content: [
          {
            text: JSON.stringify(
              await callTool(
                message.params.name,
                message.params.arguments || {}
              )
            ),
            type: "text",
          },
        ],
      });
    } catch (error) {
      return ok({
        content: [
          {
            text: SAFE_ERROR.test(error.message)
              ? error.message
              : "FACTORY_REQUEST_FAILED",
            type: "text",
          },
        ],
        isError: true,
      });
    }
  }
  return {
    error: { code: -32_601, message: "Method not found" },
    id: message.id,
    jsonrpc: "2.0",
  };
}
module.exports = { authorize, callTool, definitions, handle };
if (require.main === module) {
  readline
    .createInterface({
      crlfDelay: Number.POSITIVE_INFINITY,
      input: process.stdin,
    })
    .on("line", async (line) => {
      try {
        const answer = await handle(JSON.parse(line));
        if (answer) {
          process.stdout.write(`${JSON.stringify(answer)}\n`);
        }
      } catch {
        process.stdout.write(
          `${JSON.stringify({ error: { code: -32_700, message: "Parse error" }, id: null, jsonrpc: "2.0" })}\n`
        );
      }
    });
}
