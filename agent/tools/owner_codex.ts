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
    "Inspect or recover the bounded owner Codex Cloud lane. Enroll an authorized " +
    "Ready issue from the fixed public target, then use the immutable mission. " +
    "The existing run_implementer workflow owns submission, observation, staging, " +
    "actual CI, independent review, draft publication and settlement. This tool " +
    "cannot create an environment, attest a review, merge, deploy, change scope " +
    "or override a caller-bound issue. Disabled or unverified Codex requests " +
    "must remain blocked without a Beam fallback; a task receipt is not completion.",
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
