import { getVercelOidcToken } from "@vercel/oidc";
import { extractBearerToken } from "eve/channels/auth";
import { z } from "zod";
import { validateFreeModelCatalog } from "../free-model-guard.js";
import { readLimitedText, secretMatches } from "../intake/ticket.js";

const MODEL = "reflection/beam-free";
const CATALOG = "https://ai-gateway.vercel.sh/v1/models";
const COMPLETIONS = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MAX_BYTES = 1024 * 1024;
const jsonObject = z.record(z.string(), z.unknown());
const outputLimit = z.number().int().min(1).max(8192);
const functionName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const clientTool = z.strictObject({
  function: z.strictObject({
    description: z.string().max(8192).optional(),
    name: functionName,
    parameters: jsonObject.optional(),
    strict: z.boolean().optional(),
  }),
  type: z.literal("function"),
});
const clientToolChoice = z.union([
  z.enum(["none", "auto", "required"]),
  z.strictObject({
    function: z.strictObject({ name: functionName }),
    type: z.literal("function"),
  }),
]);
const requestSchema = z.strictObject({
  frequency_penalty: z.number().min(-2).max(2).optional(),
  max_completion_tokens: outputLimit.optional(),
  max_tokens: outputLimit.optional(),
  messages: z.array(jsonObject).min(1).max(256),
  model: z.literal(MODEL),
  parallel_tool_calls: z.boolean().optional(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  reasoning_effort: z.string().max(24).optional(),
  response_format: jsonObject.optional(),
  seed: z.number().int().optional(),
  stop: z.union([z.string(), z.array(z.string()).max(4)]).optional(),
  stream: z.boolean().optional(),
  stream_options: z.strictObject({ include_usage: z.boolean() }).optional(),
  temperature: z.number().min(0).max(2).optional(),
  tool_choice: clientToolChoice.optional(),
  tools: z.array(clientTool).max(128).optional(),
  top_p: z.number().min(0).max(1).optional(),
});

interface RelayDependencies {
  fetch?: typeof fetch;
  getToken?: () => Promise<string>;
  intakeToken?: () => string | undefined;
}

const failure = (code: string, status: number): Response =>
  Response.json(
    { error: { message: code, type: "eve_gateway_policy" } },
    {
      headers: {
        "cache-control": "no-store",
        ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
      },
      status,
    }
  );

async function readPayload(request: Request) {
  let raw: string | null;
  try {
    raw = await readLimitedText(request, MAX_BYTES);
  } catch {
    return failure("INVALID_REQUEST_BODY", 400);
  }
  if (raw === null) {
    return failure("REQUEST_TOO_LARGE", 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return failure("INVALID_JSON", 400);
  }
  const parsed = requestSchema.safeParse(body);
  return parsed.success ? parsed.data : failure("REQUEST_NOT_ALLOWED", 400);
}

async function requireFreeCatalog(fetcher: typeof fetch, signal: AbortSignal) {
  const catalog = await fetcher(CATALOG, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  if (!catalog.ok) {
    await catalog.body?.cancel();
    throw new Error("MODEL_CATALOG_UNAVAILABLE");
  }
  validateFreeModelCatalog(await catalog.json(), MODEL);
}

async function gatewayResponse(upstream: Response, stream?: boolean) {
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return failure(
      `GATEWAY_HTTP_${upstream.status}`,
      // Preserve deterministic client failures so SDKs do not retry them as 5xx.
      upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
    );
  }
  if (upstream.body === null) {
    return failure("EMPTY_GATEWAY_RESPONSE", 502);
  }
  return new Response(upstream.body, {
    headers: {
      "cache-control": "no-store",
      "content-type": stream
        ? "text/event-stream; charset=utf-8"
        : "application/json",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * Owner-only, fixed-model inference relay. It creates no factory work or session.
 * Vercel's request-scoped OIDC identity stays inside this project at all times.
 */
export function createChatRelay(dependencies: RelayDependencies = {}) {
  const fetcher = dependencies.fetch ?? globalThis.fetch;
  const getToken = dependencies.getToken ?? getVercelOidcToken;
  const configuredToken =
    dependencies.intakeToken ?? (() => process.env.FACTORY_INTAKE_TOKEN);

  return async (request: Request): Promise<Response> => {
    const bearer = extractBearerToken(request.headers.get("authorization"));
    if (bearer === null || !secretMatches(bearer, configuredToken())) {
      return failure("UNAUTHORIZED", 401);
    }
    const payload = await readPayload(request);
    if (payload instanceof Response) {
      return payload;
    }

    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(180_000),
    ]);
    try {
      await requireFreeCatalog(fetcher, signal);
    } catch {
      return failure("FREE_MODEL_UNAVAILABLE", 503);
    }

    try {
      signal.throwIfAborted();
      const token = await getToken();
      if (typeof token !== "string" || token.length < 20) {
        return failure("PROJECT_IDENTITY_UNAVAILABLE", 503);
      }
      const { max_tokens, max_completion_tokens } = payload;
      const upstream = await fetcher(COMPLETIONS, {
        body: JSON.stringify({
          ...payload,
          ...(max_tokens === undefined && max_completion_tokens === undefined
            ? { max_tokens: 4096 }
            : {}),
          providerOptions: {
            gateway: { models: [MODEL], only: ["reflection"] },
          },
        }),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
        redirect: "error",
        signal,
      });
      return await gatewayResponse(upstream, payload.stream);
    } catch {
      return failure("GATEWAY_REQUEST_FAILED", 503);
    }
  };
}
