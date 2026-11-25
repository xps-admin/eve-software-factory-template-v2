# EVE Factory Chat

This deploys the real LibreChat application with nine named agents, native subagent delegation, a black background with white text, and authenticated tools for the existing EVE factory. LibreChat owns conversations. EVE remains the engineering controller. GitHub remains the work ledger. The active factory coding path is EVE's guarded native free-model station. The optional owner Codex Cloud lane on JARVIS remains disabled. Its earlier fixed doctor verified transport, CLI version and ChatGPT sign-in, while reporting an unverified environment and dispatch disabled. This candidate implements canonical Ready-issue enrollment through reviewed draft publication; actual Cloud execution and publication remain unverified until the required environment and live canary gates pass.

## Provenance

- Upstream: https://github.com/LibreChat-AI/LibreChat
- License: MIT at https://github.com/LibreChat-AI/LibreChat/blob/v0.8.9/LICENSE
- Release: v0.8.9, published 2026-11-17. GitHub marks this release as a prerelease. It is pinned and must be validated before upgrades.
- App image: `ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b`, resolved from v0.8.9 on 2026-11-25.
- Database image: `mongo@sha256:479e85ced54ffb8a40dade1dcde2da2a9ae858515b9415e9cc54bfb8f0575d01`, resolved from the official MongoDB 8.0 tag on 2026-11-25.
- Native agents: https://www.librechat.ai/docs/features/agents
- Native subagents: https://www.librechat.ai/docs/features/subagents
- Runtime theme: https://www.librechat.ai/docs/configuration/librechat_yaml/object_structure/theme
- MCP configuration: https://www.librechat.ai/docs/configuration/librechat_yaml/object_structure/mcp_servers

## Deployment

Use two services in the dedicated EVE Factory Chat Railway project. MongoDB has a persistent `/data/db` volume and private networking only. The application is built from this Dockerfile with the repository root as its build context, listens on port 3080 and exposes only the authenticated LibreChat application. Set the healthcheck to `/readyz`. Do not mount an empty volume over `/app` or the source directory.

The first boot creates Jeremy's verified local owner through LibreChat's registration service. A trusted startup-only provisioner then invokes the pinned native agent create/update controllers with their role checks, configuration middleware, MCP authorization, schemas, versioning and permission side effects intact. It never calls browser-only management routes or changes their authentication rules. It accepts only the existing verified, active, sole ADMIN owner. Native first-boot role defaults and configured interface permissions are initialized before provisioning. Foreman receives the submit tool and eight native subagents; the other agents receive status and registry tools.

Every startup reads back exact model/provider, instructions, tools, owner and the two private owner ACL grants per agent. Additional privileges, public/group grants, duplicate names or configuration drift fail verification. Foreman's saved team must contain the exact eight IDs with restrictive delegation flags. A receipt is written to `/app/eve/registration-receipt.json` only after all checks pass. Existing passwords, agent IDs and valid versions are preserved on restart. The model proxy and web backend start only after owner and registry setup both exit successfully, so a healthy listener cannot precede team verification. Removing the initial bootstrap password does not disable registry verification.

The bootstrap password is generated privately and stored with Windows CurrentUser DPAPI on JARVIS, outside this repository. It is never committed or printed. Open registration, social registration and unauthenticated chat remain disabled. The EVE tools additionally verify the current chat user's server-supplied email against the configured owner; another account does not inherit factory access.

## Environment contract

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | Private MongoDB URI, database `librechat`, authentication database `admin` |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Independent random 32-byte signing secrets |
| `CREDS_KEY`, `CREDS_IV` | Random 32-byte key and 16-byte IV in hexadecimal |
| `EVE_OWNER_EMAIL` | `jeremy@strategicmindsai.com` |
| `EVE_OWNER_PASSWORD` | Privately generated initial owner password; existing accounts are never reset |
| `EVE_FACTORY_GATEWAY` | `1`; enables the fixed authenticated EVE model relay |
| `EVE_BASE_URL` | HTTPS URL of the existing EVE V2 controller |
| `FACTORY_INTAKE_TOKEN` | Dedicated caller credential for existing EVE intake, at least 32 characters |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Project-scoped protection bypass for this approved service, server-side only |
| `DOMAIN_CLIENT`, `DOMAIN_SERVER` | The application's HTTPS Railway/custom domain |
| `HOST`, `PORT` | `0.0.0.0`, `3080` |
| `ALLOW_EMAIL_LOGIN` | `true` |
| `ALLOW_REGISTRATION`, `ALLOW_SOCIAL_REGISTRATION`, `ALLOW_SOCIAL_LOGIN` | `false` |
| `ENDPOINTS` | `agents,custom` |
| `SEARCH`, `TITLE_CONVO`, `DEBUG_LOGGING`, `DEBUG_CONSOLE` | `false` |
| `NO_INDEX` | `true` |

All credentials are runtime secrets. Do not copy a ChatGPT/Codex OAuth credential into Railway, GitHub, LibreChat or this repository.

## Model enforcement

