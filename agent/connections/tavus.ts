import { defineDynamic } from "eve/connections";
import { cloudMcpConnection } from "../lib/cloud-connections/connection.js";

/** Tavus's native connector accepts user subjects, not intake service subjects. */
export default defineDynamic((ctx) =>
  cloudMcpConnection("tavus", ctx.session.auth.current?.principalType)
);
