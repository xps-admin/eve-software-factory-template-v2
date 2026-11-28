"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  factoryRelay,
  freeModel,
  validateRequest,
} = require("./gateway-guard.cjs");
const { callTool } = require("./mcp-bridge.cjs");
const { prepareNativeSource } = require("./beam-reasoning-compat.cjs");
const {
  classifyPrivateAclRepair,
  classifyRepairTeam,
  getRepairTeamDiagnostic,
  repairPrivateRoster,
  getPrivateAclDiagnostic,
  verifyAgent,
  verifyTeam,
  verifyPrivateAcl,
} = require("./registry-policy.cjs");
const model = (pricing) => () =>
  Promise.resolve({
    json: () =>
      Promise.resolve({ data: [{ id: "reflection/beam-free", pricing }] }),
    ok: true,
  });

test("gateway fails closed for a missing model or any nonzero price", async () => {
  await freeModel(model({ input: "0", output: "0" }));
  await assert.rejects(freeModel(model({ input: "0", output: "0.000001" })), {
    message: "FREE_MODEL_UNAVAILABLE",
  });
  await assert.rejects(
    freeModel(model({ fee: "1", input: "0", output: "0" })),
    { message: "FREE_MODEL_UNAVAILABLE" }
  );
  await assert.rejects(freeModel(model({ input: "0" })), {
    message: "FREE_MODEL_UNAVAILABLE",
  });
  await Promise.all(
    [
      false,
      true,
      null,
      "",
      " ",
      "NaN",
      "1e-400",
      "0x0",
      "0\n",
      "0\r\n",
      "-0",
      -0,
      Number.POSITIVE_INFINITY,
    ].map((input) =>
      assert.rejects(freeModel(model({ input, output: "0" })), {
        message: "FREE_MODEL_UNAVAILABLE",
      })
    )
  );
  await assert.rejects(
    freeModel(() =>
      Promise.resolve({ json: () => Promise.resolve({ data: [] }), ok: true })
    ),
    { message: "FREE_MODEL_UNAVAILABLE" }
  );
  await assert.rejects(
    freeModel(() =>
      Promise.resolve({
        json: () =>
          Promise.resolve({
            data: [
              {
                id: "reflection/beam-free",
                pricing: { input: "0", output: "0" },
              },
              {
                id: "reflection/beam-free",
                pricing: { input: "1", output: "1" },
              },
            ],
          }),
        ok: true,
      })
    ),
    { message: "FREE_MODEL_UNAVAILABLE" }
  );
});

test("paid model identifiers and routing overrides cannot reach the gateway", () => {
  assert.throws(
    () => validateRequest({ messages: [], model: "openai/gpt-5" }),
    { message: "MODEL_NOT_ALLOWED" }
  );
  assert.throws(
    () =>
      validateRequest({
        messages: [],
        model: "reflection/beam-free",
        providerOptions: { gateway: { models: ["paid"] } },
      }),
    { message: "REQUEST_OPTION_NOT_ALLOWED" }
  );
  assert.throws(
    () =>
      validateRequest({
        max_tokens: 100_000,
        messages: [],
        model: "reflection/beam-free",
      }),
    { message: "OUTPUT_LIMIT_EXCEEDED" }
  );
  assert.equal(
    validateRequest({ messages: [], model: "reflection/beam-free" }).max_tokens,
    4096
  );
});

const ownerEnv = {
  EVE_ALLOWED_CHAT_EMAIL: "owner@example.test",
  EVE_BASE_URL: "https://factory.example.test",
  EVE_CHAT_USER_EMAIL: "owner@example.test",
  EVE_CHAT_USER_ID: "owner-id",
  EVE_OWNER_EMAIL: "owner@example.test",
  FACTORY_INTAKE_TOKEN: "test-token-with-at-least-thirty-two-characters",
  VERCEL_AUTOMATION_BYPASS_SECRET: "synthetic-bypass",
};

test("bridge rejects another chat user before contacting the factory", async () => {
  let called = false;
  await assert.rejects(
    callTool(
      "eve_get_ticket",
      { ticketId: "ticket_1" },
      { ...ownerEnv, EVE_CHAT_USER_EMAIL: "other@example.test" },
      () => {
        called = true;
        return Promise.reject(new Error("UNEXPECTED_CALL"));
      }
    ),
    { message: "CHAT_OWNER_REQUIRED" }
  );
  assert.equal(called, false);
});

