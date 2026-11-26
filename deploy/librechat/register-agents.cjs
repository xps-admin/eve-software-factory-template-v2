"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const {
  createModels,
  runAsSystem,
  SYSTEM_TENANT_ID,
} = require("@librechat/data-schemas");
const { User, Agent, AclEntry } = createModels(mongoose);
require("module-alias")({ base: "/app/api" });
const {
  Constants,
  PermissionTypes,
  Permissions,
  PermissionBits,
  ResourceType,
  PrincipalType,
  AccessRoleIds,
  resolveMCPAppsPolicy,
} = require("librechat-data-provider");
const {
  AccessControlService,
  runAuditedPermissionUpdate,
  generateCheckAccess,
  createMCPPolicyResolver,
  updateInterfacePermissions,
} = require("@librechat/api");
const db = require("/app/api/models");
const connect = require("/app/config/connect");
const { getAppConfig } = require("/app/api/server/services/Config");
const { createMCPServersRegistry } = require("/app/api/config");
const {
  configMiddleware,
  canAccessAgentResource,
} = require("/app/api/server/middleware");
const controllers = require("/app/api/server/controllers/agents/v1");
const {
  checkPermission,
} = require("/app/api/server/services/PermissionService");
const roster = require("./agents.json");
const {
  getPrivateAclDiagnostic,
  classifyRepairTeam,
  getRepairTeamDiagnostic,
  repairPrivateRoster,
  verifyAgent,
  verifyTeam,
  verifyPrivateAcl,
} = require("./registry-policy.cjs");
const SAFE_ERROR = /^[A-Z0-9_]+$/;
let stage = "startup";
const watchdog = setTimeout(() => {
  console.error("EVE registry bootstrap failed: REGISTRY_STARTUP_TIMEOUT", {
    stage,
  });
  process.exit(1);
}, 120_000);
watchdog.unref();

const checkCreate = generateCheckAccess({
  getRoleByName: db.getRoleByName,
  permissions: [Permissions.USE, Permissions.CREATE],
  permissionType: PermissionTypes.AGENTS,
});
const checkEdit = canAccessAgentResource({
  requiredPermission: PermissionBits.EDIT,
  resourceIdParam: "id",
});

// Fixed startup code invokes the pinned native controller chain, never an HTTP
// route. The request identity comes only from the verified persisted owner.
function responseCapture() {
  return {
    body: undefined,
    json(body) {
      this.sent = true;
      this.body = body;
      return this;
    },
    sent: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    statusCode: 200,
  };
}
async function middleware(handler, request) {
  const response = responseCapture();
  let continued = false;
  let failure;
  await handler(request, response, (error) => {
    failure = error;
    continued = !error;
  });
  if (failure || !continued || response.sent) {
    throw new Error("NATIVE_AGENT_ACCESS_DENIED");
  }
}
async function invokeController(handler, request, expectedStatus) {
  const response = responseCapture();
  await handler(request, response);
  if (
    // biome-ignore lint/suspicious/noUnnecessaryConditions: The native Express controller mutates this capture through res.json().
    !response.sent ||
    response.statusCode !== expectedStatus ||
    !response.body?.id
  ) {
    throw new Error("NATIVE_AGENT_WRITE_FAILED");
  }
  return response.body;
}
function requestFor(owner, body, id) {
  return {
    body,
    headers: {},
    originalUrl: "/eve/startup/agents",
    params: id ? { id } : {},
    path: "/eve/startup/agents",
    query: {},
    user: {
      email: owner.email,
      id: String(owner._id),
      idOnTheSource: owner.idOnTheSource,
      name: owner.name,
      role: owner.role,
      ...(owner.tenantId ? { tenantId: owner.tenantId } : {}),
    },
  };
}
function verifyDefinition(agent, definition, owner) {
  verifyAgent(agent, definition, Constants.mcp_delimiter);
  if (
    String(agent.author) !== String(owner._id) ||
    agent.name !== definition.name ||
    agent.description !== definition.description ||
    agent.instructions !== definition.instructions ||
    agent.recursion_limit !== 12 ||
    agent.model_parameters?.max_tokens !== 4096 ||
    agent.model_parameters?.temperature !== 0.2 ||
    agent.mcpServerNames?.length !== 1 ||
    agent.mcpServerNames[0] !== "eve_factory" ||
    (agent.edges?.length ?? 0) !== 0 ||
    (definition.key !== "foreman" && agent.subagents?.enabled === true)
  ) {
    throw new Error("AGENT_DEFINITION_MISMATCH");
  }
}
async function verifyOwnership(agent, owner, ownerRoles) {
  const entries = await AclEntry.find({ resourceId: agent._id }).lean();
  verifyPrivateAcl(entries, {
    ownerId: String(owner._id),
    principalType: PrincipalType.USER,
    roles: ownerRoles,
  });
  const allowed = await checkPermission({
    requiredPermission: ownerRoles[0].permBits,
    resourceId: agent._id,
    resourceType: ResourceType.AGENT,
    role: owner.role,
    userId: String(owner._id),
  });
  if (!allowed) {
    throw new Error("AGENT_OWNER_ACCESS_FAILED");
  }
}
async function readVerified(id, definition, owner, ownerRoles) {
  const agent = await Agent.findOne({ id }).lean();
  if (!agent) {
    throw new Error("AGENT_READBACK_MISSING");
  }
  verifyDefinition(agent, definition, owner);
  await verifyOwnership(agent, owner, ownerRoles);
  return agent;
}

