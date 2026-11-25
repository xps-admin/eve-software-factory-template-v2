import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const recorded = vi.hoisted(() => ({
  rejectScoped: false,
  tokenRequests: [] as unknown[][],
}));

vi.mock("@vercel/connect", async (original) => ({
  ...(await original<typeof import("@vercel/connect")>()),
  getToken: (...request: unknown[]) => {
    recorded.tokenRequests.push(request);
    const params = request[1] as { authorizationDetails?: unknown };
    return recorded.rejectScoped && params.authorizationDetails
      ? Promise.reject(new Error("Scoped request refused by test connector."))
      : Promise.resolve("test-connector-token");
  },
}));

vi.mock("@vercel/connect/eve", async (original) => ({
  ...(await original<typeof import("@vercel/connect/eve")>()),
  connectGitHubCredentials: (connector: string, params: object = {}) => ({
    installationToken: () => {
      recorded.tokenRequests.push([
        connector,
        { ...params, subject: { type: "app" } },
      ]);
      return Promise.resolve("test-connector-token");
    },
  }),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("GITHUB_INSTALLATION_ID", undefined);
  vi.stubEnv("FACTORY_TOKEN_FALLBACK", "none");
  recorded.rejectScoped = false;
  recorded.tokenRequests.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GitHub installation binding", () => {
  test("unset configuration preserves the connector default on both mint paths", async () => {
    const { connectMinter, channelInstallationToken } = await import(
      "#lib/github/lease.js"
    );
    await connectMinter(["contents:read"]);
    await channelInstallationToken();
    expect(recorded.tokenRequests).toHaveLength(2);
    for (const [connector, params] of recorded.tokenRequests) {
      expect(connector).toBe("github/test-agent");
      expect(params).not.toHaveProperty("installationId");
    }
  });

  test("narrowed, repository fallback and channel fallback use the configured installation", async () => {
    vi.stubEnv("GITHUB_INSTALLATION_ID", "185823877");
    const { connectMinter, channelInstallationToken } = await import(
      "#lib/github/lease.js"
    );
    await connectMinter(["contents:read"]);
    await connectMinter(null);
    await channelInstallationToken();
    expect(recorded.tokenRequests).toHaveLength(3);
    for (const [connector, params] of recorded.tokenRequests) {
      expect(connector).toBe("github/test-agent");
      expect(params).toMatchObject({
        installationId: "185823877",
        subject: { type: "app" },
      });
    }
    expect(recorded.tokenRequests[0][1]).toMatchObject({
      authorizationDetails: [
        {
          org: "acme",
          permissions: ["contents:read"],
          repositories: ["widgets"],
          type: "github_app_installation",
        },
      ],
    });
    expect(recorded.tokenRequests[1][1]).toMatchObject({
      authorizationDetails: [
        {
          org: "acme",
          repositories: ["widgets"],
          type: "github_app_installation",
        },
      ],
    });
    expect(recorded.tokenRequests[2][1]).not.toHaveProperty(
      "authorizationDetails"
    );
  });

  test("actual channel fallback retains the installation after scoped requests fail", async () => {
    vi.stubEnv("GITHUB_INSTALLATION_ID", "185823877");
    recorded.rejectScoped = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { mintChannelToken } = await import("#lib/github/lease.js");
    await expect(mintChannelToken()).resolves.toBe("test-connector-token");
    expect(recorded.tokenRequests).toHaveLength(3);
    for (const [, params] of recorded.tokenRequests) {
      expect(params).toHaveProperty("installationId", "185823877");
    }
    expect(recorded.tokenRequests.at(-1)?.[1]).not.toHaveProperty(
      "authorizationDetails"
    );
  });

  test.each([
    "",
    " ",
    "0",
    "01",
    "-1",
    "1.0",
    "1e8",
    "185823877/other",
    "9".repeat(21),
  ])(
    "malformed configured installation %j fails before any token request",
    async (value) => {
      vi.stubEnv("GITHUB_INSTALLATION_ID", value);
      await expect(import("#lib/github/credentials.js")).rejects.toThrow(
        /GITHUB_INSTALLATION_ID/
      );
      await expect(import("#lib/github/lease.js")).rejects.toThrow(
        /GITHUB_INSTALLATION_ID/
      );
      expect(recorded.tokenRequests).toEqual([]);
    }
  );
});
