"use strict";

function exactValues(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    new Set(actual).size === actual.length &&
    expected.every((value) => actual.includes(value))
  );
}
function verifyAgent(agent, definition, delimiter) {
  const required = definition.tools.map(
    (name) => `${name}${delimiter}eve_factory`
  );
  if (!exactValues(agent.tools, required)) {
    throw new Error("AGENT_TOOL_REGISTRATION_FAILED");
  }
  if (
    agent.model !== "reflection/beam-free" ||
    agent.provider !== "Vercel Free"
  ) {
    throw new Error("AGENT_PROVIDER_MISMATCH");
  }
}
function verifyTeam(subagents, expectedIds) {
  if (
    subagents?.enabled !== true ||
    subagents.allowSelf !== false ||
    subagents.shareFiles !== false ||
    !exactValues(subagents.agent_ids, expectedIds)
  ) {
    throw new Error("FOREMAN_TEAM_REGISTRATION_FAILED");
  }
}
// Only errors created here can carry this bounded, identity-free diagnostic.
const privateAclDiagnostics = new WeakMap();
function getPrivateAclDiagnostic(error) {
  return privateAclDiagnostics.get(error);
}
function summarizePrivateAcl(entries, { ownerId, principalType, roles }) {
  const safeEntries = Array.isArray(entries) ? entries.slice(0, 32) : [];
  const safeRoles = Array.isArray(roles) ? roles.slice(0, 2) : [];
  const matchesRole = (entry, role) =>
    entry?.resourceType === role?.resourceType &&
    String(entry?.roleId) === String(role?._id);
  const fieldType = (value) => (value === null ? "null" : typeof value);
  return {
    entryCount: Array.isArray(entries) ? entries.length : null,
    inspectedEntryCount: safeEntries.length,
    inspectedExactMatchCounts: safeRoles.map(
      (role) =>
        safeEntries.filter(
          (entry) =>
            matchesRole(entry, role) &&
            entry?.principalType === principalType &&
            String(entry?.principalId) === ownerId &&
            String(entry?.grantedBy) === ownerId &&
            entry?.permBits === 15 &&
            !entry?.expiredAt &&
            !entry?.inheritedFrom
        ).length
    ),
    inspectedUnexpectedRoleCount: safeEntries.filter(
      (entry) => !safeRoles.some((role) => matchesRole(entry, role))
    ).length,
    inspectionTruncated: Array.isArray(entries) && entries.length > 32,
    roleCount: Array.isArray(roles) ? roles.length : null,
    rolesHaveOwnerPermissions:
      safeRoles.length === 2 &&
      safeRoles.every((role) => role?.permBits === 15),
    rows: safeEntries.slice(0, 4).map((entry) => ({
      fieldTypes: Object.fromEntries(
        ["principalId", "grantedBy", "roleId", "permBits"].map((key) => [
          key,
          fieldType(entry?.[key]),
        ])
      ),
      grantorMatchesOwner: String(entry?.grantedBy) === ownerId,
      hasExpiration: Boolean(entry?.expiredAt),
      hasInheritance: Boolean(entry?.inheritedFrom),
      permissionsMatch: entry?.permBits === 15,
      principalMatchesOwner: String(entry?.principalId) === ownerId,
      principalTypeMatches: entry?.principalType === principalType,
      resourceTypeMatches: safeRoles.map(
        (role) => entry?.resourceType === role?.resourceType
      ),
      roleIdMatches: safeRoles.map(
        (role) => String(entry?.roleId) === String(role?._id)
      ),
    })),
  };
}
function verifyPrivateAcl(entries, { ownerId, principalType, roles }) {
  if (
    !Array.isArray(entries) ||
    entries.length !== 2 ||
    roles.length !== 2 ||
    roles.some((role) => {
      const matching = entries.filter(
        (entry) =>
          entry.resourceType === role.resourceType &&
          String(entry.roleId) === String(role._id) &&
          entry.principalType === principalType &&
          String(entry.principalId) === ownerId &&
          String(entry.grantedBy) === ownerId &&
          entry.permBits === 15 &&
          role.permBits === 15 &&
          !entry.expiredAt &&
          !entry.inheritedFrom
      );
      return matching.length !== 1;
    })
  ) {
    const error = new Error("AGENT_PRIVATE_OWNER_ACL_MISMATCH");
    try {
      privateAclDiagnostics.set(
        error,
        summarizePrivateAcl(entries, { ownerId, principalType, roles })
      );
    } catch {
      // Diagnostics must never replace the original fail-closed exception.
      privateAclDiagnostics.set(error, { diagnosticUnavailable: true });
    }
    throw error;
  }
}

