import {
  gateway,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { z } from "zod";

const VENDORS = Object.freeze({
  "recursive/flint-v1.0": "recursive",
  "reflection/beam-free": "reflection",
} as const);

export type FreeModelId = keyof typeof VENDORS;

type LanguageModelInstance = Exclude<LanguageModel, string>;

const ZERO_PRICE = /^0+(?:\.0+)?(?![\s\S])/u;
const CATALOG_URL = "https://ai-gateway.vercel.sh/v1/models";
const REQUIRED_PARAMETERS = [
  "tools",
  "tool_choice",
  "response_format",
  "structured_outputs",
];
const catalogSchema = z.object({
  data: z.array(z.object({ id: z.string() }).passthrough()),
});
const entrySchema = z.object({
  owned_by: z.string(),
  pricing: z.record(z.string(), z.unknown()),
  supported_parameters: z.array(z.string()),
  type: z.literal("language"),
});

function vendorFor(id: FreeModelId) {
  if (id !== "reflection/beam-free" && id !== "recursive/flint-v1.0") {
    throw new Error("Model is outside the factory free-model allowlist");
  }
  return VENDORS[id];
}

function isZeroPrice(value: unknown): boolean {
  if (typeof value === "number") {
    return Object.is(value, 0);
  }
  return typeof value === "string" && ZERO_PRICE.test(value);
}

export function validateFreeModelCatalog(
  catalog: unknown,
  id: FreeModelId
): void {
  const vendor = vendorFor(id);
  const parsed = catalogSchema.safeParse(catalog);
  if (!parsed.success) {
    throw new Error("Invalid AI Gateway model catalog");
  }

  const matches = parsed.data.data.filter((candidate) => candidate.id === id);
  if (matches.length !== 1) {
    throw new Error(
      `AI Gateway catalog must contain exactly one entry for ${id}`
    );
  }

  const entry = entrySchema.safeParse(matches[0]);
  if (
    !entry.success ||
    entry.data.owned_by !== vendor ||
    !REQUIRED_PARAMETERS.every((parameter) =>
      entry.data.supported_parameters.includes(parameter)
    )
  ) {
    throw new Error(
      `AI Gateway catalog capabilities do not meet factory requirements for ${id}`
    );
  }

  const { pricing } = entry.data;
  if (
    !(
      Object.hasOwn(pricing, "input") &&
      Object.hasOwn(pricing, "output") &&
      Object.values(pricing).every(isZeroPrice)
    )
  ) {
    throw new Error(
      `AI Gateway catalog does not confirm zero pricing for ${id}`
    );
  }
}

export function createGuardedFreeModel(
  id: FreeModelId,
  dependencies: { fetch?: typeof fetch; model?: LanguageModelInstance } = {}
) {
  const vendor = vendorFor(id);
  const model = dependencies.model ?? gateway(id);
  if (model.modelId !== id) {
    throw new Error(`Language model identity must match ${id}`);
  }

  const middleware: LanguageModelMiddleware = {
    specificationVersion: "v4",
    async transformParams({ params }) {
      const callerSignal = params.abortSignal;
      callerSignal?.throwIfAborted();
      const timeout = AbortSignal.timeout(10_000);
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, timeout])
        : timeout;
      let catalog: unknown;
      try {
        const fetchCatalog = dependencies.fetch ?? globalThis.fetch;
        const response = await fetchCatalog(CATALOG_URL, {
          cache: "no-store",
          method: "GET",
          redirect: "error",
          signal,
        });
        if (!response.ok) {
          throw new Error(`Catalog request returned HTTP ${response.status}`);
        }
        catalog = await response.json();
      } catch (cause) {
        callerSignal?.throwIfAborted();
        throw new Error(
          timeout.aborted
            ? "AI Gateway catalog request timed out"
            : "AI Gateway catalog request failed",
          { cause }
        );
      }
      signal.throwIfAborted();
      validateFreeModelCatalog(catalog, id);
      signal.throwIfAborted();
      return {
        ...params,
        providerOptions: {
          ...params.providerOptions,
          gateway: {
            ...params.providerOptions?.gateway,
            models: [id],
            only: [vendor],
          },
        },
      };
    },
  };

  return wrapLanguageModel({ middleware, model });
}