function repairStoredPrivateRoster(owner) {
  let specialistIds;
  let teamState;
  const byKey = new Map(
    roster.map((definition) => [definition.key, definition])
  );
  return repairPrivateRoster(
    {
      deploymentId: process.env.RAILWAY_DEPLOYMENT_ID,
      flag: process.env.EVE_PRIVATE_ACL_REPAIR,
      keys: roster.map((definition) => definition.key),
      sourceCommit: process.env.EVE_SOURCE_COMMIT,
    },
    {
      makeRequest: () =>
        requestFor(owner, {
          revokedPrincipals: [{ id: null, type: PrincipalType.PUBLIC }],
          updatedPrincipals: [],
        }),
      native: {
        AccessControlService,
        db,
        logger: {
          error: () =>
            console.error("EVE private ACL repair: native audit error"),
          warn: () =>
            console.warn("EVE private ACL repair: native audit warning"),
        },
        mongoose,
        runAuditedPermissionUpdate,
      },
      onReceipt: async (receipt) => {
        const boundedReceipt = {
          ...receipt,
          teamConfiguration: teamState
            ? { mode: teamState.mode, ...teamState.diagnostic }
            : { mode: "unclassified" },
        };
        const temporary = path.join(
          __dirname,
          ".private-acl-repair-receipt.tmp"
        );
        await fs.writeFile(temporary, JSON.stringify(boundedReceipt, null, 2), {
          mode: 0o600,
        });
        await fs.rename(
          temporary,
          path.join(__dirname, "private-acl-repair-receipt.json")
        );
        console.log("EVE private ACL repair:", JSON.stringify(boundedReceipt));
      },
      readContext: async () => {
        const current = await User.findOne({
          _id: owner._id,
          email: process.env.EVE_OWNER_EMAIL,
        }).lean();
        if (
          current?.role !== "ADMIN" ||
          current.emailVerified !== true ||
          (current.tenantId && current.tenantId !== SYSTEM_TENANT_ID) ||
          !(await db.isAgentTriggerPrincipalActive(String(current._id))) ||
          (await User.countDocuments({ role: "ADMIN" })) !== 1
        ) {
          throw new Error("VERIFIED_SOLE_OWNER_REQUIRED");
        }
        const roles = await Promise.all([
          db.findRoleByIdentifier(AccessRoleIds.AGENT_OWNER),
          db.findRoleByIdentifier(AccessRoleIds.REMOTE_AGENT_OWNER),
          db.findRoleByIdentifier(AccessRoleIds.AGENT_VIEWER),
        ]);
        return {
          ownerId: String(current._id),
          ownerRoles: roles.slice(0, 2),
          roleIds: {
            agentOwner: AccessRoleIds.AGENT_OWNER,
            remoteOwner: AccessRoleIds.REMOTE_AGENT_OWNER,
            viewer: AccessRoleIds.AGENT_VIEWER,
          },
          types: {
            agent: ResourceType.AGENT,
            public: PrincipalType.PUBLIC,
            remoteAgent: ResourceType.REMOTE_AGENT,
            user: PrincipalType.USER,
          },
          viewBits: PermissionBits.VIEW,
          viewerRole: roles[2],
        };
      },
      readResource: async (key, context) => {
        const definition = byKey.get(key);
        if (!definition) {
          throw new Error("PRIVATE_ACL_REPAIR_UNKNOWN_AGENT");
        }
        const found = await Agent.find({
          author: owner._id,
          name: definition.name,
        })
          .limit(2)
          .lean();
        if (found.length !== 1) {
          throw new Error("PRIVATE_ACL_REPAIR_EXISTING_ROSTER_REQUIRED");
        }
        const [agent] = found;
        verifyDefinition(agent, definition, owner);
        if (key === "foreman" && specialistIds) {
          classifyRepairTeam(agent.subagents, specialistIds, teamState);
        }
        const allowed = await checkPermission({
          requiredPermission: context.ownerRoles[0].permBits,
          resourceId: agent._id,
          resourceType: ResourceType.AGENT,
          role: owner.role,
          userId: context.ownerId,
        });
        if (!allowed) {
          throw new Error("AGENT_OWNER_ACCESS_FAILED");
        }
        return {
          agent,
          entries: await AclEntry.find({ resourceId: agent._id }).lean(),
          id: agent.id,
          resourceId: String(agent._id),
        };
      },
      verifyRoster: (resources) => {
        const foreman = resources.get("foreman");
        specialistIds = roster
          .filter((definition) => definition.key !== "foreman")
          .map((definition) => resources.get(definition.key)?.id);
        if (
          !foreman ||
          specialistIds.length !== 8 ||
          specialistIds.some((id) => !id)
        ) {
          throw new Error("AGENT_ROSTER_INVALID");
        }
        teamState = classifyRepairTeam(
          foreman.agent.subagents,
          specialistIds,
          teamState
        );
      },
    }
  );
}

