import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MODEL, RUN_ID, runCanary } from "./gemini-decision-preview.mjs";

async function fixture(t) {
  const claimDirectory = await mkdtemp(join(tmpdir(), "foreman-decision-"));
  t.after(() => rm(claimDirectory, { force: true, recursive: true }));
  return { claimDirectory, enabled: "1", environment: "preview" };
}
const PREVIEW_REQUIRED = /PREVIEW_OPERATOR/;
const FIXTURE = /^Synthetic canary:/;
const CLAIMED = /CLAIMED_NO_AUTOMATIC_RETRY/;
const PASS = /EVALUATOR_PASS/;
const PRIVATE = /do not persist/;
const result = (probability) => ({ answers: { expected: { probability } } });

test("default and production deny before calling the evaluator", async (t) => {
  const config = await fixture(t);
  const decide = () => assert.fail("unexpected request");
  await assert.rejects(
    runCanary({ ...config, decide, enabled: "" }),
    PREVIEW_REQUIRED
  );
  await assert.rejects(
    runCanary({ ...config, decide, environment: "production" }),
    PREVIEW_REQUIRED
  );
});
test("one fixed synthetic request, no retry, evidence cannot authorize dispatch", async (t) => {
  const config = await fixture(t);
  let count = 0;
  const decide = (r) => {
    count += 1;
    assert.equal(r.model, MODEL);
    assert.equal(r.maxRetries, 0);
    assert.match(r.state, FIXTURE);
    assert.equal(Object.keys(r.questions).length, 1);
    return result(0.98);
  };
  const runs = await Promise.allSettled([
    runCanary({ ...config, decide }),
    runCanary({ ...config, decide }),
  ]);
  assert.equal(count, 1);
  const pass = runs.find((x) => x.status === "fulfilled").value;
  assert.equal(pass.state, "EVALUATOR_PASS");
  assert.equal(pass.workerDispatched, false);
  assert.equal(runs.find((x) => x.status === "rejected").reason.code, "EEXIST");
  const evidence = await readFile(
    join(config.claimDirectory, `${RUN_ID}.jsonl`),
    "utf8"
  );
  assert.match(evidence, CLAIMED);
  assert.match(evidence, PASS);
});
test("uncertain provider failure is recorded and never retried", async (t) => {
  const config = await fixture(t);
  let count = 0;
  const decide = () => {
    count += 1;
    throw new Error("do not persist this");
  };
  assert.equal(
    (await runCanary({ ...config, decide })).state,
    "FAILED_OR_UNCERTAIN_NO_RETRY"
  );
  await assert.rejects(runCanary({ ...config, decide }), { code: "EEXIST" });
  assert.equal(count, 1);
  const evidence = await readFile(
    join(config.claimDirectory, `${RUN_ID}.jsonl`),
    "utf8"
  );
  assert.doesNotMatch(evidence, PRIVATE);
});
test("low confidence is review, not pass", async (t) => {
  const config = await fixture(t);
  const receipt = await runCanary({ ...config, decide: () => result(0.5) });
  assert.equal(receipt.state, "EVALUATOR_REVIEW");
});
test("invalid response fails closed", async (t) => {
  const config = await fixture(t);
  assert.equal(
    (await runCanary({ ...config, decide: () => result("0.99") })).state,
    "FAILED_OR_UNCERTAIN_NO_RETRY"
  );
});