The loopback gateway proxy accepts only `reflection/beam-free`. Each inference request checks Vercel's current public model catalog and requires exactly one matching model with all reported input/output prices expressed as decimal zero. Missing or duplicate model, unavailable catalog, changed price, unsupported model, routing overrides and oversized output requests fail closed. Only an allowlist of standard chat-completion fields is forwarded. Tools are restricted to ordinary client function definitions with strict fields; billable Gateway server tools such as `vercel:perplexity_search` are rejected even when model tokens are free. There is no paid fallback and no scheduler. The proxy binds to `127.0.0.1` only and forwards to the fixed `/chat/v1/chat/completions` path on the configured EVE HTTPS origin, using the intake credential and project protection bypass. EVE uses its own project-scoped Vercel OIDC identity for Gateway. No other team's Gateway API key or provider allowlist is used or changed. Auxiliary title and summary model calls are disabled. The custom endpoint uses LibreChat's supported `dropParams: [user]` setting to omit native user-tracking metadata before SDK serialization; the proxy field allowlist remains closed. Its native reasoning replay settings preserve provider-returned `reasoning_content` during tool calls and reconstruct it from stored conversation history, as [Beam requires](https://developers.reflection.ai/reasoning). The pinned agents SDK 4.2.7 otherwise drops reasoning from ordinary assistant messages before any tool call. A startup-only compatibility helper extends that one converter predicate only for `reflection/beam-free`, retaining native opt-in, message-type and nonempty checks. It verifies the exact package version and original/patched file checksums, is idempotent, and stops before owner setup or any listener on mismatch. Other models retain upstream behavior. No missing reasoning is fabricated. Upstream HTTP error status is preserved with a fixed sanitized message, so a deterministic provider 400 is not turned into a retryable 502.

Vercel's live model catalog verified zero input and output price on 2026-11-25. That does not establish unlimited capacity. The selected provider route lacks a verified zero-data-retention or no-training guarantee. Do not send credentials, private personal material or confidential source code without an approved data-handling basis. Deployment verification uses synthetic/public input only and never credentials. Future model eligibility is checked on each request; outages pause inference.

## Execution and truth boundaries

The chat specialists produce distinct model responses. Their names map to the factory responsibilities, but they do not pretend to be running EVE station processes. Codex Implementer represents the external Codex worker and reports its receipts. Guardian independently analyzes supplied evidence; release certification still requires the actual independent factory gates. Only Foreman can submit tickets through its configured tools. Submission uses a deterministic key bound to the authenticated owner and explicit request key, and preserves EVE's existing caller isolation and idempotency.

For an explicitly requested Codex task, Foreman must set the optional `eve_submit_ticket` field `execution: { backend: "owner-codex", issueNumber: 3 }`, using the actual authorized target issue number. The existing intake route rejects the request before session creation while the owner route is disabled. Its server-stamped issue selection cannot be changed by the model or ticket body, and its caller/backend/issue identity cannot collide with an earlier native ticket. Explicit Codex requests never silently fall back to Beam. See [the owner lane contract and recovery guide](../../docs/autopilot.md) for canonical issue requirements, the fixed JARVIS availability requirement, deployment/source pins, draft-only publication and remaining live proof. The native agent roster is unchanged.

`eve_submit_ticket` maps to `POST /intake/v1/tickets`; `eve_get_ticket` maps to `GET /intake/v1/tickets/:ticketId`. Redirects are rejected. No direct GitHub mutation, shell execution, database access, arbitrary HTTP access or independent background queue is exposed as a chat tool.

## Verification and recovery

Railway redeploying a selected deployment preserves that deployment's start-command and healthcheck snapshot. After changing the runtime loader or readiness path, create a fresh deployment from the current service configuration (`serviceInstanceDeployV2` through the authenticated Railway API), then inspect that deployment's effective command and healthcheck. A successful redeploy of an older snapshot does not prove the new startup contract was used.

Run `node --test deploy/librechat/policy.test.cjs` for the meaningful enforcement checks: free-model failure modes, routing override rejection, owner isolation, idempotency, authentic headers and path confinement. Verify the deployed login, disabled registration, nine registered agents, Foreman's subagent references, a synthetic model response and a real authenticated status receipt before declaring the integration working. Unknown execution paths stay marked unknown.

The native compatibility check uses the exact pinned application's configuration, SDK request serialization and theme compiler, with networking disabled and a synthetic fetch substitute. It reproduces the rejected native user field, verifies the configured request passes the unchanged proxy, checks actual streamed reasoning survives the tool-result follow-up and stored ordinary history survives the native formatter and SDK serializer, checks incompatible-source rejection and unchanged behavior for other models, confirms a native 400 makes one request even with a retry allowance, and checks that both native theme modes compile to black canvas/sidebar surfaces with white body text while preserving semantic error and warning colors. Run from the repository root:

```sh
docker run --rm --network none --mount "type=bind,source=$PWD/deploy/librechat,target=/app/eve,readonly" --entrypoint node ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b /app/eve/native-contract.cjs
```

To roll back the app, restore the prior committed deployment bundle and pinned image. Preserve the MongoDB volume and signing secrets. Do not roll back the database by deleting the volume. If bootstrap fails, read sanitized deployment logs and correct only the missing contract. A registry failure is distinct from a successful application healthcheck.