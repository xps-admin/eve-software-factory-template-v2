"use strict";

// Run inside the exact pinned LibreChat image with --network none. This exercises
// its real permission and audit services against controlled in-memory DB methods.
// It does not connect to MongoDB or simulate proof of a real MongoDB race.
const assert = require("node:assert/strict");
const test = require("node:test");
const mongooseLibrary = require("mongoose");
const {
  AccessControlService,
  runAuditedPermissionUpdate,
} = require("@librechat/api");
const { createModels, logger } = require("@librechat/data-schemas");
const { AclEntry } = createModels(mongooseLibrary);
const {
  AccessRoleIds,
  PermissionBits,
  PrincipalType,
  ResourceType,
} = require("librechat-data-provider");
const {
  classifyPrivateAclRepair,
  revokePrivateAclPublicViewer,
  verifyPrivateAcl,
} = require("./registry-policy.cjs");
logger.silent = true;

const objectId = (number) =>
  new mongooseLibrary.Types.ObjectId(number.toString(16).padStart(24, "0"));
const ownerId = objectId(1);
const agentResourceId = objectId(2);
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
  permBits: PermissionBits.VIEW,
  resourceType: ResourceType.AGENT,
};
const context = {
  ownerId: String(ownerId),
  ownerRoles,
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
  viewerRole,
};
const stamp = new Date("2026-11-26T00:00:00.000Z");
function initialEntries() {
  return [
    ...ownerRoles.map((role, index) => ({
      _id: objectId(10 + index),
      createdAt: stamp,
      grantedAt: stamp,
      grantedBy: ownerId,
      permBits: 15,
      principalId: ownerId,
      principalType: PrincipalType.USER,
      resourceId: agentResourceId,
      resourceType: role.resourceType,
      roleId: role._id,
      updatedAt: stamp,
    })),
    {
      _id: objectId(12),
      createdAt: stamp,
      grantedAt: stamp,
      grantedBy: ownerId,
      permBits: PermissionBits.VIEW,
      principalType: PrincipalType.PUBLIC,
      resourceId: agentResourceId,
      resourceType: ResourceType.AGENT,
      roleId: viewerRole._id,
      updatedAt: stamp,
    },
  ];
}
const copyRows = (rows) =>
  rows.map((entry) =>
    Object.fromEntries(
      Object.entries(entry).map(([key, value]) => [
        key,
        value instanceof Date ? new Date(value) : value,
      ])
    )
  );
function sameValue(actual, expected) {
  if (actual instanceof Date || expected instanceof Date) {
    return (
      actual instanceof Date &&
      expected instanceof Date &&
      actual.getTime() === expected.getTime()
    );
  }
  if (actual?._bsontype === "ObjectId" || expected?._bsontype === "ObjectId") {
    return (
      actual !== null &&
      actual !== undefined &&
      expected !== null &&
      expected !== undefined &&
      String(actual) === String(expected)
    );
  }
  return actual === expected;
}
function matchesFilter(entry, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$and") {
      assert.ok(Array.isArray(value));
      return value.every((part) => matchesFilter(entry, part));
    }
    if (key === "$or") {
      assert.ok(Array.isArray(value));
      return value.some((part) => matchesFilter(entry, part));
    }
    if (
      value &&
      typeof value === "object" &&
      !(value instanceof Date) &&
      value._bsontype !== "ObjectId"
    ) {
      return Object.entries(value).every(([operator, expected]) => {
        if (operator === "$exists") {
          return Object.hasOwn(entry, key) === expected;
        }
        if (operator === "$eq") {
          return sameValue(entry[key], expected);
        }
        throw new Error("UNEXPECTED_FILTER_OPERATOR");
      });
    }
    return sameValue(entry[key], value);
  });
}

