import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { inspectCloudConnection } from "#lib/cloud-connections/config.js";
import { cloudMcpConnection } from "#lib/cloud-connections/connection.js";

// Synthetic tool names are intentional: they are not provider catalog claims.
const vercel = {
  VERCEL_CONNECTOR: "vercel/test-factory",
  VERCEL_MCP_READ_TOOLS: "read_fixture,read_second_fixture",
};
const tavus = {
  TAVUS_CONNECTOR: "tavus/test-factory",
  TAVUS_MCP_READ_TOOLS: "read_fixture",
};

const network = vi.fn(() => {
  throw new Error("Connection construction must not request credentials.");
});

beforeEach(() => {
  network.mockClear();
  vi.stubGlobal("fetch", network);
});

afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("optional cloud connections", () => {
  test("missing setup never exposes every remote tool", () => {
    expect(cloudMcpConnection("vercel", "service", {})).toBeNull();
    expect(
      cloudMcpConnection("vercel", "service", {
        VERCEL_CONNECTOR: vercel.VERCEL_CONNECTOR,
      })
    ).toBeNull();
    expect(inspectCloudConnection("vercel", {})).toMatchObject({
      authorization: "not-tested",
      configuration: "not-configured",
      execution: "not-tested",
      readTools: [],
    });
  });

  test("partial setup reports the missing step", () => {
    expect(
      inspectCloudConnection("vercel", {
        VERCEL_CONNECTOR: vercel.VERCEL_CONNECTOR,
      }).configuration
    ).toBe("awaiting-read-catalog");
    expect(
      inspectCloudConnection("vercel", {
        VERCEL_MCP_READ_TOOLS: "read_fixture",
      }).configuration
    ).toBe("missing-connector");
  });

  test.each(["*", "read_*", "read_fixture,", "https://other.test/tool"])(
    "rejects an invalid or broad filter: %s",
    (filter) => {
      expect(() =>
        inspectCloudConnection("vercel", {
          ...vercel,
          VERCEL_MCP_READ_TOOLS: filter,
        })
      ).toThrow("Invalid vercel connection configuration");
    }
  );

  test("bounds configuration and never repeats its value in errors", () => {
    const secretLikeValue = "not a connector credential";
    expect(() =>
      inspectCloudConnection("vercel", {
        ...vercel,
        VERCEL_CONNECTOR: secretLikeValue,
      })
    ).toThrow("Invalid vercel connection configuration");
    try {
      inspectCloudConnection("vercel", {
        ...vercel,
        VERCEL_CONNECTOR: secretLikeValue,
      });
    } catch (error) {
      expect(String(error)).not.toContain(secretLikeValue);
    }
    expect(() =>
      inspectCloudConnection("vercel", {
        ...vercel,
        VERCEL_MCP_READ_TOOLS: Array.from(
          { length: 65 },
          (_, index) => `read_${index}`
        ).join(","),
      })
    ).toThrow();
  });

  test("app auth keeps exact reads and the fixed native Vercel endpoint", () => {
    const connection = cloudMcpConnection("vercel", "service", vercel);
    expect(connection).toMatchObject({
      auth: { principalType: "app" },
      instanceKey: "vercel:vercel/test-factory",
      tools: { allow: ["read_fixture", "read_second_fixture"] },
      url: "https://mcp.vercel.com",
    });
  });

  test.each([undefined, "service", "runtime", "local-dev"])(
    "Tavus is unavailable to a non-user principal: %s",
    (principalType) => {
      expect(cloudMcpConnection("tavus", principalType, tavus)).toBeNull();
    }
  );

  test("Tavus uses the current user's brokered grant", () => {
    expect(cloudMcpConnection("tavus", "user", tavus)).toMatchObject({
      auth: { principalType: "user" },
      instanceKey: "tavus:tavus/test-factory",
      tools: { allow: ["read_fixture"] },
      url: "https://mcp.tavus.io/mcp",
    });
    expect(inspectCloudConnection("tavus", tavus)).toMatchObject({
      authorization: "not-tested",
      configuration: "configured",
      execution: "not-tested",
      intakeRequirement: "user-principal-required",
    });
  });

  test("duplicate names collapse without adding any tools", () => {
    expect(
      inspectCloudConnection("vercel", {
        ...vercel,
        VERCEL_MCP_READ_TOOLS: "read_fixture, read_fixture",
      }).readTools
    ).toEqual(["read_fixture"]);
  });
});
