import { defineDynamic, defineTool } from "eve/tools";
import {
  ownerConfiguration,
  ownerRequestSchema,
  ownerResultSchema,
} from "../../scripts/autopilot/desktop-contract.js";
import {
  callOwnerExecutor,
  ownerCallerAllowed,
  ownerExecutorPolicy,
} from "../lib/autopilot/owner.js";

const ownerCodex = defineTool({
  approval: ownerExecutorPolicy,
  availableInSubagents: false,
  description:
    "Run a bounded owner Codex Cloud operation for an already enrolled mission: " +
    "check readiness, plan, submit once, observe status or diff, or synchronize " +
    "verified pull request evidence to its ledger. A submission receipt does not " +
    "prove completion. The mission and environment must already be approved; " +
    "this tool cannot create or change them.",
  execute(input, ctx) {
    return callOwnerExecutor(input, ctx.session.auth.current, {
      signal: ctx.abortSignal,
    });
  },
  inputSchema: ownerRequestSchema,
  outputSchema: ownerResultSchema,
});

export default defineDynamic((ctx) =>
  ownerConfiguration(process.env).enabled &&
  ownerCallerAllowed(ctx.session.auth.current)
    ? ownerCodex
    : null
);
