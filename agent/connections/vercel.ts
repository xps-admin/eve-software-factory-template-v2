import { defineDynamic } from "eve/connections";
import { cloudMcpConnection } from "../lib/cloud-connections/connection.js";

/** App auth is supported by the connector; its grant still needs verification. */
export default defineDynamic((ctx) =>
  cloudMcpConnection("vercel", ctx.session.auth.current?.principalType)
);
