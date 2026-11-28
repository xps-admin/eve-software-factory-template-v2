import { defineDynamic, defineInstructions } from "eve/instructions";
import {
  implementerBackend,
  ownerConfiguration,
} from "../../scripts/autopilot/desktop-contract.js";
import { ownerCallerAllowed } from "../lib/autopilot/owner.js";
export default defineDynamic((ctx) => {
  const backend = implementerBackend(process.env);
  if (backend === "beam") {
    return null;
  }
  const available =
    backend === "owner-codex" &&
    ownerConfiguration(process.env).enabled &&
    ownerCallerAllowed(ctx.session.auth.current);
  return defineInstructions({
    content: available
      ? "The implementation lane is owner Codex Cloud. Use run_implementer with exactly one ownerIssueNumber for the authorized Ready issue in xps-admin/eve-software-factory-template, or an existing immutable ownerMissionId. Canonical issues must retain the authorized factory label, acceptance criteria and an explicit Allowed paths declaration. Private source setup issues are not work requests. The existing workflow enrolls, submits once, observes within bounds, stages without executing the patch, waits for actual exact-head CI, invokes the independent reviewer, and publishes only an approved draft. Its successful result already includes publication and settlement; do not run another reviewer or publisher for that head. A pending, blocked, submitted or staged receipt is unfinished work. Use only the bounded owner_codex operations to observe or reconcile the recorded intent; never invent provider success, change a mission, remove a lease, or repeat an uncertain submission/create. Never merge, deploy, weaken permissions or use another implementer as fallback. A missing environment or required evidence remains a blocker."
      : "The selected owner implementation lane is unavailable. Report its configuration, authorization or environment blocker. Do not fall back to another implementer or claim Codex ran.",
    role: "user",
  });
});
