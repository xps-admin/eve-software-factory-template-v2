# EVE owner executor and accountability

## Current operating truth

The default EVE implementation lane uses guarded Beam. It is not Codex. The owner Codex Cloud lane now has an explicit, disabled EVE dispatch and observation path through the existing Desktop Commander service. Selecting the owner backend does not silently fall back to Beam. This code does not make the factory fully autonomous: environment enrollment, an approved owner mission, a reviewed executor revision, an observed execution receipt, and Cloud-result publication remain separate gates.

Codex CLI 0.167.0 on JARVIS is authenticated through ChatGPT. The supported `codex cloud list --json --limit 20` returned an empty task list. No target environment ID was verified. The local Codex shell policy refusal remains in effect; this adapter neither changes that policy nor calls local `codex exec`. The official Codex browser surface was blocked by host policy in this session. Alternate browsers, hidden endpoints and auth-cache copying are not enrollment methods.

The existing Desktop Commander device is reachable through a new, explicitly authorized owner OAuth grant managed by Vercel Connect. A read-only check initialized the official MCP server and listed the exact JARVIS device as Online. The connector is linked to V2 development only, with triggers disabled. Production and Preview are unlinked. That verifies the transport and owner account; it does not verify a Codex environment or Cloud execution.

The dated machine-readable snapshot is [readiness.json](../scripts/autopilot/readiness.json). GitHub reported a major partial outage at 2026-11-25T16:08:45Z; later target CI, protection and merge operations succeeded. Historical provider failure is not recorded as a current executor enrollment blocker.

## Boundaries

EVE owns planning and dispatch. The private GitHub project is the ledger. The local executor accepts one already-authorized mission and produces one Cloud submission receipt. It never schedules another task, applies a Cloud diff to the owner checkout, pushes, merges, deploys, adds a factory label, changes provider permissions, or weakens Codex policy. Cloud attempt count is one. No API-key fallback is implemented.

Submission requires an external owner-attested environment binding for the exact work repository, an independently reviewed executor commit, a clean executor directory at that pinned commit, Codex 0.167.0 with ChatGPT authentication, GitHub actor xps-admin, the unchanged target base revision, an open private ledger issue in Ready, an unused mission identity, no outstanding lease, and explicit execution. The controller also verifies its fixed Windows checkout and Node executable, rejects redirected state paths, and checks that the owner state directory, binding, mission and receipt directory are owned by the current Windows user with Allow entries restricted to that owner, SYSTEM and Administrators.

The supported Codex operations remain Cloud exec, list, status and diff. The PowerShell bridge passes a JSON argument array to the installed shim and has a strict command allowlist. It does not use expression evaluation or execution-policy overrides. Owner GitHub/provider tokens are removed from the Codex child environment; the CLI keeps its existing supported ChatGPT authentication.

Cloud execution uses the account's Codex entitlement and applicable usage limits. This lane has not been proven free. Beam's free-model guard does not govern Codex entitlement. A mission deadline blocks late submission and flags overdue work; the inspected Cloud CLI exposes no cancellation command. A local timeout does not prove a remote task stopped.

## Authenticated transport and fixed worker interface

| Binding | Value |
| --- | --- |
| Official MCP endpoint and resource | https://mcp.desktopcommander.app/mcp |
| Connect connector ID | scl_wC6nWjuHoiEoEqVPgwJA |
| Connector UID | mcp.desktopcommander.app/eve-factory-owner-desktop |
| Grant subject | Verified Vercel owner klDnKIkP9D10Q0SpVfsMgLkg |
| Requested provider scope | mcp:tools |
| Device | JARVIS-COMMAND, 68702b78-725a-4b76-878f-f1693f485414 |
| Project link | V2 prj_KSNry8rDfbkU30OOA5XEWtbb20Kw, development only |
| Fixed executor checkout | C:\_Strategic_Minds_AI_OS\146_EVE_FACTORY_V2_AUTOPILOT |
| Fixed Node executable | C:\Program Files\nodejs\node.exe |
| Private owner state | C:\_Strategic_Minds_AI_OS\EVE_OWNER_STATE |