test("bridge preserves authorization, caller-bound idempotency and the actual receipt", async () => {
  const requests = [];
  const fetcher = (url, options) => {
    requests.push({ options, url: String(url) });
    return Promise.resolve({
      ok: true,
      text: () =>
        Promise.resolve(
          JSON.stringify({ status: "queued", ticketId: "ticket_1" })
        ),
    });
  };
  const args = {
    body: "No real work.",
    requestKey: "synthetic-001",
    title: "Synthetic verification",
  };
  const result = await callTool("eve_submit_ticket", args, ownerEnv, fetcher);
  await callTool("eve_submit_ticket", args, ownerEnv, fetcher);
  await callTool(
    "eve_submit_ticket",
    args,
    { ...ownerEnv, EVE_CHAT_USER_ID: "second-owner-id" },
    fetcher
  );
  assert.equal(result.status, "queued");
  assert.equal(
    requests[0].url,
    "https://factory.example.test/intake/v1/tickets"
  );
  assert.equal(
    requests[0].options.headers.Authorization,
    `Bearer ${ownerEnv.FACTORY_INTAKE_TOKEN}`
  );
  assert.equal(
    requests[0].options.headers["x-vercel-protection-bypass"],
    "synthetic-bypass"
  );
  assert.equal(
    JSON.parse(requests[0].options.body).externalId,
    JSON.parse(requests[1].options.body).externalId
  );
  assert.notEqual(
    JSON.parse(requests[0].options.body).externalId,
    JSON.parse(requests[2].options.body).externalId
  );
});

test("ticket status cannot be used for arbitrary paths and the bridge follows no redirects", async () => {
  await assert.rejects(
    callTool("eve_get_ticket", { ticketId: "../secrets" }, ownerEnv, () =>
      Promise.reject(new Error("UNEXPECTED_CALL"))
    ),
    { message: "INVALID_TICKET_ID" }
  );
  await callTool(
    "eve_get_ticket",
    { ticketId: "ticket_1" },
    ownerEnv,
    (url, options) => {
      assert.equal(
        String(url),
        "https://factory.example.test/intake/v1/tickets/ticket_1"
      );
      assert.equal(options.redirect, "error");
      assert.equal(options.method, "GET");
      return Promise.resolve({ ok: true, text: () => Promise.resolve("{}") });
    }
  );
});

test("registered specialists reject extra submit privileges and paid-provider drift", () => {
  const definition = { tools: ["eve_get_ticket", "eve_registry"] };
  const record = {
    model: "reflection/beam-free",
    provider: "Vercel Free",
    tools: ["eve_get_ticket_mcp_eve_factory", "eve_registry_mcp_eve_factory"],
  };
  verifyAgent(record, definition, "_mcp_");
  assert.throws(
    () =>
      verifyAgent(
        {
          ...record,
          tools: [...record.tools, "eve_submit_ticket_mcp_eve_factory"],
        },
        definition,
        "_mcp_"
      ),
    { message: "AGENT_TOOL_REGISTRATION_FAILED" }
  );
  assert.throws(
    () => verifyAgent({ ...record, model: "paid-model" }, definition, "_mcp_"),
    { message: "AGENT_PROVIDER_MISMATCH" }
  );
});

test("Foreman's saved team must match all eight specialist IDs and restrictive flags", () => {
  const expected = Array.from({ length: 8 }, (_, index) => `agent_${index}`);
  const config = {
    agent_ids: expected,
    allowSelf: false,
    enabled: true,
    shareFiles: false,
  };
  verifyTeam(config, expected);
  assert.throws(() => verifyTeam({ ...config, allowSelf: true }, expected), {
    message: "FOREMAN_TEAM_REGISTRATION_FAILED",
  });
  assert.throws(
    () => verifyTeam({ ...config, agent_ids: expected.slice(1) }, expected),
    { message: "FOREMAN_TEAM_REGISTRATION_FAILED" }
  );
  assert.throws(
    () =>
      verifyTeam(
        { ...config, agent_ids: [...expected.slice(1), expected[1]] },
        expected
      ),
    { message: "FOREMAN_TEAM_REGISTRATION_FAILED" }
  );
});

test("model transport uses only the configured authenticated EVE relay", () => {
  const relay = factoryRelay({ ...ownerEnv, EVE_FACTORY_GATEWAY: "1" });
  assert.equal(
    String(relay.url),
    "https://factory.example.test/chat/v1/chat/completions"
  );
  assert.equal(
    relay.headers.Authorization,
    `Bearer ${ownerEnv.FACTORY_INTAKE_TOKEN}`
  );
  assert.equal(relay.headers["x-vercel-protection-bypass"], "synthetic-bypass");
  assert.throws(() => factoryRelay(ownerEnv), {
    message: "FACTORY_RELAY_NOT_CONFIGURED",
  });
  assert.throws(
    () =>
      factoryRelay({
        ...ownerEnv,
        EVE_BASE_URL: "http://factory.example.test",
        EVE_FACTORY_GATEWAY: "1",
      }),
    { message: "INVALID_FACTORY_RELAY_URL" }
  );
  assert.throws(
    () =>
      factoryRelay({
        ...ownerEnv,
        EVE_FACTORY_GATEWAY: "1",
        FACTORY_INTAKE_TOKEN: "short",
      }),
    { message: "FACTORY_RELAY_AUTH_MISSING" }
  );
});

