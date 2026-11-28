import { describe, expect, test } from "vitest";
import {
  MODEL_CONTEXT_WINDOW_TOKENS,
  MODEL_IDS,
  MODELS,
  useLocalChatGpt,
} from "#lib/models.js";
import foreman from "../../agent/agent.js";
import analyst from "../../agent/subagents/analyst/agent.js";
import classifier from "../../agent/subagents/classifier/agent.js";
import implementer from "../../agent/subagents/implementer/agent.js";
import researcher from "../../agent/subagents/researcher/agent.js";
import reviewer from "../../agent/subagents/reviewer/agent.js";

const vendorOf = (id: string): string => id.split("/")[0] ?? "";

describe("factory model assignments", () => {
  test("uses only explicit free cloud models and keeps reviewer independent", () => {
    expect(new Set(Object.values(MODEL_IDS))).toEqual(
      new Set(["reflection/beam-free", "recursive/flint-v1.0"])
    );
    expect(MODEL_IDS.orchestrator).toBe("reflection/beam-free");
    expect(MODEL_IDS.decision).toBe("reflection/beam-free");
    expect(MODEL_IDS.reviewer).toBe("recursive/flint-v1.0");
    expect(vendorOf(MODEL_IDS.implementer)).not.toBe(
      vendorOf(MODEL_IDS.reviewer)
    );
    expect(vendorOf(MODELS.implementer.modelId)).not.toBe(
      vendorOf(MODELS.reviewer.modelId)
    );
  });

  test("assigns guarded instances to all agents and a genuine decision adapter", () => {
    expect(Object.keys(MODELS).sort()).toEqual([
      "analyst",
      "classifier",
      "decision",
      "implementer",
      "orchestrator",
      "researcher",
      "reviewer",
    ]);
    expect(MODELS.decision.specificationVersion).toBe("v4");
    expect(MODELS.decision.modelId).toBe(MODEL_IDS.decision);
    expect(MODELS.decision.doDecide).toBeTypeOf("function");
    expect(MODELS.reviewer.modelId).toBe(MODEL_IDS.reviewer);
    expect(MODELS.reviewer.doGenerate).toBeTypeOf("function");
    expect(MODELS.reviewer.doStream).toBeTypeOf("function");
  });

  test("gives every guarded agent an explicit context window for offline compaction compilation", () => {
    const primaryWindow = useLocalChatGpt(process.env) ? 200_000 : 1_048_576;
    const configured = {
      analyst,
      classifier,
      implementer,
      orchestrator: foreman,
      researcher,
      reviewer,
    };
    for (const [role, config] of Object.entries(configured)) {
      const key = role as keyof typeof configured;
      expect(config.model).toBe(MODELS[key]);
      expect(config.modelContextWindowTokens).toBe(
        key === "reviewer" ? 262_144 : primaryWindow
      );
      expect(MODEL_CONTEXT_WINDOW_TOKENS[key]).toBe(
        config.modelContextWindowTokens
      );
    }
    expect(foreman.compaction).toEqual({ threshold: 0.75 });
  });

  test.each([
    [{}, false],
    [{ FACTORY_LOCAL_CHATGPT: "1" }, true],
    [{ FACTORY_LOCAL_CHATGPT: "true" }, false],
    [{ FACTORY_LOCAL_CHATGPT: "1", VERCEL: "1" }, false],
    [{ FACTORY_LOCAL_CHATGPT: "1", VERCEL: "0" }, false],
    [{ FACTORY_LOCAL_CHATGPT: "1", VERCEL: "" }, false],
    [{ FACTORY_LOCAL_CHATGPT: "1", NODE_ENV: "production" }, false],
    [{ FACTORY_LOCAL_CHATGPT: "1", NODE_ENV: "development" }, true],
  ] as const)(
    "allows native subscription auth only with explicit local opt-in %j",
    (env, expected) => {
      expect(useLocalChatGpt(env)).toBe(expected);
    }
  );
});