The provider advertises authorization-code and refresh-token grants with S256 PKCE and dynamic client registration. It does not advertise client credentials. Connect's native connector reports user subjects only. A fresh owner consent flow was completed; the ChatGPT connector's credentials were not reused or exported. Connect stores registration and refresh credentials. Runtime code requests a scoped token for the fixed owner, keeps it in memory, and sends it only to the fixed HTTPS endpoint. Runtime requests do not create new consent flows.

`scripts/autopilot/desktop-client.ts` uses pinned official MCP SDK 1.32.2. It verifies the server identity and exact device's Online metadata before calling a process tool. Only list_devices, start_process and read_process_output are callable internally. None is exposed directly to the model. Redirects and automatic transport retries are disabled. Process polling is limited to six reads and uses only the PID returned by that same invocation. The model cannot supply a PID.

The EVE tool accepts only the following operations:

| Operation | Existing worker action |
| --- | --- |
| doctor | Version, ChatGPT login and supported Cloud task-list diagnostics |
| plan | Worker submit without --execute |
| submit | Worker submit with --execute, retaining all enrollment/lease/replay gates |
| status | Opaque Cloud status observation for the bound task |
| diff | Private diff observation and hash; no apply |
| sync | Evidence-gated Status/Evidence update; optional target PR number |

For every operation except doctor, the mission ID must match the existing fixed `EVE_OWNER_STATE\mission.json`. The binding is `EVE_OWNER_STATE\binding.json` and receipts live under `EVE_OWNER_STATE\receipts`. Model input cannot select commands, argv, working directories, paths, devices, subjects, environment variables, prompts, or mission contents. The wrapper does not create or overwrite an owner mission or binding.

Results are schema-checked and bound to the requested operation and mission. Raw process output, credentials, local artifact paths and objective text are excluded from the returned receipt. An ordinary process exit, a pending process, or a Cloud submission is never accepted as task completion. A malformed response or uncertain start returns a reconciliation blocker; there is no second start attempt inside the adapter.

## EVE routing and activation

The default configuration is inactive. Three settings have separate meanings:

| Setting | Behavior |
| --- | --- |
| FACTORY_OWNER_CODEX_ENABLED unset or 0 | Owner tool absent; transport performs no calls |
| FACTORY_OWNER_CODEX_ENABLED=1 plus exact DESKTOP_COMMANDER_CONNECTOR | Makes the bounded owner tool available to trusted or properly stamped autonomous callers; summary, anonymous, schedule and untrusted callers are denied |
| FACTORY_IMPLEMENTER_BACKEND=owner-codex | Routes run_implementer to the owner lane; ownerMissionId is required |
| FACTORY_IMPLEMENTER_BACKEND unset or beam | Keeps the ordinary guarded Beam station |

An explicit ownerMissionId under the Beam backend is rejected rather than silently treated as a Beam request. Selecting an invalid backend, a disabled owner lane, a missing mission, or unavailable authorization returns a blocker. The implementation message does not create or amend a local mission.

The owner route returns an asynchronous worker receipt. Foreman's additional instruction prohibits treating it as a branch, starting the reviewer without real branch/evidence, inventing status, or using another backend after an owner-lane failure. Observation and ledger sync use the separate bounded owner_codex tool.

Automatic mission enrollment and Cloud-result PR publication are not implemented. An owner-approved mission must first be enrolled in the private state directory, and a reviewed publisher must produce the actual branch/PR from the Cloud result. Those are explicit remaining prerequisites, not automated steps. Existing EVE workflow durability and the existing worker lease are used; no additional scheduler, queue or legacy X1 runtime is introduced.

Before enabling a production project link, independently review the adapter and run the exact fixed doctor through the development grant. After that, verify the Codex environment and owner mission, pin the reviewed executor revision, pass plan, and run one authorized canary. Production connection and backend activation remain operator-controlled. The ordinary Beam lane must not be reported as ChatGPT-backed Codex.

