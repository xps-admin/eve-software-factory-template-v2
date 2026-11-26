export type Mode =
  | "learn"
  | "audit"
  | "diagnose"
  | "fix"
  | "heal"
  | "harden"
  | "optimize"
  | "enhance"
  | "manage";

type Intent = Readonly<{
  mode: Mode;
  operation: string;
  scope: string;
  revision: string;
  source: "trusted-controller" | "email" | "untrusted";
  target: "isolated" | "production";
  impact: "read" | "reversible" | "protected";
  estimatedIncrementalCents: number;
  id: string;
}>;

/** All facts must be supplied by the authenticated controller, not a model or email. */
type State = Readonly<{
  scope: string;
  revision: string;
  gateOpen: boolean;
  seenIds: readonly string[];
  cycles: number;
  consecutiveFailures: number;
}>;

const READ = new Set([
  "learn:review-verified-receipt",
  "audit:inspect-owned-config",
  "diagnose:classify-known-failure",
  "optimize:measure-isolated-benchmark",
  "manage:reconcile-receipts",
]);
const ISOLATED = new Set([
  "fix:patch-and-test-in-sandbox",
  "heal:retry-known-isolated-task",
  "harden:validate-defensive-controls-in-sandbox",
  "optimize:test-bounded-change-in-sandbox",
  "enhance:prepare-and-test-draft",
]);

export function classify(intent: Intent, state: State) {
  if (intent.source !== "trusted-controller") {
    return { action: "IGNORE", reason: "untrusted-source" } as const;
  }
  if (!intent.id || !state.scope || intent.scope !== state.scope ||
      !/^[a-f0-9]{40}$/.test(state.revision) || intent.revision !== state.revision) {
    return { action: "HOLD", reason: "scope-or-revision" } as const;
  }
  if (state.seenIds.includes(intent.id)) {
    return { action: "REPLAY", reason: "existing-receipt" } as const;
  }
  const countersValid = [state.cycles, state.consecutiveFailures].every(
    (n) => Number.isSafeInteger(n) && n >= 0
  );
  if (!state.gateOpen || !countersValid || state.cycles >= 3 ||
      state.consecutiveFailures >= 2) {
    return { action: "HOLD", reason: "stop-limit" } as const;
  }
  if (!Number.isSafeInteger(intent.estimatedIncrementalCents) ||
      intent.estimatedIncrementalCents < 0) {
    return { action: "HOLD", reason: "invalid-cost" } as const;
  }
  if (intent.target !== "isolated" && intent.target !== "production") {
    return { action: "HOLD", reason: "unknown-target" } as const;
  }
  const op = `${intent.mode}:${intent.operation}`;
  if (intent.impact === "protected" || intent.estimatedIncrementalCents > 0 ||
      (intent.target === "production" && intent.impact === "reversible")) {
    return { action: "REVIEW", reason: "protected-action" } as const;
  }
  if (intent.impact === "read" && READ.has(op)) {
    return { action: "READ_ONLY", reason: "allowlist" } as const;
  }
  if (intent.target === "isolated" && intent.impact === "reversible" &&
      ISOLATED.has(op)) {
    return { action: "SANDBOX_ONLY", reason: "allowlist" } as const;
  }
  return { action: "HOLD", reason: "unknown-operation" } as const;
}
