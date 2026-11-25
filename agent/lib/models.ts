import { chatgpt } from "eve/models/openai";
import { createFreeDecisionModel } from "./free-decision.js";
import {
  createGuardedFreeModel,
  type FreeModelId,
} from "./free-model-guard.js";

const BEAM = "reflection/beam-free";
const FLINT = "recursive/flint-v1.0";

export const MODEL_IDS = Object.freeze({
  analyst: BEAM,
  classifier: BEAM,
  decision: BEAM,
  implementer: BEAM,
  orchestrator: BEAM,
  researcher: BEAM,
  reviewer: FLINT,
} satisfies Record<string, FreeModelId>);

export type FactoryModel = keyof typeof MODEL_IDS;
export type FactoryAgent = Exclude<FactoryModel, "decision">;

export function useLocalChatGpt(
  env: Readonly<Record<string, string | undefined>>
): boolean {
  return (
    env.FACTORY_LOCAL_CHATGPT === "1" &&
    env.VERCEL === undefined &&
    env.NODE_ENV !== "production"
  );
}

const beam = createGuardedFreeModel(BEAM);
const localChatGpt = useLocalChatGpt(process.env);
const primary = localChatGpt ? chatgpt() : beam;
const primaryContextWindowTokens = localChatGpt ? 200_000 : 1_048_576;

/** Explicit limits keep guarded model instances compatible with eve compaction. */
export const MODEL_CONTEXT_WINDOW_TOKENS = Object.freeze({
  analyst: primaryContextWindowTokens,
  classifier: primaryContextWindowTokens,
  implementer: primaryContextWindowTokens,
  orchestrator: primaryContextWindowTokens,
  researcher: primaryContextWindowTokens,
  reviewer: 262_144,
} satisfies Record<FactoryAgent, number>);

export const MODELS = Object.freeze({
  analyst: primary,
  classifier: primary,
  decision: createFreeDecisionModel(beam),
  implementer: primary,
  orchestrator: primary,
  researcher: primary,
  reviewer: createGuardedFreeModel(MODEL_IDS.reviewer),
} satisfies Record<FactoryModel, unknown>);