test("billable Gateway server tools are denied while ordinary MCP function tools remain available", () => {
  const base = { messages: [], model: "reflection/beam-free" };
  assert.throws(
    () =>
      validateRequest({
        ...base,
        tools: [{ type: "vercel:perplexity_search" }],
      }),
    { message: "SERVER_TOOLS_NOT_ALLOWED" }
  );
  assert.throws(
    () =>
      validateRequest({
        ...base,
        tool_choice: { type: "vercel:perplexity_search" },
      }),
    { message: "SERVER_TOOLS_NOT_ALLOWED" }
  );
  const tools = [
    {
      function: {
        description: "Read an authenticated ticket",
        name: "eve_get_ticket_mcp_eve_factory",
        parameters: {
          properties: { ticketId: { type: "string" } },
          required: ["ticketId"],
          type: "object",
        },
      },
      type: "function",
    },
  ];
  assert.deepEqual(validateRequest({ ...base, tools }).tools, tools);
  assert.deepEqual(
    validateRequest({
      ...base,
      tool_choice: {
        function: { name: "eve_get_ticket_mcp_eve_factory" },
        type: "function",
      },
      tools,
    }).tools,
    tools
  );
  assert.throws(
    () =>
      validateRequest({
        ...base,
        tools: [
          { ...tools[0], providerOptions: { gateway: { models: ["paid"] } } },
        ],
      }),
    { message: "SERVER_TOOLS_NOT_ALLOWED" }
  );
});

function simulateOwnerBootstrap({ role = "ADMIN", failIndex = false } = {}) {
  const calls = [];
  let complete;
  const completed = new Promise((resolve) => {
    complete = resolve;
  });
  const User = {
    countDocuments: () => {
      throw new Error("EXISTING_OWNER_MUST_NOT_BE_RECREATED");
    },
    findOne: async () => ({ role }),
    init: async () => {
      calls.push("index-start");
      await Promise.resolve();
      if (failIndex) {
        throw new Error("INDEX_INIT_FAILED");
      }
      calls.push("index-complete");
    },
  };
  const mongoose = {
    disconnect: async () => calls.push("disconnect"),
    models: { User },
  };
  const modules = {
    "@librechat/data-schemas": { createModels: () => ({ User }) },
    "/app/api/server/services/AuthService": {
      registerUser: () => {
        throw new Error("EXISTING_OWNER_MUST_NOT_BE_RECREATED");
      },
    },
    "/app/config/connect": async () => calls.push("connect"),
    "module-alias": () => undefined,
    mongoose,
    "node:path": require("node:path"),
  };
  require("node:vm").runInNewContext(
    require("node:fs").readFileSync(
      require("node:path").join(__dirname, "bootstrap-owner.cjs"),
      "utf8"
    ),
    {
      console: { error: () => undefined, log: () => undefined },
      process: {
        env: { EVE_OWNER_EMAIL: "jeremy@strategicmindsai.com" },
        exit: (code) => {
          complete({ calls, code });
        },
      },
      require: (name) => {
        if (!Object.hasOwn(modules, name)) {
          throw new Error("UNEXPECTED_BOOTSTRAP_IMPORT");
        }
        return modules[name];
      },
    }
  );
  return completed;
}

test("owner bootstrap preserves the existing admin and waits for indexes before a clean exit", async () => {
  const result = await simulateOwnerBootstrap();
  assert.equal(result.code, 0);
  assert.deepEqual(result.calls, [
    "connect",
    "index-start",
    "index-complete",
    "disconnect",
  ]);
});

test("owner bootstrap stops on role drift or unfinished index creation", async () => {
  const wrongRole = await simulateOwnerBootstrap({ role: "USER" });
  assert.equal(wrongRole.code, 1);
  assert.deepEqual(wrongRole.calls, ["connect", "disconnect"]);
  const failedIndex = await simulateOwnerBootstrap({ failIndex: true });
  assert.equal(failedIndex.code, 1);
  assert.deepEqual(failedIndex.calls, ["connect", "index-start", "disconnect"]);
});

test("native registry requires exactly two private owner grants and rejects broad access", () => {
  const roles = [
    { _id: "agent-role", permBits: 15, resourceType: "agent" },
    { _id: "remote-role", permBits: 15, resourceType: "remoteAgent" },
  ];
  const entries = roles.map((role) => ({
    grantedBy: "owner",
    permBits: 15,
    principalId: "owner",
    principalType: "user",
    resourceType: role.resourceType,
    roleId: role._id,
  }));
  const contract = { ownerId: "owner", principalType: "user", roles };
  verifyPrivateAcl(entries, contract);
  for (const invalid of [
    entries.slice(0, 1),
    [...entries, { ...entries[0], principalType: "public" }],
    [{ ...entries[0], principalId: "another-user" }, entries[1]],
    [{ ...entries[0], principalType: "group" }, entries[1]],
    [{ ...entries[0], permBits: 1 }, entries[1]],
    [{ ...entries[0], roleId: "wrong-role" }, entries[1]],
    [{ ...entries[0], expiredAt: new Date() }, entries[1]],
    [{ ...entries[0], inheritedFrom: "group-policy" }, entries[1]],
  ]) {
    assert.throws(() => verifyPrivateAcl(invalid, contract), {
      message: "AGENT_PRIVATE_OWNER_ACL_MISMATCH",
    });
  }
});