function fixture(options = {}) {
  const events = [];
  let entries = initialEntries();
  let deleteCalls = 0;
  let deletedRows = 0;
  let leaseHeld = false;
  let nativeEntriesRead = false;
  let injected = false;
  const auditRecords = [];
  const progress = [];
  const sessions = [];
  const client = {};
  const makeSession = () => {
    const index = sessions.length;
    let active = false;
    const session = {
      abortTransaction: async () => {
        await Promise.resolve();
        events.push(`session:${index}:abort`);
        active = false;
      },
      commitTransaction: async () => {
        await Promise.resolve();
        events.push(`session:${index}:commit`);
        if (options.commitFailure && index === 1) {
          throw new Error("SYNTHETIC_COMMIT_FAILURE");
        }
        active = false;
      },
      ended: false,
      endSession: async () => {
        await Promise.resolve();
        events.push(`session:${index}:end`);
        session.ended = true;
      },
      index,
      inTransaction: () => active,
      startTransaction: (config) => {
        assert.equal(config.readPreference, "primary");
        events.push(`session:${index}:start`);
        active = true;
      },
    };
    sessions.push(session);
    return session;
  };
  const mongoose = {
    connection: {
      db: {
        collection: () => ({
          findOne: async (_query, settings) => {
            await Promise.resolve();
            events.push("probe:read");
            assert.equal(settings.session, sessions[0]);
            assert.equal(settings.session.inTransaction(), true);
            if (!options.transactions) {
              throw new mongooseLibrary.mongo.MongoServerError({
                code: 20,
                errmsg:
                  "Transaction numbers are only allowed on a replica set member or mongos",
              });
            }
            return null;
          },
        }),
        createCollection: () => {
          throw new Error("UNEXPECTED_PROBE_COLLECTION_WRITE");
        },
      },
      getClient: () => client,
    },
    mongo: mongooseLibrary.mongo,
    startSession: () => Promise.resolve(makeSession()),
  };
  function mutatePublic(kind) {
    const current = entries.find(
      (entry) => entry.principalType === PrincipalType.PUBLIC
    );
    assert.ok(current);
    if (kind === "role") {
      current.roleId = objectId(99);
      current.permBits = 3;
      current.grantedAt = new Date(stamp.getTime() + 1);
    } else if (kind === "replacement") {
      entries = entries.filter((entry) => entry !== current);
      entries.push({ ...current, _id: objectId(100) });
    } else if (kind === "duplicate") {
      entries.push({ ...current, _id: objectId(101) });
    } else {
      throw new Error("UNEXPECTED_DRIFT_KIND");
    }
  }
  const resource = () => ({
    entries: copyRows(entries),
    id: "agent_native_private_acl_fixture",
    resourceId: String(agentResourceId),
  });
  const db = {
    acquireResourceLock: async () => {
      await Promise.resolve();
      assert.equal(leaseHeld, false);
      events.push("lease:acquire");
      leaseHeld = true;
      return true;
    },
    deleteAclEntries: async (filter, settings) => {
      await Promise.resolve();
      deleteCalls += 1;
      events.push("native:delete");
      if (options.transactions) {
        assert.equal(settings.session, sessions[1]);
        assert.equal(settings.session.inTransaction(), true);
      } else {
        assert.equal(leaseHeld, true);
        assert.equal(settings.session, undefined);
      }
      if (options.beforeDelete && !injected) {
        injected = true;
        mutatePublic(options.beforeDelete);
      }
      // Exercise native schema casting without executing the query or connecting.
      const castFilter = AclEntry.deleteMany(filter).cast(AclEntry);
      const matching = entries.filter((entry) =>
        matchesFilter(entry, castFilter)
      );
      assert.ok(
        matching.length <= 1,
        "the CAS filter must bind one immutable row"
      );
      assert.ok(
        matching.every(
          (entry) =>
            entry.principalType === PrincipalType.PUBLIC &&
            entry.permBits === PermissionBits.VIEW &&
            sameValue(entry.roleId, viewerRole._id)
        )
      );
      if (options.deleteResult) {
        return options.deleteResult;
      }
      entries = entries.filter((entry) => !matching.includes(entry));
      deletedRows += matching.length;
      return { acknowledged: true, deletedCount: matching.length };
    },
    findEntriesByPrincipalsAndResource: async (
      principals,
      type,
      id,
      session
    ) => {
      await Promise.resolve();
      events.push("native:entries");
      nativeEntriesRead = true;
      assert.equal(type, ResourceType.AGENT);
      assert.equal(String(id), String(agentResourceId));
      assert.deepEqual(principals, [{ principalType: PrincipalType.PUBLIC }]);
      if (options.transactions) {
        assert.equal(session, sessions[1]);
      } else {
        assert.equal(leaseHeld, true);
      }
      return copyRows(
        entries.filter(
          (entry) =>
            entry.principalType === PrincipalType.PUBLIC &&
            entry.resourceType === type
        )
      );
    },
    findRolesByResourceType: async (type) => {
      await Promise.resolve();
      events.push("native:roles");
      assert.equal(type, ResourceType.AGENT);
      return [ownerRoles[0], viewerRole];
    },
    getAgent: () =>
      Promise.resolve({
        _id: agentResourceId,
        author: ownerId,
        id: "agent_native_private_acl_fixture",
        name: "Foreman",
      }),
    recordAuditEntry: async (input) => {
      await Promise.resolve();
      events.push("native:audit");
      auditRecords.push(input);
      if (options.audit === "throw") {
        throw new Error("SYNTHETIC_AUDIT_FAILURE");
      }
      if (options.audit === "null") {
        return null;
      }
      return { _id: objectId(200 + auditRecords.length) };
    },
    releaseResourceLock: async () => {
      await Promise.resolve();
      events.push("lease:release");
      leaseHeld = false;
    },
    renewResourceLock: async () => {
      await Promise.resolve();
      events.push("lease:renew");
      return !options.loseLease;
    },
  };
  const native = {
    AccessControlService,
    db,
    logger: { debug: () => undefined, error: () => undefined },
    mongoose,
    runAuditedPermissionUpdate,
  };
  const request = {
    headers: {},
    originalUrl: "/eve/startup/private-acl-repair",
    user: {
      email: "owner@example.test",
      id: String(ownerId),
      name: "Synthetic owner",
      role: "ADMIN",
    },
  };
  const revalidate = async () => {
    await Promise.resolve();
    events.push("repair:revalidate");
    if (options.hookDrift && nativeEntriesRead && !injected) {
      injected = true;
      mutatePublic(options.hookDrift);
    }
    return { context, resource: resource() };
  };
  return {
    auditRecords,
    get deleteCalls() {
      return deleteCalls;
    },
    get deletedRows() {
      return deletedRows;
    },
    get entries() {
      return entries;
    },
    events,
    get leaseHeld() {
      return leaseHeld;
    },
    progress,
    resource,
    run: () =>
      revokePrivateAclPublicViewer({
        context,
        native,
        onProgress: (item) => progress.push(item),
        plan: classifyPrivateAclRepair(resource(), context),
        request,
        revalidate,
      }),
    sessions,
  };
}