const REPAIR_ROW_FIELDS = [
  "_id",
  "resourceType",
  "resourceId",
  "principalType",
  "principalId",
  "roleId",
  "permBits",
  "grantedBy",
  "grantedAt",
  "expiredAt",
  "inheritedFrom",
  "__v",
];
const REPAIR_ID_FIELDS = new Set([
  "_id",
  "resourceId",
  "principalId",
  "roleId",
  "grantedBy",
  "inheritedFrom",
]);
const REPAIR_SOURCE_PATTERN = /^[a-f0-9]{40}$/;
const REPAIR_DEPLOYMENT_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const REPAIR_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
const REPAIR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,80}$/;
function repairFail(code) {
  throw new Error(code);
}
function isRepairFieldAbsent(value) {
  return value === null || value === undefined;
}
function repairRowSnapshot(row) {
  return Object.fromEntries(
    REPAIR_ROW_FIELDS.map((field) => {
      const value = row[field];
      if (isRepairFieldAbsent(value)) {
        return [field, value];
      }
      if (value instanceof Date) {
        return [field, value.toISOString()];
      }
      return [field, REPAIR_ID_FIELDS.has(field) ? String(value) : value];
    })
  );
}
function repairFingerprint(value) {
  return JSON.stringify(value, (_key, entry) =>
    entry === undefined ? { absent: true } : entry
  );
}
function verifyRepairContext(context) {
  const { ownerRoles, viewerRole, types, roleIds } = context;
  if (
    !context.ownerId ||
    context.viewBits !== 1 ||
    types?.user !== "user" ||
    types.public !== "public" ||
    !Array.isArray(ownerRoles) ||
    ownerRoles.length !== 2 ||
    ownerRoles[0]?.accessRoleId !== roleIds.agentOwner ||
    ownerRoles[0]?.resourceType !== types.agent ||
    ownerRoles[1]?.accessRoleId !== roleIds.remoteOwner ||
    ownerRoles[1]?.resourceType !== types.remoteAgent ||
    ownerRoles.some((role) => !role?._id || role.permBits !== 15) ||
    String(ownerRoles[0]._id) === String(ownerRoles[1]._id) ||
    viewerRole?.accessRoleId !== roleIds.viewer ||
    !viewerRole?._id ||
    viewerRole.resourceType !== types.agent ||
    viewerRole.permBits !== 1
  ) {
    repairFail("PRIVATE_ACL_REPAIR_NATIVE_ROLES_INVALID");
  }
}
function classifyPrivateAclRepair(resource, context) {
  verifyRepairContext(context);
  const { entries, id, resourceId } = resource;
  if (
    typeof id !== "string" ||
    !id ||
    typeof resourceId !== "string" ||
    !resourceId ||
    !Array.isArray(entries) ||
    ![2, 3].includes(entries.length) ||
    entries.some(
      (entry) => !entry?._id || String(entry.resourceId) !== resourceId
    ) ||
    new Set(entries.map((entry) => String(entry._id))).size !== entries.length
  ) {
    repairFail("PRIVATE_ACL_REPAIR_RESOURCE_INVALID");
  }
  const ownerRows = entries.filter(
    (entry) =>
      entry.principalType === context.types.user &&
      context.ownerRoles.some(
        (role) =>
          entry.resourceType === role.resourceType &&
          String(entry.roleId) === String(role._id)
      )
  );
  verifyPrivateAcl(ownerRows, {
    ownerId: context.ownerId,
    principalType: context.types.user,
    roles: context.ownerRoles,
  });
  const extras = entries.filter((entry) => !ownerRows.includes(entry));
  const [extra] = extras;
  if (
    extras.length > 1 ||
    (extra &&
      (extra.principalType !== context.types.public ||
        !isRepairFieldAbsent(extra.principalId) ||
        extra.resourceType !== context.types.agent ||
        String(extra.roleId) !== String(context.viewerRole._id) ||
        extra.permBits !== 1 ||
        String(extra.grantedBy) !== context.ownerId ||
        !isRepairFieldAbsent(extra.expiredAt) ||
        !isRepairFieldAbsent(extra.inheritedFrom)))
  ) {
    repairFail("PRIVATE_ACL_REPAIR_EXTRA_GRANT_REJECTED");
  }
  const owners = ownerRows
    .map(repairRowSnapshot)
    .sort((left, right) => left._id.localeCompare(right._id));
  const publicRow = extra ? repairRowSnapshot(extra) : null;
  const binding = {
    id,
    ownerId: context.ownerId,
    resourceId,
    roles: [...context.ownerRoles, context.viewerRole].map((role) => ({
      accessRoleId: role.accessRoleId,
      id: String(role._id),
      permBits: role.permBits,
      resourceType: role.resourceType,
    })),
  };
  return {
    binding: repairFingerprint(binding),
    fingerprint: repairFingerprint({ binding, owners, publicRow }),
    id,
    ownerRows: owners,
    publicRow,
    resourceId,
  };
}
function verifyRemovalChange(changes, context) {
  const [change] = changes?.aclChanges || [];
  if (
    !Array.isArray(changes?.aclChanges) ||
    changes.aclChanges.length !== 1 ||
    !Array.isArray(changes.insightsChanges) ||
    changes.insightsChanges.length !== 0 ||
    change?.action !== "removed" ||
    change.principal?.type !== context.types.public ||
    change.principal.id !== null ||
    change.previous?.permBits !== 1 ||
    String(change.previous?.roleId) !== String(context.viewerRole._id) ||
    change.written !== null
  ) {
    repairFail("PRIVATE_ACL_REPAIR_PLANNED_CHANGE_MISMATCH");
  }
}
async function revokePrivateAclPublicViewer({
  plan,
  context,
  revalidate,
  native,
  request,
  onProgress = () => Promise.resolve(),
}) {
  if (!plan.publicRow) {
    repairFail("PRIVATE_ACL_REPAIR_PUBLIC_ROW_REQUIRED");
  }
  let hookCalls = 0;
  let deleteAttempts = 0;
  let auditCount = 0;
  let auditConfirmed = false;
  let deleteAcknowledged = false;
  let hookAccepted = false;
  const service = new native.AccessControlService(native.mongoose, {
    ...native.db,
    deleteAclEntries: async (filter, options) => {
      if (!(hookAccepted && auditConfirmed) || deleteAttempts !== 0) {
        repairFail("PRIVATE_ACL_REPAIR_WRITE_NOT_AUTHORIZED");
      }
      deleteAttempts += 1;
      const exact = Object.fromEntries(
        Object.entries(plan.publicRow).map(([field, value]) => [
          field,
          value === undefined ? { $exists: false } : value,
        ])
      );
      const result = await native.db.deleteAclEntries(
        { $and: [filter, exact] },
        options
      );
      if (result?.acknowledged !== true || result.deletedCount !== 1) {
        repairFail("PRIVATE_ACL_REPAIR_DELETE_UNCONFIRMED");
      }
      deleteAcknowledged = true;
      await onProgress({ auditConfirmed, deleteAcknowledged });
      return result;
    },
  });
  const result = await native.runAuditedPermissionUpdate({
    deps: {
      getAgent: native.db.getAgent,
      logger: native.logger,
      recordAuditEntry: async (entry, options) => {
        const saved = await native.db.recordAuditEntry(entry, {
          ...options,
          failClosed: true,
        });
        if (!saved?._id) {
          repairFail("PRIVATE_ACL_REPAIR_AUDIT_UNCONFIRMED");
        }
        auditCount += 1;
        return saved;
      },
    },
    failClosed: true,
    req: request,
    resourceId: plan.resourceId,
    resourceType: context.types.agent,
    update: (auditBeforeWrite, auditAfterWrite) =>
      service.bulkUpdateResourcePermissions({
        afterWrite: auditAfterWrite,
        beforeWrite: async (changes) => {
          hookCalls += 1;
          if (hookCalls !== 1) {
            repairFail("PRIVATE_ACL_REPAIR_REPLAY_REJECTED");
          }
          const current = await revalidate();
          const observed = classifyPrivateAclRepair(
            current.resource,
            current.context
          );
          if (observed.fingerprint !== plan.fingerprint) {
            repairFail("PRIVATE_ACL_REPAIR_PREFLIGHT_DRIFT");
          }
          verifyRemovalChange(changes, context);
          const auditsBefore = auditCount;
          await auditBeforeWrite(changes);
          if (auditCount !== auditsBefore + 1) {
            repairFail("PRIVATE_ACL_REPAIR_AUDIT_UNCONFIRMED");
          }
          auditConfirmed = true;
          await onProgress({ auditConfirmed, deleteAcknowledged });
          hookAccepted = true;
        },
        grantedBy: context.ownerId,
        resourceId: plan.resourceId,
        resourceType: context.types.agent,
        revokedPrincipals: [{ id: null, type: context.types.public }],
        updatedPrincipals: [],
      }),
  });
  if (
    !Array.isArray(result?.errors) ||
    result.errors.length !== 0 ||
    !hookAccepted ||
    !auditConfirmed ||
    !deleteAcknowledged
  ) {
    repairFail("PRIVATE_ACL_REPAIR_NATIVE_RESULT_UNCONFIRMED");
  }
  const current = await revalidate();
  const after = classifyPrivateAclRepair(current.resource, current.context);
  if (
    after.publicRow ||
    after.binding !== plan.binding ||
    repairFingerprint(after.ownerRows) !== repairFingerprint(plan.ownerRows)
  ) {
    repairFail("PRIVATE_ACL_REPAIR_POSTCHECK_FAILED");
  }
  verifyPrivateAcl(current.resource.entries, {
    ownerId: current.context.ownerId,
    principalType: current.context.types.user,
    roles: current.context.ownerRoles,
  });
  return { auditConfirmed, deleteAcknowledged, privateVerified: true };
}
function privateRepairRequested(options) {
  if (isRepairFieldAbsent(options.flag) || options.flag === "") {
    return false;
  }
  if (options.flag !== "public-viewer-v1") {
    repairFail("PRIVATE_ACL_REPAIR_OPT_IN_INVALID");
  }
  if (
    !REPAIR_SOURCE_PATTERN.test(options.sourceCommit || "") ||
    (options.deploymentId &&
      !REPAIR_DEPLOYMENT_PATTERN.test(options.deploymentId)) ||
    !Array.isArray(options.keys) ||
    options.keys.length !== 9 ||
    new Set(options.keys).size !== 9 ||
    options.keys.some((key) => !REPAIR_KEY_PATTERN.test(key))
  ) {
    repairFail("PRIVATE_ACL_REPAIR_SCOPE_INVALID");
  }
  return true;
}
async function repairPrivateRoster(options, deps) {
  if (!privateRepairRequested(options)) {
    return null;
  }
  const receipt = {
    auditConfirmedKeys: [],
    deleteAcknowledgedKeys: [],
    deploymentId: options.deploymentId || null,
    plannedKeys: [],
    preflightCount: 0,
    privateVerifiedKeys: [],
    sourceCommit: options.sourceCommit,
    status: "preflight",
  };
  const emit = () =>
    deps.onReceipt({
      ...receipt,
      auditConfirmedKeys: [...receipt.auditConfirmedKeys],
      deleteAcknowledgedKeys: [...receipt.deleteAcknowledgedKeys],
      plannedKeys: [...receipt.plannedKeys],
      privateVerifiedKeys: [...receipt.privateVerifiedKeys],
    });
  try {
    const context = await deps.readContext();
    verifyRepairContext(context);
    const resources = new Map(
      await Promise.all(
        options.keys.map(async (key) => [
          key,
          await deps.readResource(key, context),
        ])
      )
    );
    const plans = new Map(
      [...resources].map(([key, resource]) => [
        key,
        classifyPrivateAclRepair(resource, context),
      ])
    );
    if (
      new Set([...plans.values()].map((plan) => plan.resourceId)).size !== 9 ||
      new Set([...plans.values()].map((plan) => plan.id)).size !== 9
    ) {
      repairFail("PRIVATE_ACL_REPAIR_DUPLICATE_RESOURCE");
    }
    await deps.verifyRoster(resources);
    receipt.preflightCount = 9;
    receipt.plannedKeys = options.keys.filter(
      (key) => plans.get(key).publicRow
    );
    await emit();
    for (const key of receipt.plannedKeys) {
      const plan = plans.get(key);
      // biome-ignore lint/performance/noAwaitInLoops: Each bounded removal and post-read must finish before the next resource.
      await revokePrivateAclPublicViewer({
        context,
        native: deps.native,
        onProgress: async ({ auditConfirmed, deleteAcknowledged }) => {
          if (auditConfirmed && !receipt.auditConfirmedKeys.includes(key)) {
            receipt.auditConfirmedKeys.push(key);
          }
          if (
            deleteAcknowledged &&
            !receipt.deleteAcknowledgedKeys.includes(key)
          ) {
            receipt.deleteAcknowledgedKeys.push(key);
          }
          await emit();
        },
        plan,
        request: deps.makeRequest(key, context),
        revalidate: async () => {
          const freshContext = await deps.readContext();
          return {
            context: freshContext,
            resource: await deps.readResource(key, freshContext),
          };
        },
      });
      receipt.privateVerifiedKeys.push(key);
      await emit();
    }
    const finalContext = await deps.readContext();
    const finalResources = new Map(
      await Promise.all(
        options.keys.map(async (key) => [
          key,
          await deps.readResource(key, finalContext),
        ])
      )
    );
    for (const [key, resource] of finalResources) {
      const finalPlan = classifyPrivateAclRepair(resource, finalContext);
      const original = plans.get(key);
      if (
        finalPlan.publicRow ||
        finalPlan.binding !== original.binding ||
        repairFingerprint(finalPlan.ownerRows) !==
          repairFingerprint(original.ownerRows)
      ) {
        repairFail("PRIVATE_ACL_REPAIR_FINAL_ROSTER_MISMATCH");
      }
      verifyPrivateAcl(resource.entries, {
        ownerId: finalContext.ownerId,
        principalType: finalContext.types.user,
        roles: finalContext.ownerRoles,
      });
    }
    await deps.verifyRoster(finalResources);
    receipt.status = "verified";
    receipt.privateVerifiedKeys = [...options.keys];
    await emit();
    return receipt;
  } catch (error) {
    receipt.status = "blocked";
    receipt.code = REPAIR_CODE_PATTERN.test(error.message || "")
      ? error.message
      : "PRIVATE_ACL_REPAIR_FAILED";
    try {
      await emit();
    } catch {
      // Preserve the original failure; readiness remains blocked if receipt storage fails.
    }
    throw error;
  }
}