## Exact ledger mapping

| Object | Verified value |
| --- | --- |
| Private controller/source repository | xps-admin/eve-software-factory-template-v2 |
| Work target | xps-admin/eve-software-factory-template |
| Private board | https://github.com/users/xps-admin/projects/4 |
| Project ID | PVT_kwHOEDwFpM4BtMwC |
| Status field | PVTSSF_lAHOEDwFpM4BtMwCzhrXWRA |
| Evidence field | PVTF_lAHOEDwFpM4BtMwCzhrXXX0 |
| Priority field | PVTSSF_lAHOEDwFpM4BtMwCzhrXXL4 |
| Worker ledger issue | https://github.com/xps-admin/eve-software-factory-template-v2/issues/4 |
| Worker project item | PVTI_lAHOEDwFpM4BtMwCzhL1oI4 |
| Agent field | PVTF_lAHOEDwFpM4BtMwCzhrXnzc |

Status IDs are Backlog `0a091cd4`, Ready `a116692e`, In progress `65461d0f`, Review `54416246`, Blocked `b4a89ae3` and Done `ad44337a`. The Kanban view is grouped by Status.

The worker verifies the item's project, private source repository and issue number before accepting or updating it. Board writes change only Status and Evidence and require readback. A receipt alone can establish In progress, never Done. Review requires the bound PR and successful required checks on its head revision. Done also requires a merged PR and approved review of that exact head by a configured Guardian distinct from its author; an outstanding configured Guardian veto blocks Done.