(async () => {
  stage = "clear_receipt";
  await fs.rm(path.join(__dirname, "registration-receipt.json"), {
    force: true,
  });
  stage = "connect_database";
  await connect();
  stage = "verify_owner";
  if (process.env.EVE_OWNER_EMAIL !== "jeremy@strategicmindsai.com") {
    throw new Error("OWNER_EMAIL_NOT_CONFIGURED");
  }
  const owner = await User.findOne({
    email: process.env.EVE_OWNER_EMAIL,
  }).lean();
  if (
    owner?.role !== "ADMIN" ||
    owner.emailVerified !== true ||
    (owner.tenantId && owner.tenantId !== SYSTEM_TENANT_ID) ||
    !(await db.isAgentTriggerPrincipalActive(String(owner._id))) ||
    (await User.countDocuments({ role: "ADMIN" })) !== 1
  ) {
    throw new Error("VERIFIED_SOLE_OWNER_REQUIRED");
  }
  if (
    !Constants?.mcp_delimiter ||
    roster.length !== 9 ||
    new Set(roster.map((agent) => agent.name)).size !== 9 ||
    new Set(roster.map((agent) => agent.key)).size !== 9
  ) {
    throw new Error("AGENT_ROSTER_INVALID");
  }
  stage = "initialize_native_defaults";
  // The same native defaults/config synchronization used on first server boot.
  await db.initializeRoles();
  await runAsSystem(() => db.seedDefaultRoles());
  const appConfig = await getAppConfig({ baseOnly: true });
  await runAsSystem(() =>
    updateInterfacePermissions({
      appConfig,
      getRoleByName: db.getRoleByName,
      recordAuditEntry: db.recordAuditEntry,
      updateAccessPermissions: db.updateAccessPermissions,
    })
  );
  // Initialize the native authorization registry only. No MCP connections,
  // scheduler, model calls or user tools run during provisioning.
  createMCPServersRegistry(
    mongoose,
    appConfig?.mcpSettings?.allowedDomains,
    appConfig?.mcpSettings?.allowedAddresses,
    createMCPPolicyResolver(getAppConfig),
    resolveMCPAppsPolicy(
      appConfig?.mcpSettings?.apps,
      undefined,
      appConfig?.mcpAppSandbox?.maxPersistedAppBytes,
      appConfig?.mcpAppSandbox?.maxAdmissionRequestsPerMinute,
      appConfig?.mcpAppSandbox?.url,
      appConfig?.mcpAppSandbox?.maxActiveViews,
      appConfig?.mcpAppSandbox?.maxActionPreviewChars,
      appConfig?.mcpAppSandbox?.operationLimits
    )
  );
  const ownerRoles = await Promise.all([
    db.findRoleByIdentifier(AccessRoleIds.AGENT_OWNER),
    db.findRoleByIdentifier(AccessRoleIds.REMOTE_AGENT_OWNER),
  ]);
  if (
    ownerRoles.some((role) => role?.permBits !== 15) ||
    ownerRoles[0].resourceType !== ResourceType.AGENT ||
    ownerRoles[1].resourceType !== ResourceType.REMOTE_AGENT
  ) {
    throw new Error("NATIVE_OWNER_ROLES_INVALID");
  }
  stage = "repair_private_acl";
  await repairStoredPrivateRoster(owner);
  const records = [];
  for (const definition of roster) {
    stage = "find_agent";
    // biome-ignore lint/performance/noAwaitInLoops: Each native write and ACL read-back must finish before continuing the fixed roster.
    const found = await Agent.find({ author: owner._id, name: definition.name })
      .limit(2)
      .lean();
    if (found.length > 1) {
      throw new Error("DUPLICATE_AGENT_NAME");
    }
    let [agent] = found;
    if (!agent) {
      stage = "create_agent";
      const request = requestFor(owner, {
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
      });
      await middleware(checkCreate, request);
      await middleware(configMiddleware, request);
      agent = await invokeController(controllers.createAgent, request, 201);
    }
    stage = "verify_agent";
    const verified = await readVerified(
      agent.id,
      definition,
      owner,
      ownerRoles
    );
    records.push({
      id: verified.id,
      key: definition.key,
      name: verified.name,
      tools: verified.tools,
    });
  }
  const foreman = records.find((agent) => agent.key === "foreman");
  const specialistIds = records
    .filter((agent) => agent.key !== "foreman")
    .map((agent) => agent.id);
  if (!foreman || specialistIds.length !== 8) {
    throw new Error("AGENT_ROSTER_INVALID");
  }
  stage = "link_team";
  const before = await Agent.findOne({ id: foreman.id }).lean();
  if (!(before.subagents?.enabled || before.subagents?.agent_ids?.length)) {
    const request = requestFor(
      owner,
      {
        subagents: {
          agent_ids: specialistIds,
          allowSelf: false,
          enabled: true,
          shareFiles: false,
        },
      },
      foreman.id
    );
    await middleware(checkCreate, request);
    await middleware(configMiddleware, request);
    await middleware(checkEdit, request);
    await invokeController(controllers.updateAgent, request, 200);
  }
  stage = "verify_team";
  const verifiedForeman = await readVerified(
    foreman.id,
    roster.find((agent) => agent.key === "foreman"),
    owner,
    ownerRoles
  );
  verifyTeam(verifiedForeman.subagents, specialistIds);
  stage = "verify_unique_registry";
  if (
    (await Agent.countDocuments({
      author: owner._id,
      name: { $in: roster.map((agent) => agent.name) },
    })) !== 9
  ) {
    throw new Error("DUPLICATE_AGENT_NAME");
  }
  stage = "finish_indexes";
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init())
  );
  stage = "write_receipt";
  await fs.writeFile(
    path.join(__dirname, "registration-receipt.json"),
    JSON.stringify(
      {
        agents: records,
        controller: process.env.EVE_BASE_URL,
        ownerId: String(owner._id),
        privateOwnerGrants: 18,
        registeredAt: new Date().toISOString(),
        sourceCommit: process.env.EVE_SOURCE_COMMIT,
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
  console.log(
    `EVE registry verified: ${records.length} named agents; 18 private owner grants; Foreman delegates to 8 specialists.`
  );
})()
  .then(async () => {
    await mongoose.disconnect();
    clearTimeout(watchdog);
    process.exit(0);
  })
  .catch(async (error) => {
    const aclDiagnostic = getPrivateAclDiagnostic(error);
    const teamDiagnostic = getRepairTeamDiagnostic(error);
    console.error(
      "EVE registry bootstrap failed:",
      SAFE_ERROR.test(error.message) ? error.message : "REGISTRY_ERROR",
      {
        errorClass: [
          "Error",
          "TypeError",
          "SyntaxError",
          "AbortError",
          "TimeoutError",
        ].includes(error.name)
          ? error.name
          : "Error",
        stage,
        ...(teamDiagnostic
          ? { teamDiagnostic: JSON.stringify(teamDiagnostic) }
          : {}),
        ...(aclDiagnostic
          ? { aclDiagnostic: JSON.stringify(aclDiagnostic) }
          : {}),
      }
    );
    try {
      await mongoose.disconnect();
    } finally {
      clearTimeout(watchdog);
      process.exit(1);
    }
  });
