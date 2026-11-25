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
      ? "The implementation lane is owner Codex Cloud. Pass only an existing owner-approved mission ID as ownerMissionId to run_implementer. The message does not enroll or alter a mission. If no mission ID has been enrolled, report that prerequisite. A submitted or pending receipt is unfinished work, not a branch. Use owner_codex for bounded observation and ledger evidence sync; never invent a task status or resubmit after an uncertain outcome. Do not run the reviewer or open a pull request until a real branch and independent verification evidence exist. No automatic Cloud diff application or PR publication is implemented. A blocked owner lane stays blocked; do not use another implementer as a fallback."
      : "The selected implementation lane is unavailable. Report the owner executor configuration or authorization blocker. Do not fall back to another implementer or claim that Codex ran.",
    role: "user",
  });
});