The work target requires its actual Factory validation check from GitHub Actions app15368. [Target PR1](https://github.com/xps-admin/eve-software-factory-template/pull/1) merged at 2026-11-25T17:03:57Z to bbec11c56187a36d858ec04ccb16bba30f57fd63 after [the successful bootstrap run](https://github.com/xps-admin/eve-software-factory-template/actions/runs/45658252488). Readback confirms strict checks, one required review, last-push approval, stale-review dismissal, conversation resolution, admin enforcement, and no force push or deletion. The old target Vercel preview separately failed because its FACTORY_REPO was unset; it was not activated as another EVE runtime.

The private source's three added release jobs are Factory validation, Chat policy and Owner executor contracts; its existing Cloud connection validation gate is separate. Source-only jobs are not required on target code that does not contain them. The private source's branch-protection API returned a GitHub plan restriction; that does not relax the reviewed executor-SHA binding or the public target's enforced merge gates.

## Offline checks and diagnostics

From the repository root with Node24 and installed dependencies:

```powershell
pnpm exec vitest run tests/autopilot/desktop.test.ts
node --test scripts/autopilot/contract.test.ts
node --test deploy/librechat/policy.test.cjs
pnpm validate
```

These tests use fakes for provider, desktop, worker and GitHub boundaries. They launch no Cloud work. The adapter cases cover authority/command injection, disabled and caller gates, foreign/offline/ambiguous devices, bounded polling, uncertain starts, mismatched receipts, output minimization, enrollment blockers and no Beam fallback.

The existing read-only CLI diagnostic is:

```powershell
node scripts/autopilot/worker.ts doctor
```

Doctor checks version, ChatGPT login and the supported task listing without credentials or task bodies. It reports dispatchReady false because it does not certify enrollment. The new fixed local controller can report the same diagnostic with `node scripts/autopilot/controller.ts --operation doctor` from the pinned Windows checkout. Its live execution through the new MCP grant requires the independent adapter review and the specifically authorized doctor canary.

## Enroll one bounded mission after environment verification

Use a permitted official Codex surface to select the existing environment for xps-admin/eve-software-factory-template. Create one only if none exists, verify its setup and publish it, then retain the observed environment URL. The installed CLI has no advertised environment-list/create command. Do not invent an ID.

Record the verified environment, observation time and independently reviewed executor SHA in the fixed owner-only state directory. The directory and files must satisfy the Windows ACL check; Windows mode bits alone do not establish privacy. Neither binding nor private receipts belong in Git.

```json
{
  "schemaVersion": 1,
  "repository": "xps-admin/eve-software-factory-template",
  "environmentId": "<verified-existing-environment-id>",
  "evidenceUrl": "https://chatgpt.com/codex/environments/<observed-environment>",
  "verifiedAt": "<current-UTC-ISO-time>",
  "verifiedBy": "xps-admin",
  "executorSha": "<reviewed-full-source-commit>",
  "codexVersion": "0.167.0",
  "allowCloudExecution": true,
  "guardianLogins": ["<authorized-independent-reviewer>"]
}
```

The fixed mission file has this shape:

```json
{
  "schemaVersion": 1,
  "missionId": "eve-canary-unique-id",
  "repository": "xps-admin/eve-software-factory-template",
  "ledgerIssue": 4,
  "projectItemId": "PVTI_lAHOEDwFpM4BtMwCzhL1oI4",
  "baseBranch": "main",
  "baseSha": "<observed-full-target-main-commit>",
  "objective": "<one bounded authorized target-safe objective>",
  "acceptance": ["<specific observable check>"],
  "deadline": "<future-UTC-ISO-time-within-24-hours>"
}
```

The source ledger is private and the work target is public. Put only authorized target-safe content in a mission. Do not copy private issue bodies, account secrets, client records or internal reports into a Cloud prompt or public PR. The binding expires for new submission after seven days; changed executor revisions require fresh review.

Once the exact mission is authorized and its ledger item is Open/Ready, run the fixed plan:

```powershell
node scripts/autopilot/controller.ts --operation plan --mission eve-canary-unique-id
```

After plan succeeds and the canary is authorized, the submit operation uses the same enrolled mission:

```powershell
node scripts/autopilot/controller.ts --operation submit --mission eve-canary-unique-id
```

The worker writes an exclusive lease and durable intent before calling Codex. Repeating a confirmed mission returns the existing receipt. Changed inputs cannot reuse its ID. Timeout, crash, unrecognized provider output or an unknown submission outcome leaves the lease in place. Inspect the official task list and reconcile the receipt before any new submission; never delete uncertain state to force a retry.

For an existing confirmed receipt:

```powershell
node scripts/autopilot/controller.ts --operation status --mission eve-canary-unique-id
node scripts/autopilot/controller.ts --operation diff --mission eve-canary-unique-id
node scripts/autopilot/controller.ts --operation sync --mission eve-canary-unique-id --pr 1
```

Status remains an opaque provider observation; undocumented strings are not interpreted as success. Diff output stays private and is hashed. Inspect it in a credential-isolated review environment before publication. A published PR must contain the exact EVE-MISSION marker and Ledger URL from its authorized mission, without private source text. Sync writes only after validating actual GitHub evidence. It does not close issues or release the active lease.

## Recovery and remaining gates

The adapter is safe to ship disabled. A successful transport read or doctor cannot certify Codex execution. Required remaining gates are a verified target environment, reviewed and private owner binding/mission, approved adapter revision, fixed doctor canary, one actual Cloud execution receipt, independently verified work, and a supported result-publication path.

If the transport becomes unavailable, owner mode reports a blocker and keeps its backend selection. Revoke the new Connect grant or detach the development connection to remove its access; no existing ChatGPT connector credential or retired X1 worker was changed. Source rollback restores the previous disabled implementation. No Cloud task, merge or deployment is performed by this adapter setup.

Primary references: [Desktop Commander setup](https://github.com/desktop-commander/remote-desktop-commander/blob/main/docs/SETUP.md), [official remote MCP documentation](https://github.com/desktop-commander/remote-desktop-commander), [Vercel Connect CLI](https://vercel.com/docs/cli/connect), [Connect MCP integration](https://vercel.com/docs/connect/frameworks/ai-sdk-and-mcp), [supported Codex Cloud commands](https://learn.chatgpt.com/docs/developer-commands#codex-cloud). Installed Codex0.167.0 help and installed Connect2.9.3 declarations govern the exact flags and SDK signatures used here.
