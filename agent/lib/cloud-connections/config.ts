import { z } from "zod";

export const CLOUD_CONNECTIONS = {
  tavus: {
    connectorEnv: "TAVUS_CONNECTOR",
    description: "Tavus account: the configured read operations.",
    principalType: "user",
    toolsEnv: "TAVUS_MCP_READ_TOOLS",
    url: "https://mcp.tavus.io/mcp",
  },
  vercel: {
    connectorEnv: "VERCEL_CONNECTOR",
    description: "Vercel account: the configured project and deployment reads.",
    principalType: "app",
    toolsEnv: "VERCEL_MCP_READ_TOOLS",
    url: "https://mcp.vercel.com",
  },
} as const;

export type CloudConnectionName = keyof typeof CLOUD_CONNECTIONS;
export type CloudConnectionEnvironment = Readonly<
  Record<string, string | undefined>
>;

const configurationSchema = z.object({
  connector: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9._/-]+$/)
    .optional(),
  readTools: z.array(z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/)).max(64),
});

/**
 * Inspect only the two named configuration values for one service.
 *
 * No token, account grant, remote catalog, or provider call is inspected.
 * Exact tool names come from an authenticated catalog and a reviewed read
 * operation; an empty list never exposes the remote server's entire surface.
 */
export const inspectCloudConnection = (
  name: CloudConnectionName,
  environment: CloudConnectionEnvironment = process.env
) => {
  const provider = CLOUD_CONNECTIONS[name];
  const connector = environment[provider.connectorEnv]?.trim() || undefined;
  const rawTools = environment[provider.toolsEnv]?.trim();
  const parsed = configurationSchema.safeParse({
    connector,
    readTools: rawTools ? rawTools.split(",").map((tool) => tool.trim()) : [],
  });
  if (!parsed.success) {
    throw new Error(
      "Invalid " +
        name +
        " connection configuration. Check " +
        provider.connectorEnv +
        " and " +
        provider.toolsEnv +
        "; use exact tool names, without wildcards."
    );
  }

  const readTools = [...new Set(parsed.data.readTools)];
  let configuration:
    | "not-configured"
    | "missing-connector"
    | "awaiting-read-catalog"
    | "configured";
  if (parsed.data.connector) {
    configuration =
      readTools.length === 0 ? "awaiting-read-catalog" : "configured";
  } else {
    configuration =
      readTools.length === 0 ? "not-configured" : "missing-connector";
  }
  return {
    authorization: "not-tested" as const,
    configuration,
    connector: parsed.data.connector ?? null,
    execution: "not-tested" as const,
    intakeRequirement:
      provider.principalType === "user"
        ? ("user-principal-required" as const)
        : ("app-grant-required" as const),
    name,
    principalType: provider.principalType,
    readTools,
    url: provider.url,
  };
};
