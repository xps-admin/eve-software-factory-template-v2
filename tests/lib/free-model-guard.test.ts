import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createGuardedFreeModel,
  type FreeModelId,
  validateFreeModelCatalog,
} from "#lib/free-model-guard.js";

const BEAM = "reflection/beam-free";
const FLINT = "recursive/flint-v1.0";
const catalogFor = (
  id: FreeModelId = BEAM,
  pricing: Record<string, unknown> = { input: "0", output: "0" }
) => ({
  data: [
    {
      id,
      owned_by: id.split("/")[0],
      pricing,
      supported_parameters: [
        "tools",
        "tool_choice",
        "response_format",
        "structured_outputs",
      ],
      type: "language",
    },
  ],
});
const generated = {
  content: [{ text: "ok", type: "text" as const }],
  finishReason: { raw: "stop", unified: "stop" as const },
  usage: {
    inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 2, total: 2 },
    outputTokens: { reasoning: 0, text: 1, total: 1 },
  },
  warnings: [],
};
const fakeModel = (id: FreeModelId = BEAM) =>
  new MockLanguageModelV4({
    doGenerate: generated,
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    }),
    modelId: id,
  });

afterEach(() => vi.restoreAllMocks());

describe("live zero-price catalog contract", () => {
  test.each([BEAM, FLINT] as const)(
    "accepts the exact free %s catalog",
    (id) => {
      expect(() => validateFreeModelCatalog(catalogFor(id), id)).not.toThrow();
    }
  );

  test.each([
    null,
    undefined,
    false,
    true,
    "",
    " ",
    "0\n",
    "0x0",
    "0e999",
    "1e-10",
    "-0",
    -0,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1,
    0.01,
    "0.00001",
    {},
    [],
  ])("rejects an invalid or nonzero price %j", (price) => {
    expect(() =>
      validateFreeModelCatalog(
        catalogFor(BEAM, { input: price, output: "0" }),
        BEAM
      )
    ).toThrow();
    expect(() =>
      validateFreeModelCatalog(
        catalogFor(BEAM, { input: "0", output: price }),
        BEAM
      )
    ).toThrow();
  });

  test("requires both base prices and validates every additional price field", () => {
    for (const pricing of [
      {},
      { input: "0" },
      { output: "0" },
      { input: "0", input_cache_read: "0.001", output: "0" },
      { input: "0", output: "0", request: null },
    ]) {
      expect(() =>
        validateFreeModelCatalog(catalogFor(BEAM, pricing), BEAM)
      ).toThrow();
    }
    expect(() =>
      validateFreeModelCatalog(
        catalogFor(BEAM, { input: 0, input_cache_read: "0", output: "0.00" }),
        BEAM
      )
    ).not.toThrow();
  });

  test("rejects missing, duplicate, malformed, wrong-vendor or incapable entries", () => {
    const valid = catalogFor();
    for (const catalog of [
      null,
      {},
      { data: [] },
      { data: [...valid.data, ...valid.data] },
      { data: [{ ...valid.data[0], type: "decision" }] },
      { data: [{ ...valid.data[0], owned_by: "openai" }] },
      { data: [{ ...valid.data[0], supported_parameters: ["tools"] }] },
    ]) {
      expect(() => validateFreeModelCatalog(catalog, BEAM)).toThrow();
    }
  });

  test("rejects a paid or unknown model even when TypeScript is bypassed", () => {
    expect(() =>
      validateFreeModelCatalog(catalogFor(), "reflection/beam" as FreeModelId)
    ).toThrow(/allowlist/);
    expect(() => createGuardedFreeModel("openai/paid" as FreeModelId)).toThrow(
      /allowlist/
    );
  });
});

