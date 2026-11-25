# EVE owner executor and accountability

## Current operating truth

The deployed EVE controller uses the guarded Beam implementer. `FACTORY_LOCAL_CHATGPT` is opt-in only. The owner-side Codex Cloud executor in this directory is a separate bounded execution adapter; it is not wired into a continuous EVE dispatch loop, is not a scheduler, and does not make the factory fully autonomous.

Codex CLI 0.167.0 on JARVIS is authenticated through ChatGPT. The supported `codex cloud list --json --limit 20` returned an empty task list. No target environment ID was verified. An empty list establishes no enrollment claim. The official Codex browser surface was blocked by host policy in this session; alternate browsers, hidden endpoints and auth-cache copying are not authorized workarounds. Enrollment and a controller-to-executor receipt remain external gates.

The dated machine-readable snapshot is [readiness.json](../scripts/autopilot/readiness.json). At 2026-11-25T16:08:45Z GitHub reported a major partial outage, and API/UI writes returned errors. Do not repeatedly retry writes during that outage. Read-only metadata and local tests can still be used. These observations are a dated handoff, not a live status monitor.

## Boundaries

EVE owns planning and dispatch. The private GitHub project is the work ledger. This executor accepts one already-authorized mission and produces one Cloud submission receipt. It never schedules another task, applies a Cloud diff to the owner checkout, pushes, merges, deploys, adds a factory label, changes provider permissions, or weakens Codex policy. The maximum Cloud attempt count is one. No API-key fallback is implemented.

The default submission command is a plan. Actual dispatch requires all of the following: an external owner-attested environment binding for the exact work repository, an independently reviewed executor commit, a clean executor directory at that pinned commit, Codex 0.167.0 with ChatGPT authentication, GitHub actor xps-admin, the unchanged target base revision, an open private ledger issue in Ready, an unused mission identity, no outstanding lease and explicit `--execute`.

The script uses only the installed supported Cloud commands: `exec`, `list`, `status` and `diff`. The Windows bridge passes a JSON argument array to the installed PowerShell shim and has a strict command allowlist. It does not use expression evaluation or execution-policy overrides. Owner GitHub/provider tokens are removed from the Codex child environment; the CLI continues to use its existing supported ChatGPT authentication.

Cloud execution uses the account's Codex entitlement and applicable usage limits. This lane has not been proven free. Beam's free-model guard does not govern Codex Cloud billing or entitlement. A mission deadline blocks late submission and flags overdue work, but the supported interface inspected here has no cancellation command. It does not automatically cancel a remote task after submission.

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

Status option IDs are Backlog `0a091cd4`, Ready `a116692e`, In progress `65461d0f`, Review `54416246`, Blocked `b4a89ae3` and Done `ad44337a`. The Kanban view is grouped by Status. No issue was labeled factory, and no Ready transition or live Codex task was performed as part of this setup.

The executor reads the item back and verifies its project, private source repository and issue number before accepting or updating it. Board writes change only Status and Evidence and must pass readback. Partial or uncertain writes are reported as blocked; there is no blind retry. A task receipt alone can establish In progress, never Done. Review requires the actual bound pull request and successful required checks on its head revision. Done additionally requires the PR to be merged and an approved review of that exact head by a configured Guardian distinct from the PR author. Missing, truncated, stale, failed or ambiguous evidence blocks Done.

The target review contract requires the `Factory validation` check. The private source repository has three separate release jobs: `Factory validation`, `Chat policy` and `Owner executor contracts`. The unsuffixed work target must have its own observed passing `Factory validation` check and protected merge rules before a canary can satisfy the target contract. Source-only chat and executor checks are not required on target code that does not contain those components. Merely shipping the source workflow does not configure target protection.

## Offline smoke and read-only diagnostics

From the repository root, with Node 24 and installed dependencies:

```powershell
node --test scripts/autopilot/contract.test.ts
node --test deploy/librechat/policy.test.cjs
node scripts/autopilot/worker.ts doctor
```

The contract smoke is offline and submits no work. Doctor checks the installed version, ChatGPT login status and supported task listing without exposing credentials or task bodies. It exits 2 with `dispatchReady: false` because doctor does not certify environment enrollment. A successful login or task listing is not a successful execution test.

