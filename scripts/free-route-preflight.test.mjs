import assert from "node:assert/strict";
import test from "node:test";

import { planFreeFactory } from "./free-route-preflight.mjs";

const primary = {
  id: "nvidia/nemotron-3.5-lightning-free",
  pricing: { input: "0", output: "0" },
  type: "language",
};
const secondary = { ...primary, id: "reflection/beam-free" };

test("retains independent vendors and prevents paid decision fallback", () => {
  const plan = planFreeFactory([
    primary,
    secondary,
    {
      id: "google/gemini-decision-1",
      pricing: { input: "0.001", output: "0" },
      type: "evaluation",
    },
  ]);
  assert.deepEqual(plan.roles.implementer, [primary.id]);
  assert.deepEqual(plan.roles.reviewer, [secondary.id]);
  assert.deepEqual(plan.blocked, ["decision"]);
  assert.equal(plan.executionEnabled, false);
});

test("rejects uncertain or chargeable prices, duplicate catalog rows and wrong modality", () => {
  for (const modified of [
    { pricing: {} },
    { pricing: { input: null, output: "0" } },
    { pricing: { cacheRead: "0.1", input: "0", output: "0" } },
    { type: "evaluation" },
  ]) {
    assert.deepEqual(
      planFreeFactory([{ ...primary, ...modified }, secondary]).roles
        .implementer,
      []
    );
  }
  assert.deepEqual(
    planFreeFactory([primary, primary, secondary]).roles.implementer,
    []
  );
});