test("ACL failure diagnostics expose only bounded counts, types and mismatch booleans", () => {
  const marker = "PRIVATE_DIAGNOSTIC_MARKER";
  const roles = [
    { _id: "agent-role", permBits: 15, resourceType: "agent" },
    { _id: "remote-role", permBits: 15, resourceType: "remoteAgent" },
  ];
  const entries = roles.map((role) => ({
    grantedBy: "owner",
    permBits: 15,
    principalId: "owner",
    principalType: "user",
    resourceType: role.resourceType,
    roleId: role._id,
  }));
  const contract = { ownerId: "owner", principalType: "user", roles };
  const capture = (rows) => {
    let failure;
    assert.throws(
      () => {
        try {
          verifyPrivateAcl(rows, contract);
        } catch (error) {
          failure = error;
          throw error;
        }
      },
      { message: "AGENT_PRIVATE_OWNER_ACL_MISMATCH" }
    );
    return getPrivateAclDiagnostic(failure);
  };
  const altered = {
    expiredAt: marker,
    grantedBy: marker,
    inheritedFrom: marker,
    permBits: Number.POSITIVE_INFINITY,
    principalId: marker,
    principalType: marker,
    resourceType: marker,
    roleId: marker,
  };
  const diagnostic = capture([altered, entries[1]]);
  assert.equal(diagnostic.entryCount, 2);
  assert.equal(diagnostic.roleCount, 2);
  assert.deepEqual(diagnostic.inspectedExactMatchCounts, [0, 1]);
  assert.equal(diagnostic.inspectedUnexpectedRoleCount, 1);
  assert.equal(diagnostic.rows[0].principalMatchesOwner, false);
  assert.equal(diagnostic.rows[0].grantorMatchesOwner, false);
  assert.equal(diagnostic.rows[0].permissionsMatch, false);
  assert.equal(diagnostic.rows[0].hasExpiration, true);
  assert.equal(diagnostic.rows[0].hasInheritance, true);
  assert.equal(diagnostic.rows[0].fieldTypes.permBits, "number");
  assert.equal(JSON.stringify(diagnostic).includes(marker), false);
  const oversized = capture(Array.from({ length: 10_000 }, () => altered));
  assert.equal(oversized.entryCount, 10_000);
  assert.equal(oversized.inspectedEntryCount, 32);
  assert.equal(oversized.inspectionTruncated, true);
  assert.equal(oversized.rows.length, 4);
  assert.equal(JSON.stringify(oversized).includes(marker), false);
  const getter = {
    get roleId() {
      throw new Error(marker);
    },
  };
  assert.deepEqual(capture([getter, ...entries]), {
    diagnosticUnavailable: true,
  });
  const spoofed = new Error("AGENT_PRIVATE_OWNER_ACL_MISMATCH");
  spoofed.aclDiagnostic = { secret: marker };
  assert.equal(getPrivateAclDiagnostic(spoofed), undefined);
  assert.equal(getPrivateAclDiagnostic(marker), undefined);
});

