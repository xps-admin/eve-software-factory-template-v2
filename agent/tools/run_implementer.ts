import type { SessionAuthContext } from "eve/context";
import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
import { routeOwnerImplementer } from "../lib/autopilot/owner.js";
import { stationPolicy } from "../lib/github/approval.js";
import { stationOutput } from "../lib/stations/result.js";
import { IMPLEMENTER_OUTPUT_SCHEMA } from "../lib/stations/schemas.js";

/** Resolve the opt-in owner route inside a step, before any Beam station starts. */
async function ownerRoute(
  missionId: string | undefined,
  auth: SessionAuthContext | null
) {
  "use step";
  return await routeOwnerImplementer(missionId, auth);
}

/**
 * Run the selected implementer. The default remains the guarded Beam station.
 * Owner mode returns an asynchronous worker receipt and never falls back.
 */
export default defineWorkflowTool({
  approval: stationPolicy,
  description:
    "Execute an approved implementation plan for the factory repository. The " +
    "ordinary station returns a pushed branch and verification results. When " +
    "owner Codex is selected, ownerMissionId must name an already approved " +
    "mission; its receipt is asynchronous and does not establish completion. " +
    "Pass the work item, classification, analysis, artifact ID when available, " +
    "and reviewer findings for a revision in the message.",
  async execute({ message, ownerMissionId }, ctx) {
    "use workflow";
    const routed = await ownerRoute(ownerMissionId, ctx.session.auth.current);
    if (routed !== null) {
      return routed;
    }
    const response = await ctx.agent("implementer").send(message, {
      outputSchema: IMPLEMENTER_OUTPUT_SCHEMA,
      signal: ctx.abortSignal,
    });
    return stationOutput("implementer", await response.result());
  },
  inputSchema: z.object({
    message: z
      .string()
      .describe(
        "Everything the station needs; it does not see your conversation history."
      ),
    ownerMissionId: z
      .string()
      .max(64)
      .optional()
      .describe(
        "An existing owner-approved mission ID for the selected owner lane."
      ),
  }),
});