const repairTeamDiagnostics = new WeakMap();
const REPAIR_TEAM_KEYS = new Set([
  "enabled",
  "allowSelf",
  "shareFiles",
  "agent_ids",
]);
function getRepairTeamDiagnostic(error) {
  return repairTeamDiagnostics.get(error);
}
function repairTeamShape(subagents, expectedIds) {
  const object =
    subagents !== null &&
    typeof subagents === "object" &&
    !Array.isArray(subagents);
  const plainObject =
    object &&
    (Object.getPrototypeOf(subagents) === Object.prototype ||
      Object.getPrototypeOf(subagents) === null);
  const fieldType = (value) => {
    if (value === undefined) {
      return "absent";
    }
    if (value === null) {
      return "null";
    }
    return Array.isArray(value) ? "array" : typeof value;
  };
  const ids = plainObject ? subagents.agent_ids : undefined;
  return {
    agentIdCount: Array.isArray(ids) ? ids.length : null,
    agentIdsType: fieldType(ids),
    allowSelf:
      plainObject && typeof subagents.allowSelf === "boolean"
        ? subagents.allowSelf
        : null,
    allowSelfType: fieldType(plainObject ? subagents.allowSelf : undefined),
    enabled:
      plainObject && typeof subagents.enabled === "boolean"
        ? subagents.enabled
        : null,
    enabledType: fieldType(plainObject ? subagents.enabled : undefined),
    exactExpectedSet:
      Array.isArray(ids) &&
      ids.length === expectedIds.length &&
      exactValues(ids, expectedIds),
    knownKeysOnly:
      subagents === undefined ||
      (plainObject &&
        Object.keys(subagents).every((key) => REPAIR_TEAM_KEYS.has(key))),
    plainObject,
    present: subagents !== undefined,
    shape: fieldType(subagents),
    shareFiles:
      plainObject && typeof subagents.shareFiles === "boolean"
        ? subagents.shareFiles
        : null,
    shareFilesType: fieldType(plainObject ? subagents.shareFiles : undefined),
  };
}
function repairTeamMode(subagents, expectedIds, diagnostic) {
  if (subagents === undefined) {
    return "initialization_pending";
  }
  if (!(diagnostic.plainObject && diagnostic.knownKeysOnly)) {
    repairFail("FOREMAN_TEAM_REGISTRATION_FAILED");
  }
  for (const flag of ["enabled", "allowSelf", "shareFiles"]) {
    if (subagents[flag] !== undefined && typeof subagents[flag] !== "boolean") {
      repairFail("FOREMAN_TEAM_REGISTRATION_FAILED");
    }
  }
  const ids = subagents.agent_ids;
  if (
    ids !== undefined &&
    (!(Array.isArray(ids) && [0, expectedIds.length].includes(ids.length)) ||
      ids.some((id) => typeof id !== "string"))
  ) {
    repairFail("FOREMAN_TEAM_REGISTRATION_FAILED");
  }
  const empty =
    subagents.enabled !== true &&
    subagents.allowSelf !== true &&
    subagents.shareFiles !== true &&
    (ids === undefined || ids.length === 0);
  if (empty) {
    return "initialization_pending";
  }
  verifyTeam(subagents, expectedIds);
  return "configured";
}
function classifyRepairTeam(subagents, expectedIds, previousState) {
  const diagnostic = repairTeamShape(subagents, expectedIds);
  try {
    const mode = repairTeamMode(subagents, expectedIds, diagnostic);
    const snapshot = repairFingerprint({
      agent_ids:
        subagents?.agent_ids === undefined
          ? undefined
          : [...subagents.agent_ids].sort(),
      allowSelf: subagents?.allowSelf,
      enabled: subagents?.enabled,
      present: subagents !== undefined,
      shareFiles: subagents?.shareFiles,
    });
    if (previousState && snapshot !== previousState.snapshot) {
      repairFail("FOREMAN_TEAM_STATE_CHANGED");
    }
    return { diagnostic, mode, snapshot };
  } catch (error) {
    repairTeamDiagnostics.set(error, {
      ...diagnostic,
      snapshotMatches: previousState ? false : null,
    });
    throw error;
  }
}

module.exports = {
  classifyPrivateAclRepair,
  classifyRepairTeam,
  getPrivateAclDiagnostic,
  getRepairTeamDiagnostic,
  repairPrivateRoster,
  revokePrivateAclPublicViewer,
  verifyAgent,
  verifyPrivateAcl,
  verifyTeam,
};