describe("guarded language model calls", () => {
  test("checks every generation and stream and overrides paid fallbacks", async () => {
    const fetchCatalog = vi.fn<typeof fetch>(async () =>
      Response.json(catalogFor())
    );
    const provider = fakeModel();
    const model = createGuardedFreeModel(BEAM, {
      fetch: fetchCatalog,
      model: provider,
    });
    const params = {
      prompt: [],
      providerOptions: {
        gateway: {
          models: ["openai/paid"],
          only: ["openai"],
          sessionId: "session-test",
        },
      },
    };
    await model.doGenerate(params);
    await model.doStream(params);
    expect(fetchCatalog).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchCatalog.mock.calls) {
      expect(url).toBe("https://ai-gateway.vercel.sh/v1/models");
      expect(init).toMatchObject({
        cache: "no-store",
        method: "GET",
        redirect: "error",
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
    for (const call of [
      ...provider.doGenerateCalls,
      ...provider.doStreamCalls,
    ]) {
      expect(call.providerOptions?.gateway).toEqual({
        models: [BEAM],
        only: ["reflection"],
        sessionId: "session-test",
      });
    }
  });

  test("rechecks price after an earlier successful call without stale success", async () => {
    const fetchCatalog = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalogFor()))
      .mockResolvedValueOnce(
        Response.json(catalogFor(BEAM, { input: "0", output: "0.001" }))
      );
    const provider = fakeModel();
    const model = createGuardedFreeModel(BEAM, {
      fetch: fetchCatalog,
      model: provider,
    });
    await model.doGenerate({ prompt: [] });
    await expect(model.doGenerate({ prompt: [] })).rejects.toThrow(
      /zero pricing/
    );
    expect(provider.doGenerateCalls).toHaveLength(1);
    expect(fetchCatalog).toHaveBeenCalledTimes(2);
  });

  test.each(["generate", "stream"] as const)(
    "blocks %s before provider I/O when catalog fails",
    async (kind) => {
      const provider = fakeModel();
      const fetchCatalog = vi.fn<typeof fetch>(async () =>
        Response.json(catalogFor(BEAM, { input: "0", output: "1" }))
      );
      const model = createGuardedFreeModel(BEAM, {
        fetch: fetchCatalog,
        model: provider,
      });
      const invoke =
        kind === "generate"
          ? model.doGenerate.bind(model)
          : model.doStream.bind(model);
      await expect(invoke({ prompt: [] })).rejects.toThrow(/zero pricing/);
      expect(provider.doGenerateCalls).toHaveLength(0);
      expect(provider.doStreamCalls).toHaveLength(0);
    }
  );

  test.each(["network", "http", "json"] as const)(
    "fails closed for %s failure without exposing response data",
    async (failure) => {
      const provider = fakeModel();
      const fetchCatalog = vi.fn<typeof fetch>(async () => {
        if (failure === "network") {
          throw new Error("sensitive upstream details");
        }
        if (failure === "http") {
          return new Response("sensitive body", { status: 503 });
        }
        return new Response("sensitive non-json body");
      });
      const model = createGuardedFreeModel(BEAM, {
        fetch: fetchCatalog,
        model: provider,
      });
      await expect(model.doGenerate({ prompt: [] })).rejects.toThrow(
        "AI Gateway catalog request failed"
      );
      expect(provider.doGenerateCalls).toHaveLength(0);
    }
  );

  test("honors cancellation before catalog or inference", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchCatalog = vi.fn<typeof fetch>();
    const provider = fakeModel();
    const model = createGuardedFreeModel(BEAM, {
      fetch: fetchCatalog,
      model: provider,
    });
    await expect(
      model.doGenerate({ abortSignal: controller.signal, prompt: [] })
    ).rejects.toThrow();
    expect(fetchCatalog).not.toHaveBeenCalled();
    expect(provider.doGenerateCalls).toHaveLength(0);
  });

  test("does not infer when cancellation happens while reading the catalog", async () => {
    const controller = new AbortController();
    const provider = fakeModel();
    const fetchCatalog = vi.fn<typeof fetch>(async () => {
      controller.abort();
      return Response.json(catalogFor());
    });
    const model = createGuardedFreeModel(BEAM, {
      fetch: fetchCatalog,
      model: provider,
    });
    await expect(
      model.doGenerate({ abortSignal: controller.signal, prompt: [] })
    ).rejects.toThrow();
    expect(provider.doGenerateCalls).toHaveLength(0);
  });

  test("times out catalog lookup after the fixed bound and does not infer", async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const fetchCatalog = vi.fn<typeof fetch>(async (_url, init) => {
      controller.abort(new Error("timeout"));
      init?.signal?.throwIfAborted();
      return Response.json(catalogFor());
    });
    const provider = fakeModel();
    const model = createGuardedFreeModel(BEAM, {
      fetch: fetchCatalog,
      model: provider,
    });
    await expect(model.doGenerate({ prompt: [] })).rejects.toThrow(/timed out/);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(provider.doGenerateCalls).toHaveLength(0);
  });

  test("refuses a mismatched underlying model identity", () => {
    expect(() =>
      createGuardedFreeModel(BEAM, { model: fakeModel(FLINT) })
    ).toThrow(/identity/);
  });
});
