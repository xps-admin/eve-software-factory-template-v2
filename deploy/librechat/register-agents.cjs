"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { Constants } = require("librechat-data-provider");
const roster = require("./agents.json");
const { verifyAgent, verifyTeam } = require("./registry-policy.cjs");
const ORIGIN = `http://127.0.0.1:${process.env.PORT || 3080}`;
const SAFE_ERROR = /^[A-Z0-9_]+$/;

async function request(route, method, body, token) {
  const response = await fetch(`${ORIGIN}${route}`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    method: method || "GET",
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`REGISTRY_HTTP_${response.status}`);
  }
  return response.json();
}

(async () => {
  if (!process.env.EVE_OWNER_PASSWORD) {
    console.log(
      "EVE registry bootstrap credential removed; existing agents preserved."
    );
    return;
  }
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: The bounded startup probe depends on the previous failed attempt.
      await request("/api/config");
      ready = true;
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  if (!ready) {
    throw new Error("CHAT_STARTUP_TIMEOUT");
  }
  const login = await request("/api/auth/login", "POST", {
    email: process.env.EVE_OWNER_EMAIL,
    password: process.env.EVE_OWNER_PASSWORD,
  });
  if (!login.token) {
    throw new Error("OWNER_LOGIN_FAILED");
  }
  const { token } = login;
  const existing =
    (await request("/api/agents?limit=100", "GET", undefined, token)).data ||
    [];
  if (!Constants.mcp_delimiter) {
    throw new Error("MCP_TOOL_DELIMITER_UNAVAILABLE");
  }
  const records = [];
  for (const definition of roster) {
    const found = existing.filter(
      (candidate) => candidate.name === definition.name
    );
    if (found.length > 1) {
      throw new Error("DUPLICATE_AGENT_NAME");
    }
    let [agent] = found;
    if (!agent) {
      // biome-ignore lint/performance/noAwaitInLoops: Register and verify each agent before linking IDs into Foreman's roster.
      agent = await request(
        "/api/agents",
        "POST",
        {
          description: definition.description,
          instructions: definition.instructions,
          model: "reflection/beam-free",
          model_parameters: { max_tokens: 4096, temperature: 0.2 },
          name: definition.name,
          provider: "Vercel Free",
          recursion_limit: 12,
          tools: definition.tools.map(
            (name) => `${name}${Constants.mcp_delimiter}eve_factory`
          ),
        },
        token
      );
    }
    if (!agent.id) {
      throw new Error("AGENT_ID_MISSING");
    }
    const full = await request(
      `/api/agents/${encodeURIComponent(agent.id)}/expanded`,
      "GET",
      undefined,
      token
    );
    verifyAgent(full, definition, Constants.mcp_delimiter);
    records.push({
      id: agent.id,
      key: definition.key,
      name: definition.name,
      tools: full.tools,
    });
  }
  const foreman = records.find((agent) => agent.key === "foreman");
  const specialistIds = records
    .filter((agent) => agent.key !== "foreman")
    .map((agent) => agent.id);
  await request(
    `/api/agents/${encodeURIComponent(foreman.id)}`,
    "PATCH",
    {
      subagents: {
        agent_ids: specialistIds,
        allowSelf: false,
        enabled: true,
        shareFiles: false,
      },
    },
    token
  );
  const verifiedForeman = await request(
    `/api/agents/${encodeURIComponent(foreman.id)}/expanded`,
    "GET",
    undefined,
    token
  );
  verifyTeam(verifiedForeman.subagents, specialistIds);
  await fs.writeFile(
    path.join(__dirname, "registration-receipt.json"),
    JSON.stringify(
      {
        agents: records,
        controller: process.env.EVE_BASE_URL,
        registeredAt: new Date().toISOString(),
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
  console.log(
    `EVE registry verified: ${records.length} named agents; Foreman delegates to ${records.length - 1} specialists.`
  );
})().catch((error) => {
  console.error(
    "EVE registry bootstrap failed:",
    SAFE_ERROR.test(error.message) ? error.message : "REGISTRY_ERROR"
  );
  process.exitCode = 1;
});