function simulateStartup({
  compatibilityFailure = false,
  mobileFailure = false,
} = {}) {
  const { EventEmitter } = require("node:events");
  const processes = [];
  const calls = [];
  const fakeProcess = { env: {}, execPath: "node", on: () => undefined };
  const guard = new EventEmitter();
  guard.close = () => calls.push("guard-close");
  guard.listen = (_port, _host, callback) => {
    calls.push("guard-listen");
    callback();
  };
  require("node:vm").runInNewContext(
    require("node:fs").readFileSync(
      require("node:path").join(__dirname, "start.cjs"),
      "utf8"
    ),
    {
      console: { error: () => undefined, log: () => undefined },
      process: fakeProcess,
      require: (name) => {
        if (name === "./beam-reasoning-compat.cjs") {
          return {
            installBeamReasoningCompatibility: () => {
              calls.push("compatibility");
              if (compatibilityFailure) {
                throw new Error("NATIVE_REASONING_SOURCE_MISMATCH");
              }
              return { sha256: "synthetic", version: "4.2.7" };
            },
          };
        }
        if (name === "./mobile-compat.cjs") {
          return {
            installMobileCompatibility: () => {
              calls.push("mobile");
              if (mobileFailure) {
                throw new Error("MOBILE_INDEX_SOURCE_MISMATCH");
              }
              return {
                sha256: { "index.html": "synthetic" },
                version: "pwa-1",
              };
            },
          };
        }
        if (name === "./gateway-guard.cjs") {
          return { createServer: () => guard };
        }
        if (name === "node:child_process") {
          return {
            spawn: (_executable, args) => {
              const child = new EventEmitter();
              child.kill = () => calls.push("child-kill");
              processes.push({ child, file: args[0] });
              return child;
            },
          };
        }
        throw new Error("UNEXPECTED_STARTUP_IMPORT");
      },
      setTimeout: () => ({ unref: () => undefined }),
    }
  );
  return { calls, fakeProcess, processes };
}
test("web and model listeners wait for verified native registration", () => {
  const simulation = simulateStartup();
  assert.deepEqual(
    simulation.processes.map((p) => p.file),
    ["/app/eve/bootstrap-owner.cjs"]
  );
  simulation.processes[0].child.emit("exit", 0);
  assert.equal(simulation.processes[1].file, "/app/eve/register-agents.cjs");
  assert.deepEqual(simulation.calls, ["compatibility", "mobile"]);
  simulation.processes[1].child.emit("exit", 0);
  assert.deepEqual(simulation.calls, [
    "compatibility",
    "mobile",
    "guard-listen",
  ]);
  assert.equal(simulation.processes[2].file, "/app/api/server/index.js");
});
test("failed native registration retains a failure exit and never opens the backend", () => {
  const simulation = simulateStartup();
  simulation.processes[0].child.emit("exit", 0);
  simulation.processes[1].child.emit("exit", 1);
  assert.equal(simulation.fakeProcess.exitCode, 1);
  assert.equal(simulation.processes.length, 2);
  assert.deepEqual(simulation.calls, ["compatibility", "mobile"]);
});
test("an incompatible native reasoning converter stops before owner setup or listeners", () => {
  const simulation = simulateStartup({ compatibilityFailure: true });
  assert.equal(simulation.fakeProcess.exitCode, 1);
  assert.equal(simulation.processes.length, 0);
  assert.deepEqual(simulation.calls, ["compatibility"]);
});

test("incompatible mobile assets stop before owner setup, registration or listeners", () => {
  const simulation = simulateStartup({ mobileFailure: true });
  assert.equal(simulation.fakeProcess.exitCode, 1);
  assert.equal(simulation.processes.length, 0);
  assert.deepEqual(simulation.calls, ["compatibility", "mobile"]);
});

test("native reasoning compatibility rejects an unpinned version or source", () => {
  assert.throws(() => prepareNativeSource("synthetic", "4.2.8"), {
    message: "NATIVE_REASONING_VERSION_MISMATCH",
  });
  for (const source of ["synthetic", "", null]) {
    assert.throws(() => prepareNativeSource(source, "4.2.7"), {
      message: "NATIVE_REASONING_SOURCE_MISMATCH",
    });
  }
});

