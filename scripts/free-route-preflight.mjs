// Read-only preflight. Input is the Vercel model catalog; this never dispatches work.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const primary = "nvidia/nemotron-3.5-lightning-free";
const secondary = "reflection/beam-free";
const zeroRate = /^0(?:\.0+)?$/;

export function planFreeFactory(models) {
  if (!Array.isArray(models)) {
    throw new TypeError("Expected a model catalog array");
  }
  function freeModel(id, type) {
    const matches = models.filter((row) => row?.id === id);
    if (matches.length !== 1 || matches[0].type !== type) {
      return false;
    }
    const rates = matches[0].pricing;
    if (
      !(
        rates &&
        Object.hasOwn(rates, "input") &&
        Object.hasOwn(rates, "output")
      )
    ) {
      return false;
    }
    return Object.values(rates).every(
      (rate) =>
        (typeof rate === "string" || typeof rate === "number") &&
        zeroRate.test(String(rate))
    );
  }
  const freeLanguage = [primary, secondary].filter((id) =>
    freeModel(id, "language")
  );
  // Separate fixed vendors preserve the factory's independent review contract.
  const implementer = freeLanguage.includes(primary) ? [primary] : [];
  const reviewer = freeLanguage.includes(secondary) ? [secondary] : [];
  const decision = freeModel("google/gemini-decision-1", "evaluation")
    ? ["google/gemini-decision-1"]
    : [];
  const roles = {
    analyst: freeLanguage,
    classifier: freeLanguage,
    decision,
    implementer,
    orchestrator: freeLanguage,
    researcher: freeLanguage,
    reviewer,
  };
  const roleOrder = [
    "orchestrator",
    "analyst",
    "classifier",
    "researcher",
    "implementer",
    "reviewer",
    "decision",
  ];
  const blocked = roleOrder.filter((role) => roles[role].length === 0);
  return {
    blocked,
    catalogEligible: blocked.length === 0,
    executionEnabled: false,
    previewOnly: true,
    requires: [
      "runtime price enforcement",
      "verified worker grant",
      "structured decision evaluation",
      "independent review",
      "owner release approval",
    ],
    roles,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const parsed = JSON.parse(readFileSync(0, "utf8"));
  const plan = planFreeFactory(parsed.models ?? parsed);
  console.log(JSON.stringify(plan, null, 2));
  if (!plan.catalogEligible) {
    process.exitCode = 2;
  }
}
