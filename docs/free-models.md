# Free cloud models and local Codex

This configuration belongs to `xps-admin/eve-software-factory-template-v2`. It does not retarget `FACTORY_REPO`, modify account-wide model rules or budgets, or upload local authentication. Assignments are centralized in `agent/lib/models.ts`.

## Cloud routing

| Work | Model | Vendor |
| --- | --- | --- |
| Orchestrator, analyst, classifier, implementer, researcher | `reflection/beam-free` | Reflection |
| Triage and CI classification | Structured adapter over guarded `reflection/beam-free` | Reflection |
| Independent reviewer | `recursive/flint-v1.0` | Recursive |

The implementer and reviewer use different vendors. There is no paid fallback, and the paid `reflection/beam` ID is not allowed.

On 2026-11-25, the [live public Gateway catalog](https://ai-gateway.vercel.sh/v1/models) reported input/output pricing of zero for both exact IDs. [Beam Free](https://vercel.com/ai-gateway/models/reflection/beam-free) had a 1,048,576-token context and 131,072 maximum output tokens; [Flint](https://vercel.com/ai-gateway/models/recursive/flint-v1.0) had 262,144 for each. Both advertised tools, tool choice, response format, and structured output.

The [Beam announcement](https://vercel.com/changelog/reflection-ai-beam-now-available-on-ai-gateway-for-free) says the `-free` endpoint stops serving when its promotion ends; the ordinary Beam endpoint can become paid. Flint lacks a `-free` suffix, so its current zero price must be rechecked. [NVIDIA Nemotron 3.5 Lightning Free](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free) is excluded because its page limits it to trial use and says not to use it for production or business-critical work.

Neither selected model advertised zero-data-retention or no-training guarantees. Use this route for public, non-sensitive template work under current provider terms; do not infer privacy guarantees from a zero token price. [Gateway pricing](https://vercel.com/docs/ai-gateway/pricing) also does not make Vercel hosting, Sandbox, Workflow, Blob, or other infrastructure free.

## Enforcement

`free-model-guard.ts` uses the installed AI SDK's `wrapLanguageModel` to guard every underlying generation and stream, including compaction and structured decisions. EVE's dynamic selectors alone would not guard compaction.

Each invocation fetches the live catalog with a ten-second timeout, caller cancellation, no-store caching, and redirects rejected. There is no successful-price cache. The guard requires exactly one matching entry, the expected vendor and language-model type, tool/structured-output capabilities, and explicitly zero input and output prices. Every extra pricing field must also be explicit zero. Missing, blank, null, boolean, malformed, negative, nonfinite, and nonzero prices fail before inference.

Network errors, malformed catalogs, removed models, capability changes, and price increases stop the call. Gateway fallback model IDs and provider lists are overwritten with the one allowed ID and vendor; other options, including EVE's session ID, remain available for tracing. No paid substitute is selected.

This is a live catalog gate, not a transactional price reservation. A provider could change its price between the catalog response and the inference request. A hard monetary guarantee would additionally require enforcement by the billing service. This change does not configure that guarantee or claim infrastructure is free.

## Real decision-model compatibility

EVE 1.2's `decide()` requires a v4 decision model with `doDecide`; Beam and Flint language IDs cannot simply replace a decision-model ID. `free-decision.ts` implements that contract using guarded Beam, `generateText`, and `Output.object`. Existing EVE `decide()` injection, question sets, labels, duplicate thresholds, and lane rules are preserved without rewriting callers.

Only choice and boolean questions are supported. Strict schemas require exactly the original question keys, exact allowed choice values, and finite boolean probabilities in 0–1, with no missing or additional answer fields. Unsupported question types and file state fail before inference. Authored questions stay separate from untrusted work-item state in a user message. No tools are supplied. Output is capped at 4,096 tokens; the inner generation has zero retries, while existing outer `decide()` retry settings remain in effect. Cancellation propagates and actual token usage is returned.

Boolean probabilities are model-estimated heuristics, not calibrated confidence. Choice distributions are omitted, so existing choice confidence fields remain null.

## Native local ChatGPT

The exact installed `eve@1.2.0` documents `chatgpt()` in `node_modules/eve/docs/reference/typescript-api.md`, under “ChatGPT subscription models.” With Codex on PATH, EVE uses `codex app-server`; Codex owns credential storage and refresh. Our code never reads or writes login files. EVE documents that deployment blocks an active subscription model.

Explicitly setting `FACTORY_LOCAL_CHATGPT=1` in a local development process selects native `chatgpt()` for primary stations. Any present `VERCEL` variable or `NODE_ENV=production` disables that branch. The reviewer stays guarded Flint, and decisions stay guarded Beam; those still require authorized Gateway access. There is no API-key fallback or arbitrary model override. Account availability and quota are not assumed.

Do not copy OAuth tokens or auth caches into Vercel, public repositories, or hosted proxies. This local inference path is distinct from the Codex CLI executing coding tasks. See [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [authentication](https://learn.chatgpt.com/docs/auth), and [app-server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints).

## Codex receipts and observed execution limit

On 2026-11-25, the authorized JARVIS device reported `codex-cli 0.167.0` and `Logged in using ChatGPT`. A bounded `--ephemeral --ignore-user-config --sandbox read-only --json` invocation returned exactly `CODEX_CHATGPT_ACCOUNT_READY`, exit 0, runtime 30.98 seconds. Usage: 30,135 input tokens, 13,952 cached input tokens, 10 output tokens, zero reasoning output tokens. It requested no tools or file access and made no file edits. This proves one successful account inference, not continuing quota or unattended coding execution.

A subsequent coding invocation requested `--sandbox workspace-write` and approval policy `never`. Codex reported an effective read-only workspace; its router rejected PowerShell `Get-Content AGENTS.md` and Command Prompt `type AGENTS.md` with “blocked by policy.” The effective policy's origin was not established. No restrictions were weakened. An exit-zero reply describing this blocker is not an execution success.

Codex then generated a no-tool proposal for the three production model files through the saved ChatGPT account, exit 0 in 76.28 seconds. The authorized operator applied and reviewed that proposal through Remote Desktop Commander, preserved tracing options, refactored the adapter, and added deterministic tests. The native local EVE ChatGPT path has not been exercised end to end. A worker must report failure or blockage when Codex cannot execute required tools.

## Validation

Offline tests exercise real EVE `decide()` with a fake language provider, including invalid and injected output, usage, cancellation, unsupported questions, and output limits. Guard tests cover both generation and streaming, changed prices after success, malformed and extra prices, model/vendor/capability identity, routing overrides, timeout, cancellation, and network failure.

The complete `pnpm validate` gate remains required before release. Discovery and unit tests do not certify a live end-to-end factory run.

## Compaction metadata

The six agent configurations declare `modelContextWindowTokens` explicitly because eve 1.2.0 cannot resolve its cached AI Gateway metadata for the guarded model instances. Beam uses the observed 1,048,576-token window and Flint uses 262,144 tokens. The optional local ChatGPT lane uses 200,000 tokens, matching eve 1.2.0's native ChatGPT default. These context values are static compilation metadata and must be reviewed when a model changes. The root's 0.75 compaction threshold and all existing session usage caps remain in effect; compaction continues through the same guarded model instance.