function privateRepairFixture(publicKeys = [0]) {
  const events = [];
  const receipts = [];
  const keys = Array.from({ length: 9 }, (_, index) => `agent_${index}`);
  const context = {
    ownerId: "private-owner-fixture",
    ownerRoles: [
      {
        _id: "role-owner",
        accessRoleId: "agent_owner",
        permBits: 15,
        resourceType: "agent",
      },
      {
        _id: "role-remote",
        accessRoleId: "remote_owner",
        permBits: 15,
        resourceType: "remote",
      },
    ],
    roleIds: {
      agentOwner: "agent_owner",
      remoteOwner: "remote_owner",
      viewer: "agent_viewer",
    },
    types: {
      agent: "agent",
      public: "public",
      remoteAgent: "remote",
      user: "user",
    },
    viewBits: 1,
    viewerRole: {
      _id: "role-viewer",
      accessRoleId: "agent_viewer",
      permBits: 1,
      resourceType: "agent",
    },
  };
  const resources = new Map(
    keys.map((key, index) => {
      const resourceId = `resource-${index}`;
      const entries = context.ownerRoles.map((role, ordinal) => ({
        _id: `owner-row-${index}-${ordinal}`,
        grantedAt: new Date("2026-11-25T00:00:00Z"),
        grantedBy: context.ownerId,
        permBits: 15,
        principalId: context.ownerId,
        principalType: "user",
        resourceId,
        resourceType: role.resourceType,
        roleId: role._id,
      }));
      if (publicKeys.includes(index)) {
        entries.push({
          _id: `public-row-${index}`,
          grantedAt: new Date("2026-11-25T00:00:00Z"),
          grantedBy: context.ownerId,
          permBits: 1,
          principalType: "public",
          resourceId,
          resourceType: "agent",
          roleId: context.viewerRole._id,
        });
      }
      return [key, { entries, id: `agent-id-${index}`, resourceId }];
    })
  );
  class FixtureService {
    constructor(_mongoose, methods) {
      events.push("native-service");
      this.methods = methods;
    }
    async bulkUpdateResourcePermissions(args) {
      const changes = {
        aclChanges: [
          {
            action: "removed",
            previous: { permBits: 1, roleId: "role-viewer" },
            principal: { id: null, type: "public" },
            written: null,
          },
        ],
        insightsChanges: [],
      };
      await args.beforeWrite(changes);
      await this.methods.deleteAclEntries(
        {
          principalType: "public",
          resourceId: args.resourceId,
          resourceType: "agent",
        },
        { session: "native-session-fixture" }
      );
      await args.afterWrite(changes);
      return { errors: [], revoked: [{ id: null, type: "public" }] };
    }
  }
  const deps = {
    makeRequest: () => ({ user: { id: context.ownerId } }),
    native: {
      AccessControlService: FixtureService,
      db: {
        deleteAclEntries: (filter, options) => {
          assert.deepEqual(options, { session: "native-session-fixture" });
          assert.equal(events.at(-1), "audit-confirmed");
          const [, exact] = filter.$and;
          const resource = [...resources.values()].find(
            (item) => item.resourceId === exact.resourceId
          );
          assert.equal(exact.principalType, "public");
          assert.equal(exact.permBits, 1);
          assert.deepEqual(exact.principalId, { $exists: false });
          assert.deepEqual(exact.expiredAt, { $exists: false });
          assert.deepEqual(exact.inheritedFrom, { $exists: false });
          const index = resource.entries.findIndex(
            (entry) => entry._id === exact._id
          );
          assert.equal(index, 2);
          resource.entries.splice(index, 1);
          events.push("delete-acknowledged");
          return { acknowledged: true, deletedCount: 1 };
        },
        getAgent: () => ({}),
        recordAuditEntry: (_entry, options) => {
          assert.equal(options.failClosed, true);
          events.push("audit-confirmed");
          return { _id: "private-audit-fixture" };
        },
      },
      logger: {
        error: () => events.push("native-error"),
        warn: () => events.push("native-warning"),
      },
      mongoose: {},
      runAuditedPermissionUpdate: ({ deps: audit, update }) =>
        update(
          async () => {
            await audit.recordAuditEntry({}, { failClosed: false });
          },
          () => Promise.resolve()
        ),
    },
    onReceipt: (receipt) => receipts.push(structuredClone(receipt)),
    readContext: () => structuredClone(context),
    readResource: (key) => structuredClone(resources.get(key)),
    verifyRoster: (found) => {
      events.push("verify-roster");
      assert.equal(found.size, 9);
    },
  };
  return {
    context,
    deps,
    events,
    options: { flag: "public-viewer-v1", keys, sourceCommit: "a".repeat(40) },
    receipts,
    resources,
  };
}

test("private roster repair requires exact opt-in and performs no disabled reads or writes", async () => {
  const blockedDeps = new Proxy(
    {},
    {
      get() {
        throw new Error("UNEXPECTED_REPAIR_IO");
      },
    }
  );
  await Promise.all(
    [undefined, ""].map(async (flag) => {
      assert.equal(await repairPrivateRoster({ flag }, blockedDeps), null);
    })
  );
  await Promise.all(
    ["1", "true", "public-viewer-v2", "public-viewer-v1 "].map((flag) =>
      assert.rejects(repairPrivateRoster({ flag }, blockedDeps), {
        message: "PRIVATE_ACL_REPAIR_OPT_IN_INVALID",
      })
    )
  );
  const fixture = privateRepairFixture();
  await assert.rejects(
    repairPrivateRoster(
      { ...fixture.options, sourceCommit: "unknown" },
      blockedDeps
    ),
    {
      message: "PRIVATE_ACL_REPAIR_SCOPE_INVALID",
    }
  );
});

test("private roster preflight rejects forbidden extras and native role drift before all writes", async () => {
  const changes = [
    { principalType: "group" },
    { principalType: "user" },
    { principalId: "foreign" },
    { roleId: "another-role" },
    { resourceType: "remote" },
    { permBits: 15 },
    { grantedBy: "foreign" },
    { expiredAt: new Date() },
    { expiredAt: false },
    { inheritedFrom: "another-resource" },
    { inheritedFrom: "" },
  ];
  await Promise.all(
    changes.map(async (change) => {
      const fixture = privateRepairFixture([8]);
      Object.assign(fixture.resources.get("agent_8").entries[2], change);
      await assert.rejects(repairPrivateRoster(fixture.options, fixture.deps));
      assert.equal(fixture.events.includes("native-service"), false);
      assert.equal(fixture.receipts.at(-1).status, "blocked");
    })
  );
  await Promise.all(
    [
      (fixture) => {
        fixture.context.viewerRole.accessRoleId = "unrecognized";
      },
      (fixture) => {
        fixture.context.ownerRoles[0].permBits = 7;
      },
      (fixture) => {
        fixture.context.ownerRoles[1]._id = fixture.context.ownerRoles[0]._id;
      },
      (fixture) => {
        fixture.resources.get("agent_8").entries.push({
          ...fixture.resources.get("agent_8").entries[2],
          _id: "duplicate-public",
        });
      },
      (fixture) => {
        fixture.resources.get("agent_8").entries.pop();
        fixture.resources.get("agent_8").entries.pop();
      },
    ].map(async (mutate) => {
      const fixture = privateRepairFixture([8]);
      mutate(fixture);
      await assert.rejects(repairPrivateRoster(fixture.options, fixture.deps));
      assert.equal(fixture.events.includes("native-service"), false);
    })
  );
});

