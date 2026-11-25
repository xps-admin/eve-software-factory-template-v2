import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import {
  CLOUD_CONNECTIONS,
  type CloudConnectionEnvironment,
  type CloudConnectionName,
  inspectCloudConnection,
} from "./config.js";

/** Build a native connection without requesting a token or provisioning it. */
export const cloudMcpConnection = (
  name: CloudConnectionName,
  principalType: string | undefined,
  environment: CloudConnectionEnvironment = process.env
) => {
  const state = inspectCloudConnection(name, environment);
  if (state.configuration !== "configured" || state.connector === null) {
    return null;
  }
  if (state.principalType === "user" && principalType !== "user") {
    return null;
  }
  return defineMcpClientConnection({
    auth: connect({
      connector: state.connector,
      principalType: state.principalType,
    }),
    description: CLOUD_CONNECTIONS[name].description,
    instanceKey: `${name}:${state.connector}`,
    tools: { allow: state.readTools },
    url: state.url,
  });
};