for (const transactions of [false, true]) {
  test(`actual native ${transactions ? "transaction" : "lease"} path removes only the verified public viewer`, async () => {
    const run = fixture({ transactions });
    await run.run();
    assert.equal(run.deleteCalls, 1);
    assert.equal(run.deletedRows, 1);
    assert.equal(run.entries.length, 2);
    verifyPrivateAcl(run.entries, {
      ownerId: String(ownerId),
      principalType: PrincipalType.USER,
      roles: ownerRoles,
    });
    assert.ok(run.events.includes("probe:read"));
    assert.ok(
      run.events.indexOf("native:audit") < run.events.indexOf("native:delete")
    );
    assert.ok(run.auditRecords.length >= 1);
    assert.equal(run.auditRecords[0].actor.id, String(ownerId));
    assert.ok(run.sessions.every((session) => session.ended));
    assert.equal(run.leaseHeld, false);
    if (transactions) {
      assert.equal(run.sessions.length, 2);
      assert.ok(run.events.includes("session:1:commit"));
      assert.equal(run.events.includes("lease:acquire"), false);
    } else {
      assert.equal(run.sessions.length, 1);
      assert.ok(run.events.includes("lease:acquire"));
      assert.ok(run.events.includes("lease:release"));
    }
  });
  for (const audit of ["throw", "null"]) {
    test(`native ${transactions ? "transaction" : "lease"} audit ${audit} stops before any ACL delete`, async () => {
      const run = fixture({ audit, transactions });
      await assert.rejects(run.run());
      assert.equal(run.deleteCalls, 0);
      assert.equal(run.deletedRows, 0);
      assert.equal(run.entries.length, 3);
      assert.ok(run.sessions.every((session) => session.ended));
      assert.equal(run.leaseHeld, false);
    });
  }
  test(`native ${transactions ? "transaction" : "lease"} hook reclassification rejects public role drift`, async () => {
    const run = fixture({ hookDrift: "role", transactions });
    await assert.rejects(run.run());
    assert.equal(run.deleteCalls, 0);
    assert.equal(run.deletedRows, 0);
    assert.ok(run.sessions.every((session) => session.ended));
    assert.equal(run.leaseHeld, false);
  });
  for (const beforeDelete of ["role", "replacement"]) {
    test(`native ${transactions ? "transaction" : "lease"} CAS preserves a concurrently changed ${beforeDelete}`, async () => {
      const run = fixture({ beforeDelete, transactions });
      await assert.rejects(run.run());
      assert.equal(run.deleteCalls, 1);
      assert.equal(run.deletedRows, 0);
      assert.equal(run.entries.length, 3);
      assert.ok(run.sessions.every((session) => session.ended));
      assert.equal(run.leaseHeld, false);
    });
  }
  test(`native ${transactions ? "transaction" : "lease"} does not delete a new duplicate public row`, async () => {
    const run = fixture({ beforeDelete: "duplicate", transactions });
    await assert.rejects(run.run());
    assert.equal(run.deleteCalls, 1);
    assert.equal(run.deletedRows, 1);
    assert.ok(
      run.entries.some((entry) => String(entry._id) === String(objectId(101)))
    );
    assert.throws(() =>
      verifyPrivateAcl(run.entries, {
        ownerId: String(ownerId),
        principalType: PrincipalType.USER,
        roles: ownerRoles,
      })
    );
    assert.ok(run.sessions.every((session) => session.ended));
    assert.equal(run.leaseHeld, false);
  });
}
for (const deleteResult of [
  { acknowledged: false, deletedCount: 1 },
  { acknowledged: true, deletedCount: 0 },
  { acknowledged: true, deletedCount: 2 },
]) {
  test(`ambiguous delete receipt ${JSON.stringify(deleteResult)} never reports repair success`, async () => {
    const run = fixture({ deleteResult });
    await assert.rejects(run.run());
    assert.equal(run.deleteCalls, 1);
    assert.equal(run.deletedRows, 0);
    assert.equal(run.leaseHeld, false);
  });
}
test("native lost lease stops before delete and releases its lease", async () => {
  const run = fixture({ loseLease: true });
  await assert.rejects(run.run());
  assert.equal(run.deleteCalls, 0);
  assert.equal(run.deletedRows, 0);
  assert.ok(run.events.includes("lease:release"));
  assert.equal(run.leaseHeld, false);
});

test("native commit failure never promotes delete acknowledgment to verified success", async () => {
  const run = fixture({ commitFailure: true, transactions: true });
  let result;
  await assert.rejects(
    async () => {
      result = await run.run();
    },
    { message: "SYNTHETIC_COMMIT_FAILURE" }
  );
  assert.equal(result, undefined);
  assert.equal(run.deleteCalls, 1);
  assert.ok(run.progress.some((item) => item.deleteAcknowledged === true));
  assert.ok(run.progress.every((item) => item.privateVerified !== true));
  assert.ok(run.events.includes("session:1:abort"));
  assert.ok(run.events.includes("session:1:end"));
  assert.ok(run.sessions.every((session) => session.ended));
  assert.equal(run.leaseHeld, false);
  // The controlled DB callback records a write before commit. Its abort does
  // not emulate MongoDB rollback; this proves failure/receipt handling only.
  assert.equal(run.deletedRows, 1);
});
