import { describe, expect, test, vi } from "vitest";
import { createChatRelay } from "../../agent/lib/chat/relay.js";

const OWNER_TOKEN = "synthetic-owner-token-with-more-than-32-characters";
const OIDC = "synthetic-vercel-project-identity-never-returned";
const MODEL = "reflection/beam-free";
const catalog = (price = "0") => ({
  data: [
    {
      id: MODEL,
      owned_by: "reflection",
      pricing: { input: price, output: "0" },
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
const payload = {
  messages: [{ content: "Synthetic hello", role: "user" }],
  model: MODEL,
};
const request = (body: unknown = payload, token = OWNER_TOKEN) =>
  new Request("https://factory.example/chat/v1/chat/completions", {
    body: JSON.stringify(body),
    headers: { authorization: `Bearer ${token}` },
    method: "POST",
  });

describe("private project-identity chat relay", () => {
  test("rejects an invalid or unset caller credential before any I/O", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const getToken = vi.fn(async () => OIDC);
    for (const configured of [OWNER_TOKEN, undefined, "short"]) {
      const relay = createChatRelay({
        fetch: fetcher,
        getToken,
        intakeToken: () => configured,
      });
      expect((await relay(request(payload, "wrong"))).status).toBe(401);
    }
    expect(fetcher).not.toHaveBeenCalled();
    expect(getToken).not.toHaveBeenCalled();
  });

  test.each([
    { ...payload, model: "reflection/beam" },
    { ...payload, providerOptions: { gateway: { models: ["paid/model"] } } },
    { ...payload, max_tokens: 8193 },
    { ...payload, max_completion_tokens: -1 },
    { ...payload, messages: [] },
    {
      ...payload,
      tools: [
        { config: { query: "synthetic" }, type: "vercel:perplexity_search" },
      ],
    },
    {
      ...payload,
      tools: [
        {
          config: { paid: true },
          function: { name: "safe" },
          type: "function",
        },
      ],
    },
    { ...payload, tool_choice: { type: "vercel:perplexity_search" } },
  ])(
    "rejects model, routing, and output-limit overrides before I/O",
    async (body) => {
      const fetcher = vi.fn<typeof fetch>();
      const relay = createChatRelay({
        fetch: fetcher,
        intakeToken: () => OWNER_TOKEN,
      });
      expect((await relay(request(body))).status).toBe(400);
      expect(fetcher).not.toHaveBeenCalled();
    }
  );

  test.each(["0.001", "1e-400", "", "NaN"])(
    "stops nonzero or malformed pricing %s",
    async (price) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json(catalog(price)));
      const getToken = vi.fn(async () => OIDC);
      const relay = createChatRelay({
        fetch: fetcher,
        getToken,
        intakeToken: () => OWNER_TOKEN,
      });
      expect((await relay(request())).status).toBe(503);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(getToken).not.toHaveBeenCalled();
    }
  );

  test("uses only the project's OIDC credential, fixed destination, and fixed free route", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalog()))
      .mockResolvedValueOnce(
        Response.json({ choices: [{ message: { content: "hello" } }] })
      );
    const relay = createChatRelay({
      fetch: fetcher,
      getToken: async () => OIDC,
      intakeToken: () => OWNER_TOKEN,
    });
    const result = await relay(
      request({
        ...payload,
        tool_choice: { function: { name: "eve_get_ticket" }, type: "function" },
        tools: [
          {
            function: {
              description: "Read an EVE receipt.",
              name: "eve_get_ticket",
              parameters: { properties: {}, type: "object" },
            },
            type: "function",
          },
        ],
      })
    );
    expect(result.status).toBe(200);
    expect(await result.text()).not.toContain(OIDC);
    const [url, options] = fetcher.mock.calls[1] ?? [];
    expect(url).toBe("https://ai-gateway.vercel.sh/v1/chat/completions");
    expect(options?.redirect).toBe("error");
    expect(options?.headers).toEqual({
      authorization: `Bearer ${OIDC}`,
      "content-type": "application/json",
    });
    const forwarded = JSON.parse(String(options?.body));
    expect(forwarded).toMatchObject({
      max_tokens: 4096,
      model: MODEL,
      providerOptions: { gateway: { models: [MODEL], only: ["reflection"] } },
    });
    expect(String(options?.body)).not.toContain(OWNER_TOKEN);
  });

  test("forwards streaming data without exposing upstream headers", async () => {
    const event =
      'data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalog()))
      .mockResolvedValueOnce(
        new Response(event, {
          headers: { "set-cookie": "private", "x-private": OIDC },
        })
      );
    const relay = createChatRelay({
      fetch: fetcher,
      getToken: async () => OIDC,
      intakeToken: () => OWNER_TOKEN,
    });
    const result = await relay(request({ ...payload, stream: true }));
    expect(result.headers.get("content-type")).toContain("text/event-stream");
    expect(result.headers.has("set-cookie")).toBe(false);
    expect(result.headers.has("x-private")).toBe(false);
    expect(await result.text()).toBe(event);
  });

  test("does not fall back to an API key if project identity fails", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalog()));
    const relay = createChatRelay({
      fetch: fetcher,
      getToken: async () => {
        throw new Error("private credentials detail");
      },
      intakeToken: () => OWNER_TOKEN,
    });
    const response = await relay(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private credentials");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test.each([400, 401, 402, 403, 404, 413, 415, 422, 429, 500, 502, 503])(
    "preserves upstream HTTP %s without exposing its body or retrying",
    async (status) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json(catalog()))
        .mockResolvedValueOnce(
          new Response("sensitive upstream error", { status })
        );
      const relay = createChatRelay({
        fetch: fetcher,
        getToken: async () => OIDC,
        intakeToken: () => OWNER_TOKEN,
      });
      const response = await relay(request());
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: {
          message: `GATEWAY_HTTP_${status}`,
          type: "eve_gateway_policy",
        },
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  );

  test("preserves returned assistant reasoning and matching tool results unchanged", async () => {
    const messages = [
      { content: "Synthetic registry request.", role: "user" },
      {
        content: null,
        reasoning_content: "Synthetic reasoning received from the provider.",
        role: "assistant",
        tool_calls: [
          {
            function: { arguments: "{}", name: "eve_registry" },
            id: "call_synthetic",
            type: "function",
          },
        ],
      },
      {
        content: "Synthetic registry result.",
        role: "tool",
        tool_call_id: "call_synthetic",
      },
    ];
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalog()))
      .mockResolvedValueOnce(Response.json({ choices: [] }));
    const relay = createChatRelay({
      fetch: fetcher,
      getToken: async () => OIDC,
      intakeToken: () => OWNER_TOKEN,
    });
    expect((await relay(request({ ...payload, messages }))).status).toBe(200);
    const forwarded = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(forwarded.messages).toEqual(messages);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("bounds request bytes before model authentication", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const relay = createChatRelay({
      fetch: fetcher,
      intakeToken: () => OWNER_TOKEN,
    });
    const response = await relay(
      request({
        ...payload,
        messages: [{ content: "x".repeat(1024 * 1024), role: "user" }],
      })
    );
    expect(response.status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
