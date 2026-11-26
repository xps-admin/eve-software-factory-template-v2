"use strict";

// Run only inside the pinned LibreChat image with --network none. This executes
// the real startup script and policy with native Mongoose query casting, while
// DB, controller, middleware, and filesystem effects are controlled in memory.
// It proves bootstrap selection/ordering and receipts, not a live MongoDB login.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const mongooseLibrary = require("mongoose");
const nativeSchemas = require("@librechat/data-schemas");
const constants = require("librechat-data-provider");
const policy = require("./registry-policy.cjs");
const roster = require("./agents.json");
const nativeModels = nativeSchemas.createModels(mongooseLibrary);
nativeSchemas.logger.silent = true;
const source = fs.readFileSync(
  path.join(__dirname, "register-agents.cjs"),
  "utf8"
);
const { AccessRoleIds, Constants, PrincipalType, ResourceType } = constants;
const objectId = (value) =>
  new mongooseLibrary.Types.ObjectId(value.toString(16).padStart(24, "0"));
const ownerId = objectId(1);
const otherUserId = objectId(2);
const stamp = new Date("2026-11-26T00:00:00.000Z");
const ownerRoles = [
  {
    _id: objectId(3),
    accessRoleId: AccessRoleIds.AGENT_OWNER,
    permBits: 15,
    resourceType: ResourceType.AGENT,
  },
  {
    _id: objectId(4),
    accessRoleId: AccessRoleIds.REMOTE_AGENT_OWNER,
    permBits: 15,
    resourceType: ResourceType.REMOTE_AGENT,
  },
];
const viewerRole = {
  _id: objectId(5),
  accessRoleId: AccessRoleIds.AGENT_VIEWER,
  permBits: 1,
  resourceType: ResourceType.AGENT,
};

function copy(value) {
  if (value?._bsontype === "ObjectId") {
    return new mongooseLibrary.Types.ObjectId(String(value));
  }
  if (value instanceof Date) {
    return new Date(value);
  }
  if (Array.isArray(value)) {
    return value.map(copy);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, copy(entry)])
    );
  }
  return value;
}
function same(actual, expected) {
  return actual?._bsontype === "ObjectId" || expected?._bsontype === "ObjectId"
    ? String(actual) === String(expected)
    : actual === expected;
}
function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (expected && typeof expected === "object" && "$in" in expected) {
      return expected.$in.some((value) => same(row[key], value));
    }
    return same(row[key], expected);
  });
}
function makeAgent(definition, index, author = ownerId) {
  return new nativeModels.Agent({
    _id: objectId(index + 100),
    author,
    description: definition.description,
    id: `agent_fixture_${index}`,
    instructions: definition.instructions,
    mcpServerNames: ["eve_factory"],
    model: "reflection/beam-free",
    model_parameters: { max_tokens: 4096, temperature: 0.2 },
    name: definition.name,
    provider: "Vercel Free",
    recursion_limit: 12,
    tools: definition.tools.map(
      (name) => `${name}${Constants.mcp_delimiter}eve_factory`
    ),
  }).toObject();
}
function privateEntries(agent, index) {
  return ownerRoles.map((role, roleIndex) => ({
    _id: objectId(1000 + index * 2 + roleIndex),
    createdAt: stamp,
    grantedAt: stamp,
    grantedBy: ownerId,
    permBits: 15,
    principalId: ownerId,
    principalType: PrincipalType.USER,
    resourceId: agent._id,
    resourceType: role.resourceType,
    roleId: role._id,
    updatedAt: stamp,
  }));
}
function expectedTeam(agents) {
  return {
    agent_ids: roster
      .filter((definition) => definition.key !== "foreman")
      .map(
        (definition) =>
          agents.find(
            (agent) =>
              agent.name === definition.name && same(agent.author, ownerId)
          ).id
      ),
    allowSelf: false,
    enabled: true,
    shareFiles: false,
  };
}
function disabledNativeTeam() {
  const document = new nativeModels.Agent({
    subagents: { agent_ids: [], enabled: false },
  });
  assert.equal(document.validateSync()?.errors?.subagents, undefined);
  return document.toObject().subagents;
}

