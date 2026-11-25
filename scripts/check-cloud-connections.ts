import {
  CLOUD_CONNECTIONS,
  type CloudConnectionName,
  inspectCloudConnection,
} from "../agent/lib/cloud-connections/config.ts";

/**
 * Bounded offline check: two configurations, zero remote calls or model runs.
 * Configured is not authenticated, executed, or independently verified.
 */
const names = Object.keys(CLOUD_CONNECTIONS) as CloudConnectionName[];
const results = names.map((name) => {
  try {
    return inspectCloudConnection(name);
  } catch {
    process.exitCode = 1;
    return {
      configuration: "invalid",
      name,
      reason: "Check the named connector and exact read-tool configuration.",
    };
  }
});
console.log(
  JSON.stringify(
    { connections: results, mode: "configuration-only", networkRequests: 0 },
    null,
    2
  )
);