The CI workflow is read-only at the GitHub token boundary, uses immutable action revisions and does not receive provider secrets. It runs `pnpm validate` with `FACTORY_REQUIRE_CLI_TESTS=1`, the chat policy tests and these executor contracts. It does not use `pull_request_target`, merge or deployment steps.

## Resume one canary after enrollment

First use a permitted official Codex surface to verify the existing environment is connected to xps-admin/eve-software-factory-template. Do not invent an environment ID. Record its observed official URL, verification time and the reviewed executor commit. Store the binding and state directory outside every repository checkout in an owner-only directory. Windows file mode bits do not establish a private ACL; the operator must use a directory already restricted to the owner. Do not check bindings or private receipts into Git.

A binding has this exact shape; placeholders deliberately fail validation:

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

A mission has this shape:

```json
{
  "schemaVersion": 1,
  "missionId": "eve-canary-unique-id",
  "repository": "xps-admin/eve-software-factory-template",
  "ledgerIssue": 4,
  "projectItemId": "PVTI_lAHOEDwFpM4BtMwCzhL1oI4",
  "baseBranch": "main",
  "baseSha": "<observed-full-target-main-commit>",
  "objective": "<one bounded authorized objective safe to disclose to the work environment>",
  "acceptance": ["<specific observable check>"],
  "deadline": "<future-UTC-ISO-time-within-24-hours>"
}
```

The source ledger is private and the work target is public. Only put authorized, target-safe task content in the mission. Do not copy private issue bodies, account secrets, client records or internal reports into public PRs or the Cloud prompt. The binding expires for new submission after seven days; changed executor versions or commits require fresh review.

Once the owner has authorized the canary, its ledger item is Open/Ready and all missing gates are resolved, run the plan first:

```powershell
$ownerState = 'C:\_Strategic_Minds_AI_OS\EVE_OWNER_STATE'
node scripts/autopilot/worker.ts submit --binding "$ownerState\binding.json" --mission "$ownerState\mission.json" --state "$ownerState\receipts"
```

Only after a successful, reviewable plan and the canary authorization, invoke that same command with `--execute`. No command in this document has been executed as a live task.

The worker writes an exclusive lease and durable submission intent before calling Codex. Repeating a confirmed mission returns the existing receipt without submitting again. Reusing an ID with changed input fails. Timeout, parser failure, crash or an unknown submission outcome leaves the lease in place and blocks a second task. Inspect the official task list and reconcile that receipt before making any new submission; never delete uncertain state to force a retry.

Use the confirmed mission's receipt for read-only observation:

```powershell
node scripts/autopilot/worker.ts status --binding "$ownerState\binding.json" --mission "$ownerState\mission.json" --state "$ownerState\receipts"
node scripts/autopilot/worker.ts diff --binding "$ownerState\binding.json" --mission "$ownerState\mission.json" --state "$ownerState\receipts"
node scripts/autopilot/sync.ts --binding "$ownerState\binding.json" --mission "$ownerState\mission.json" --state "$ownerState\receipts"
```

Status output is stored as an opaque observation; undocumented status strings are not interpreted as success. The diff is stored and hashed in the private state directory and is never automatically executed or applied. Use a credential-isolated review environment to inspect and test it before the approved publisher creates a draft PR. Include the exact `EVE-MISSION:<id>` and `Ledger: <issue-url>` lines from the PR template without adding private issue text.

Pass `--pr <number>` to sync to calculate the state from actual GitHub evidence. Sync defaults to a plan; `--write` permits the scoped board update after verification. It does not close issues or release the active lease. The owner reconciles terminal remote work and explicitly retires the lease after review. Automatic lease release, continuous dispatch and PR publication are intentionally not implemented until the controller receipt and cancellation/recovery contracts are verified.

## Recovery and remaining gates

The code is safe to ship disabled. Production operation still requires the verified existing Codex environment, a reviewed binding, a controller dispatch/receipt integration, target CI/protection, the remaining GitHub provider setup after the outage and one independently observed canary. These are unfinished gates, not claims of completed autopilot.

Rollback of these disabled files is the normal source revision rollback. No tokens were minted, accounts reconfigured, scheduled workers added or remote Cloud tasks started by this implementation.

Supported-command reference: https://learn.chatgpt.com/docs/developer-commands#codex-cloud . Provider incident reference: https://www.githubstatus.com/api/v2/status.json . Installed 0.167.0 help is the authority for the exact flags used here.
