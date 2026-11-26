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
module.exports = {
  getPrivateAclDiagnostic,
  verifyAgent,
  verifyPrivateAcl,
  verifyTeam,
};