test("all nine pass preflight before one audited exact-row removal and strict final verification", async () => {
  const fixture = privateRepairFixture([3]);
  const result = await repairPrivateRoster(fixture.options, fixture.deps);
  assert.equal(result.status, "verified");
  assert.equal(result.preflightCount, 9);
  assert.deepEqual(result.plannedKeys, ["agent_3"]);
  assert.deepEqual(result.auditConfirmedKeys, ["agent_3"]);
  assert.deepEqual(result.deleteAcknowledgedKeys, ["agent_3"]);
  assert.deepEqual(result.privateVerifiedKeys, fixture.options.keys);
  assert.equal(fixture.events[0], "verify-roster");
  assert.equal(
    fixture.events.filter((entry) => entry === "delete-acknowledged").length,
    1
  );
  for (const resource of fixture.resources.values()) {
    verifyPrivateAcl(resource.entries, {
      ownerId: fixture.context.ownerId,
      principalType: "user",
      roles: fixture.context.ownerRoles,
    });
  }
  const encoded = JSON.stringify(fixture.receipts);
  for (const forbidden of [
    "private-owner-fixture",
    "private-audit-fixture",
    "resource-",
    "owner-row-",
    "public-row-",
  ]) {
    assert.equal(encoded.includes(forbidden), false);
  }
});

test("already private roster and a safe repeated startup perform no repair writes", async () => {
  const fixture = privateRepairFixture([0]);
  await repairPrivateRoster(fixture.options, fixture.deps);
  fixture.events.length = 0;
  const replay = await repairPrivateRoster(fixture.options, fixture.deps);
  assert.equal(replay.status, "verified");
  assert.deepEqual(replay.plannedKeys, []);
  assert.deepEqual(replay.auditConfirmedKeys, []);
  assert.deepEqual(replay.deleteAcknowledgedKeys, []);
  assert.equal(fixture.events.includes("native-service"), false);
});

test("later drift preserves actual partial narrowing and blocks readiness without regranting", async () => {
  const fixture = privateRepairFixture([0, 1]);
  const normalRead = fixture.deps.readResource;
  fixture.deps.readResource = (key, context) => {
    if (key === "agent_1" && fixture.events.includes("delete-acknowledged")) {
      fixture.resources.get(key).entries[2].permBits = 2;
    }
    return normalRead(key, context);
  };
  await assert.rejects(repairPrivateRoster(fixture.options, fixture.deps));
  assert.equal(fixture.resources.get("agent_0").entries.length, 2);
  assert.equal(fixture.resources.get("agent_1").entries.length, 3);
  const receipt = fixture.receipts.at(-1);
  assert.equal(receipt.status, "blocked");
  assert.deepEqual(receipt.privateVerifiedKeys, ["agent_0"]);
  assert.deepEqual(receipt.deleteAcknowledgedKeys, ["agent_0"]);
  assert.equal(
    fixture.events.filter((entry) => entry === "delete-acknowledged").length,
    1
  );
});

test("repair plans detach observed row versions from mutable database objects", () => {
  const fixture = privateRepairFixture();
  const resource = fixture.resources.get("agent_0");
  const plan = classifyPrivateAclRepair(resource, fixture.context);
  resource.entries[2].grantedAt.setUTCFullYear(2030);
  resource.entries[2].roleId = "changed-role";
  assert.equal(plan.publicRow.roleId, "role-viewer");
  assert.equal(plan.publicRow.grantedAt, "2026-11-25T00:00:00.000Z");
});

const TEAM_FIXTURE_IDS = Array.from(
  { length: 8 },
  (_, index) => `team-member-${index}`
);
test("native absent and known empty-disabled teams remain pending initialization, never ready", () => {
  for (const value of [
    undefined,
    {},
    { enabled: false },
    { agent_ids: [] },
    { agent_ids: [], allowSelf: false, enabled: false, shareFiles: false },
    { allowSelf: false, shareFiles: false },
  ]) {
    const state = classifyRepairTeam(value, TEAM_FIXTURE_IDS);
    assert.equal(state.mode, "initialization_pending");
    assert.equal(state.diagnostic.exactExpectedSet, false);
    assert.throws(() => verifyTeam(value, TEAM_FIXTURE_IDS), {
      message: "FOREMAN_TEAM_REGISTRATION_FAILED",
    });
    assert.equal(
      classifyRepairTeam(value, TEAM_FIXTURE_IDS, state).snapshot,
      state.snapshot
    );
  }
});