async function runBootstrap(options = {}) {
  const state = {
    aclEntries: [],
    agents: roster.map((definition, index) => makeAgent(definition, index)),
    calls: [],
    errors: [],
    files: new Map(),
    logs: [],
    queries: [],
    users: [
      {
        _id: ownerId,
        email: "jeremy@strategicmindsai.com",
        emailVerified: true,
        name: "Synthetic owner",
        provider: "local",
        role: "ADMIN",
      },
      {
        _id: otherUserId,
        email: "fixture-user@example.invalid",
        emailVerified: true,
        name: "Synthetic user",
        provider: "local",
        role: options.secondAdmin ? "ADMIN" : "USER",
      },
    ],
  };
  for (const [index, agent] of state.agents.entries()) {
    state.aclEntries.push(...privateEntries(agent, index));
  }
  const foremanName = roster.find(
    (definition) => definition.key === "foreman"
  ).name;
  const foreman = () =>
    state.agents.find(
      (agent) => agent.name === foremanName && same(agent.author, ownerId)
    );
  if (options.team === "configured") {
    foreman().subagents = expectedTeam(state.agents);
  } else if (options.team === "disabled") {
    foreman().subagents = disabledNativeTeam();
  } else if (Object.hasOwn(options, "rawTeam")) {
    foreman().subagents = copy(options.rawTeam);
  } else {
    Reflect.deleteProperty(foreman(), "subagents");
  }
  if (options.foreignNames) {
    state.agents.push(
      ...roster.map((definition, index) =>
        makeAgent(definition, index + 100, otherUserId)
      )
    );
  }
  if (options.ownerDuplicate) {
    const duplicate = copy(state.agents[0]);
    duplicate._id = objectId(999);
    duplicate.id = "agent_fixture_duplicate";
    state.agents.push(duplicate);
  }
  if (options.ownerMissing) {
    const missing = state.agents.findIndex(
      (agent) => agent.name === roster[1].name && same(agent.author, ownerId)
    );
    const [removed] = state.agents.splice(missing, 1);
    state.aclEntries = state.aclEntries.filter(
      (entry) => !same(entry.resourceId, removed._id)
    );
  }
  const originalUsers = JSON.stringify(state.users);
  let foremanNameReads = 0;
  function query(modelName, operation, filter) {
    const native = nativeModels[modelName];
    const queryObject = native[operation](filter);
    const cast = queryObject.cast(native);
    state.queries.push({ filter: copy(cast), modelName, operation });
    if (modelName === "Agent" && cast.name === foremanName) {
      foremanNameReads += 1;
      if (options.teamDrift && foremanNameReads === 2) {
        foreman().subagents = disabledNativeTeam();
      }
    }
    const rows = {
      AclEntry: state.aclEntries,
      Agent: state.agents,
      User: state.users,
    }[modelName];
    let limit = Number.POSITIVE_INFINITY;
    const selected = () =>
      rows.filter((row) => matches(row, cast)).slice(0, limit);
    if (operation === "countDocuments") {
      return Promise.resolve(selected().length);
    }
    return {
      lean: () =>
        Promise.resolve(
          copy(operation === "findOne" ? (selected()[0] ?? null) : selected())
        ),
      limit(value) {
        limit = value;
        return this;
      },
    };
  }
  const models = Object.fromEntries(
    ["User", "Agent", "AclEntry"].map((modelName) => [
      modelName,
      {
        countDocuments: (filter) => query(modelName, "countDocuments", filter),
        find: (filter) => query(modelName, "find", filter),
        findOne: (filter) => query(modelName, "findOne", filter),
        init: () => {
          state.calls.push(`init:${modelName}`);
          return Promise.resolve();
        },
      },
    ])
  );
  const capture = (name) => () => {
    state.calls.push(name);
    return Promise.resolve();
  };
  const roleByIdentifier = (identifier) =>
    [...ownerRoles, viewerRole].find(
      (role) => role.accessRoleId === identifier
    );
  const db = {
    findRoleByIdentifier: (id) => Promise.resolve(roleByIdentifier(id)),
    getRoleByName: () => Promise.resolve({}),
    initializeRoles: capture("initializeRoles"),
    isAgentTriggerPrincipalActive: (id) =>
      Promise.resolve(id === String(ownerId)),
    recordAuditEntry: () => {
      throw new Error("UNEXPECTED_ACL_AUDIT");
    },
    seedDefaultRoles: capture("seedDefaultRoles"),
    updateAccessPermissions: capture("updateAccessPermissions"),
  };
  const verifyRequest = (request) => {
    assert.equal(request.user.id, String(ownerId));
    assert.equal(request.user.role, "ADMIN");
    assert.equal(request.user.email, state.users[0].email);
  };
  const access = (name) => (request, _response, next) => {
    verifyRequest(request);
    state.calls.push(name);
    next();
  };
  const controllers = {
    createAgent: (request, response) => {
      verifyRequest(request);
      state.calls.push("createAgent");
      const definition = roster.find(
        (entry) => entry.name === request.body.name
      );
      assert.ok(definition);
      const created = makeAgent(definition, 500);
      state.agents.push(created);
      state.aclEntries.push(...privateEntries(created, 500));
      response.status(201).json(copy(created));
    },
    updateAgent: (request, response) => {
      verifyRequest(request);
      state.calls.push("updateAgent");
      assert.equal(request.params.id, foreman().id);
      assert.deepEqual(JSON.parse(JSON.stringify(request.body)), {
        subagents: expectedTeam(state.agents),
      });
      assert.deepEqual(state.calls.slice(-4), [
        "checkCreate",
        "configMiddleware",
        "checkEdit",
        "updateAgent",
      ]);
      if (!options.updateDoesNotPersist) {
        foreman().subagents = copy(request.body.subagents);
      }
      response.status(200).json(copy(foreman()));
    },
  };
  const fakeMongoose = {
    disconnect: capture("disconnect"),
    models,
  };
  const dependencies = {
    "./agents.json": roster,
    "./registry-policy.cjs": policy,
    "@librechat/api": {
      AccessControlService: class {
        constructor() {
          throw new Error("UNEXPECTED_ACL_WRITE");
        }
      },
      createMCPPolicyResolver: () => () => undefined,
      generateCheckAccess: () => access("checkCreate"),
      runAuditedPermissionUpdate: () => {
        throw new Error("UNEXPECTED_ACL_WRITE");
      },
      updateInterfacePermissions: capture("updateInterfacePermissions"),
    },
    "@librechat/data-schemas": {
      createModels: () => models,
      runAsSystem: (operation) => operation(),
      SYSTEM_TENANT_ID: nativeSchemas.SYSTEM_TENANT_ID,
    },
    "/app/api/config": {
      createMCPServersRegistry: capture("createMCPServersRegistry"),
    },
    "/app/api/models": db,
    "/app/api/server/controllers/agents/v1": controllers,
    "/app/api/server/middleware": {
      canAccessAgentResource: () => access("checkEdit"),
      configMiddleware: access("configMiddleware"),
    },
    "/app/api/server/services/Config": {
      getAppConfig: () => Promise.resolve({}),
    },
    "/app/api/server/services/PermissionService": {
      checkPermission: (request) => {
        assert.equal(request.userId, String(ownerId));
        return Promise.resolve(true);
      },
    },
    "/app/config/connect": capture("connect"),
    "librechat-data-provider": constants,
    "module-alias": () => undefined,
    mongoose: fakeMongoose,
    "node:fs/promises": {
      rename: (from, to) => {
        assert.ok(state.files.has(from));
        state.files.set(to, state.files.get(from));
        state.files.delete(from);
        return Promise.resolve();
      },
      rm: (file) => {
        state.files.delete(file);
        return Promise.resolve();
      },
      writeFile: (file, content, settings) => {
        assert.equal(settings.mode, 0o600);
        state.files.set(file, JSON.parse(content));
        return Promise.resolve();
      },
    },
    "node:path": path,
  };
  let finish;
  const completion = new Promise((resolve) => {
    finish = resolve;
  });
  let exitCalls = 0;
  vm.runInNewContext(
    source,
    {
      __dirname,
      clearTimeout: () => undefined,
      console: {
        error: (...args) => state.errors.push(copy(args)),
        log: (...args) => state.logs.push(copy(args)),
        warn: (...args) => state.logs.push(copy(args)),
      },
      process: {
        env: {
          EVE_BASE_URL: "https://factory.example.invalid",
          EVE_OWNER_EMAIL: state.users[0].email,
          EVE_PRIVATE_ACL_REPAIR: options.repair ? "public-viewer-v1" : "",
          EVE_SOURCE_COMMIT: "a".repeat(40),
          RAILWAY_DEPLOYMENT_ID: "00000000-0000-4000-8000-000000000000",
        },
        exit: (code) => {
          exitCalls += 1;
          finish(code);
        },
      },
      require: (name) => {
        assert.ok(Object.hasOwn(dependencies, name), name);
        return dependencies[name];
      },
      setTimeout: () => ({ unref: () => undefined }),
    },
    { filename: "register-agents.cjs", timeout: 1000 }
  );
  let timer;
  try {
    state.exit = await Promise.race([
      completion,
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("BOOTSTRAP_FIXTURE_TIMEOUT")),
          3000
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(exitCalls, 1);
  assert.equal(state.calls.filter((call) => call === "disconnect").length, 1);
  assert.equal(JSON.stringify(state.users), originalUsers);
  state.receipt = state.files.get(
    path.join(__dirname, "registration-receipt.json")
  );
  state.foreman = copy(foreman());
  return state;
}

function assertSuccess(state, updateCount) {
  assert.equal(state.exit, 0, JSON.stringify(state.errors));
  assert.equal(state.errors.length, 0);
  assert.equal(state.receipt.agents.length, 9);
  assert.equal(state.receipt.privateOwnerGrants, 18);
  assert.equal(state.receipt.ownerId, String(ownerId));
  assert.equal(
    state.calls.filter((call) => call === "updateAgent").length,
    updateCount
  );
  policy.verifyTeam(
    state.foreman.subagents,
    expectedTeam(state.agents).agent_ids
  );
}
function assertBlocked(state) {
  assert.equal(state.exit, 1);
  assert.equal(state.receipt, undefined);
  assert.equal(state.calls.includes("updateAgent"), false);
  assert.equal(state.calls.includes("createAgent"), false);
  assert.equal(state.errors.length, 1);
}
function assertOwnerScoped(state) {
  const nameQueries = state.queries.filter(
    (entry) =>
      entry.modelName === "Agent" && Object.hasOwn(entry.filter, "name")
  );
  assert.ok(nameQueries.length > 9);
  assert.ok(nameQueries.every((entry) => same(entry.filter.author, ownerId)));
  assert.ok(nameQueries.some((entry) => entry.operation === "countDocuments"));
  for (const entry of nameQueries) {
    const recast = nativeModels.Agent[entry.operation](entry.filter).cast(
      nativeModels.Agent
    );
    assert.ok(same(recast.author, ownerId));
  }
}

for (const repair of [false, true]) {
  test(`owner scope ignores all nine foreign names; repair=${repair}`, async () => {
    const state = await runBootstrap({
      foreignNames: true,
      repair,
      team: "configured",
    });
    assertSuccess(state, 0);
    assertOwnerScoped(state);
    assert.equal(state.agents.length, 18);
    assert.equal(
      state.agents.filter((agent) => same(agent.author, otherUserId)).length,
      9
    );
  });
  test(`duplicate owner name still blocks; repair=${repair}`, async () => {
    const state = await runBootstrap({ ownerDuplicate: true, repair });
    assertBlocked(state);
  });
}

test("foreign-only matching name does not substitute for an owner agent", async () => {
  const state = await runBootstrap({
    foreignNames: true,
    ownerMissing: true,
  });
  assertSuccess(state, 1);
  assertOwnerScoped(state);
  assert.equal(state.calls.filter((call) => call === "createAgent").length, 1);
});

for (const team of ["missing", "disabled"]) {
  test(`repair preflight admits native ${team} team for existing initialization`, async () => {
    const state = await runBootstrap({ repair: true, team });
    assertSuccess(state, 1);
    assertOwnerScoped(state);
    assert.equal(state.calls.includes("createAgent"), false);
    const repairReceipt = state.files.get(
      path.join(__dirname, "private-acl-repair-receipt.json")
    );
    assert.equal(repairReceipt.status, "verified");
    assert.equal(repairReceipt.preflightCount, 9);
    assert.equal(repairReceipt.plannedKeys.length, 0);
  });
}

const invalidTeams = [
  ["null", null],
  ["array", []],
  ["enabled without children", { agent_ids: [], enabled: true }],
  ["unknown property", { agent_ids: [], enabled: false, unknown: true }],
  ["self enabled", { agent_ids: [], allowSelf: true, enabled: false }],
  ["file sharing enabled", { agent_ids: [], enabled: false, shareFiles: true }],
  ["unknown child", { agent_ids: ["agent_foreign"], enabled: false }],
  ["wrong flag type", { agent_ids: [], enabled: "false" }],
];
for (const [label, rawTeam] of invalidTeams) {
  test(`repair preflight rejects ${label} without initialization`, async () => {
    assertBlocked(await runBootstrap({ rawTeam, repair: true }));
  });
}

test("valid but changed pending-team shape fails the reread binding", async () => {
  assertBlocked(await runBootstrap({ repair: true, teamDrift: true }));
});

test("native update nonpersistence fails unchanged final team verification", async () => {
  const state = await runBootstrap({
    repair: true,
    updateDoesNotPersist: true,
  });
  assert.equal(state.exit, 1);
  assert.equal(state.receipt, undefined);
  assert.equal(state.calls.filter((call) => call === "updateAgent").length, 1);
  assert.equal(state.errors[0][1], "FOREMAN_TEAM_REGISTRATION_FAILED");
});

test("an extra USER remains USER while sole-owner startup succeeds", async () => {
  const state = await runBootstrap({ repair: true, team: "configured" });
  assertSuccess(state, 0);
  assert.deepEqual(
    state.users.map((user) => user.role),
    ["ADMIN", "USER"]
  );
});

test("a second ADMIN still blocks before registry writes", async () => {
  const state = await runBootstrap({ repair: true, secondAdmin: true });
  assertBlocked(state);
  assert.equal(state.errors[0][1], "VERIFIED_SOLE_OWNER_REQUIRED");
});
