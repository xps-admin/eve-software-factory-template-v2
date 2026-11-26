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

## Mobile app and PWA

The existing HTTPS chat app can be installed from the browser as **EVE Factory Chat**, with the short home-screen name **EVE** and a black launch/theme color. In Safari on iPhone, use Share → Add to Home Screen; in Chrome on Android, use the browser's Install app or Add to Home screen action. Installation availability and wording depend on the browser. The installed app uses the same account, conversations and native agents as the website. The nine agent pins are native account favorites, so they follow the owner across signed-in devices.

The pinned LibreChat image already supplies standalone display, a manifest, a 192px PNG icon and a 512px maskable PNG icon, a 180px Apple touch icon, service-worker registration and update recovery. Those native icons, start URL, scope and registration remain unchanged. The mobile patch adds `viewport-fit=cover` while preserving zoom and `interactive-widget=resizes-content`, adds safe-area spacing to the native phone pane/drawer, and gives pinned agent rows and unpin controls 44px minimum touch targets. The drawer's existing bottom inset remains its only bottom padding. The original page scripts, server-side theme/base/language processing and desktop layout remain intact.

This is an online chat application. LibreChat's existing worker caches public interface assets and locale chunks; it does not provide offline inference, offline ticket submission, background job execution, or an offline copy of private conversations. The HTML shell stays outside the precache, and no API, login or conversation caching route is added. Signing in and sending requests still require the service and network to be available.

`mobile-compat.cjs` runs before owner setup or any listener. It checks the exact native or known-patched HTML, manifest and worker plus the native registration, healer and icons before writing. It also validates all compressed companions; unknown or unrelated content stops startup without touching other files. Replacements are atomic per asset, idempotent and resumable after a known partial startup. Only the manifest's content revision changes in the service worker, so a previous installation can refresh the branding. The two verified stale compressed HTML copies are removed so native response compression serves the updated shell. The existing CSP is unchanged; the native shell policy already permits inline styles and deliberately applies nonces to scripts only.

Official references: [LibreChat configuration](https://www.librechat.ai/docs/configuration/dotenv), [PWA installability](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable), and [WebKit safe areas](https://webkit.org/blog/7929/designing-websites-for-iphone-x/).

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

The mobile contract tests use real assets from the same image with networking disabled. They verify branding and install identity, exact script/template preservation, the sole manifest revision change in the worker, unchanged icons/registration/healer, idempotence, drift rejection before writes, unknown/compressed companion rejection and recovery from known mixed asset states:

```sh
docker run --rm --network none --mount "type=bind,source=$PWD/deploy/librechat,target=/app/eve,readonly" --entrypoint node ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b --test /app/eve/mobile-compat.test.cjs
```

After deployment, verify the live manifest and worker revision, mobile computed styles, nine agent favorites and agent switching at phone widths, and the existing black/white theme. A desktop mobile viewport check does not prove an actual iOS/Android installation or a physical keyboard/notch interaction; record those separately when exercised.

To roll back the app, restore the prior committed deployment bundle and pinned image. Preserve the MongoDB volume and signing secrets. Do not roll back the database by deleting the volume. If bootstrap fails, read sanitized deployment logs and correct only the missing contract. A registry failure is distinct from a successful application healthcheck.

## One-time private roster repair

The default startup path still requires exactly the two private owner grants for every fixed roster agent. For an independently reviewed deployment only, an operator can set `EVE_PRIVATE_ACL_REPAIR=public-viewer-v1` to remove a specific unexpected public-view grant. All nine existing agents, their exact definitions and author, the verified sole ADMIN, native owner/viewer roles, private grants and Foreman's team state must pass read-only preflight before the first removal. This preserves the existing sole-ADMIN policy; it does not require that the ADMIN be the only registered user and does not change signup or login settings.

An absent or native valid empty/disabled Foreman team is classified only as `initialization_pending`. The accepted shape is bound across every repair reread; missing-to-object or flag/array-state drift blocks the repair. Unknown keys, null/primitives, malformed flags and nonempty wrong rosters remain blocked with identity-free shape diagnostics. The existing native `link_team` path initializes an accepted empty team afterward, and the original strict final `verifyTeam` remains the readiness gate. Roster name lookups and the final fixed-name count include the verified owner's author ID, so another user's personal agents with the same names cannot be selected into or block this private roster.

The only removable extra is one owner-granted native PUBLIC / AGENT_VIEWER / VIEW1 grant on the exact AGENT resource, with no principal ID, expiry or inheritance. The native audited permission service retains its default transaction or lease behavior. Its deletion dependency adds an exact observed-row comparison, including identity, role, permission, grant timestamp and absence/version fields, without changing native session options. A changed or replaced row cannot match. Audit persistence must be confirmed before deletion; an acknowledged removal of exactly one row and unchanged strict post-checks are required afterward. Unknown grants, duplicates, drift and ambiguous outcomes block readiness; the code does not retry uncertain removals or regrant public access.

`private-acl-repair-receipt.json` and the bounded startup log report source/deployment binding, fixed roster keys, confirmed audits, acknowledged deletes and strictly verified private resources separately. A delete acknowledgement is only a native write result and can precede transaction commit; it does not claim a committed removal. Only `privateVerifiedKeys` after the native operation returns and strict reread, followed by final `status: verified`, establishes successful private-state verification. The nine resources are not one atomic transaction: if a later resource conflicts, earlier privacy narrowing remains while readiness stays blocked. A fresh authorized startup can preflight the remaining state safely. Clear the opt-in flag immediately after a successful repair, deploy again, and verify the normal startup reports nine agents and eighteen private owner grants with no repair action. Keep the MongoDB volume and signing secrets intact.

The native repair tests invoke the actual pinned AccessControlService, audit wrapper and Mongoose query casting with synthetic in-memory DB methods only. They exercise the default transaction and standalone lease paths, audit failures, exact-row races, duplicate preservation, ambiguous acknowledgments and cleanup, with networking disabled:

```sh
docker run --rm --network none --mount "type=bind,source=$PWD/deploy/librechat,target=/app/eve,readonly" --entrypoint node ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b --test /app/eve/policy.test.cjs /app/eve/private-acl-native.test.cjs /app/eve/mobile-compat.test.cjs
```