test("configured repair team retains the unchanged exact-set and safety-flag contract", () => {
  const value = {
    agent_ids: [...TEAM_FIXTURE_IDS],
    allowSelf: false,
    enabled: true,
    shareFiles: false,
  };
  const state = classifyRepairTeam(value, TEAM_FIXTURE_IDS);
  assert.equal(state.mode, "configured");
  assert.equal(state.diagnostic.exactExpectedSet, true);
  assert.equal(state.diagnostic.agentIdCount, 8);
  verifyTeam(value, TEAM_FIXTURE_IDS);
  assert.equal(
    classifyRepairTeam(
      {
        ...value,
        agent_ids: [...TEAM_FIXTURE_IDS].reverse(),
      },
      TEAM_FIXTURE_IDS,
      state
    ).snapshot,
    state.snapshot
  );
});

test("malformed, unsafe and nonempty wrong team states fail with identity-free shape diagnostics", () => {
  for (const value of [
    null,
    false,
    0,
    "",
    [],
    "private-agent-id",
    { enabled: null },
    { enabled: "false" },
    { enabled: 0 },
    { allowSelf: true },
    { shareFiles: true },
    { agent_ids: null },
    { agent_ids: "private-agent-id" },
    { agent_ids: ["private-agent-id"] },
    { agent_ids: [], enabled: true },
    { agent_ids: [...TEAM_FIXTURE_IDS], enabled: false },
    { unknown_private_key: "secret-should-not-appear" },
    {
      agent_ids: [...TEAM_FIXTURE_IDS],
      allowSelf: false,
      enabled: true,
      extra: true,
      shareFiles: false,
    },
    {
      agent_ids: [...TEAM_FIXTURE_IDS.slice(1), TEAM_FIXTURE_IDS[1]],
      allowSelf: false,
      enabled: true,
      shareFiles: false,
    },
  ]) {
    assert.throws(
      () => classifyRepairTeam(value, TEAM_FIXTURE_IDS),
      (error) => {
        assert.equal(error.message, "FOREMAN_TEAM_REGISTRATION_FAILED");
        const diagnostic = getRepairTeamDiagnostic(error);
        assert.ok(diagnostic);
        const encoded = JSON.stringify(diagnostic);
        for (const forbidden of [
          ...TEAM_FIXTURE_IDS,
          "private-agent-id",
          "unknown_private_key",
          "secret-should-not-appear",
        ]) {
          assert.equal(encoded.includes(forbidden), false);
        }
        return true;
      }
    );
  }
});

test("accepted empty-team snapshots bind absence and individual flag and array states", () => {
  for (const [before, after] of [
    [undefined, {}],
    [{}, { enabled: false }],
    [{}, { agent_ids: [] }],
    [{ enabled: false }, { allowSelf: false, enabled: false }],
    [{ enabled: false }, { enabled: false, shareFiles: false }],
  ]) {
    const prior = classifyRepairTeam(before, TEAM_FIXTURE_IDS);
    assert.throws(
      () => classifyRepairTeam(after, TEAM_FIXTURE_IDS, prior),
      (error) => {
        assert.equal(error.message, "FOREMAN_TEAM_STATE_CHANGED");
        assert.equal(getRepairTeamDiagnostic(error).snapshotMatches, false);
        return true;
      }
    );
  }
});

test("team shape drift aborts the repair hook before audit or ACL deletion", async () => {
  const fixture = privateRepairFixture([0]);
  let teamState;
  const normalRead = fixture.deps.readResource;
  fixture.deps.verifyRoster = (resources) => {
    assert.equal(resources.size, 9);
    teamState = classifyRepairTeam(undefined, TEAM_FIXTURE_IDS);
  };
  fixture.deps.readResource = (key, context) => {
    if (key === "agent_0" && fixture.events.includes("native-service")) {
      classifyRepairTeam({}, TEAM_FIXTURE_IDS, teamState);
    }
    return normalRead(key, context);
  };
  await assert.rejects(repairPrivateRoster(fixture.options, fixture.deps), {
    message: "FOREMAN_TEAM_STATE_CHANGED",
  });
  assert.equal(fixture.events.includes("audit-confirmed"), false);
  assert.equal(fixture.events.includes("delete-acknowledged"), false);
  assert.equal(fixture.resources.get("agent_0").entries.length, 3);
  assert.equal(fixture.receipts.at(-1).status, "blocked");
});
