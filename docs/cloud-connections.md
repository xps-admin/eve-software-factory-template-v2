# Native Vercel and Tavus connections

These optional connections add provider reads to Foreman's existing root agent. They use the installed Eve 1.2.0 connection API and `@vercel/connect/eve` 2.9.3. They do not add a scheduler, worker, queue, chat system, or deployment controller.

## Existing connector setup

The following connector metadata and project attachments were read back on November 25, 2026. Both are attached to Foreman v2 (`prj_KSNry8rDfbkU30OOA5XEWtbb20Kw`) in development, preview, and production. Their triggers are disabled. Attachment is not a provider grant or a successful tool call.

| Connection | Connector UID | Native MCP endpoint | Supported subject used here |
| --- | --- | --- | --- |
| Vercel | `vercel/eve-factory-vercel` | `https://mcp.vercel.com` | App |
| Tavus | `tavus/eve-factory-tavus` | `https://mcp.tavus.io/mcp` | User |

Vercel's metadata supports app subjects and client credentials, but a project-bound Connect token attempt returned `third_party_error` / `OAuth token request failed`. Its app grant has not been verified. Tavus's native connector supports user subjects only. No authenticated native tool catalog or account read was verified for either connector during this source change.

Reuse these connectors; do not create another connector or copy credentials from ChatGPT's separate account connections. The broker resolves tokens at call time. This code does not accept provider API keys, expose tokens to the model, provision connectors, or mint a user identity.

## Configuration and activation

Configure the following non-secret values on the existing Foreman project:

| Variable | Value |
| --- | --- |
| `VERCEL_CONNECTOR` | `vercel/eve-factory-vercel` |
| `VERCEL_MCP_READ_TOOLS` | Comma-separated exact bare names of reviewed read operations from the authenticated native Vercel catalog |
| `TAVUS_CONNECTOR` | `tavus/eve-factory-tavus` |
| `TAVUS_MCP_READ_TOOLS` | Comma-separated exact bare names of reviewed read operations from the authenticated native Tavus catalog |

The tool lists are deliberately not populated with guessed names or tool names from a different ChatGPT connector. An unset connector or an empty read-tool list leaves that connection absent from the session. Adding a connector UID alone does not activate provider execution.

Each list accepts at most 64 exact names, each at most 128 characters. Wildcards, blank entries, URLs, and invalid characters fail configuration. Repeated names collapse to one. The list is operator configuration, not a policy that can infer a tool's effects from its name: review the native schema and provider behavior before adding an operation. Do not put a write operation into a read-tool list.

Once configured, the selected reads run without an additional approval prompt. Every call still requires the broker's real provider grant. Additional reversible operations can be added in a later, explicitly scoped capability change after their native schema and grant are verified; there is no blanket approval rule on this connection.

Connection names are `vercel` and `tavus`; Eve qualifies their tool names as `vercel__<tool>` and `tavus__<tool>`. The allowlists use the bare remote names without those connection prefixes.

## Principal requirements

Vercel uses `connect({ connector, principalType: "app" })`. This is supported by its connector metadata and can serve unattended work only after a project-bound app grant succeeds. Metadata alone cannot establish that success.

Tavus uses `connect({ connector, principalType: "user" })`. Its connection appears only when Eve's current session principal has `principalType: "user"`. Eve then uses that user's brokered grant and native consent flow.

The HTTP intake channel constructs an unattended service principal. Same-project runtime authentication is also not a user principal. Therefore a Tavus user grant cannot be used by an intake ticket with the current channel. Supplying `requester` in ticket JSON, granting an approval, or changing a display name does not turn that service principal into a user.

For attended Tavus use, an authorized channel must already authenticate the real user and preserve that identity through the session. This change does not alter intake or route authentication. Do not change Tavus to app auth or manufacture a user principal to bypass the limitation.

## Bounded readiness checks

Run the offline configuration check from this checkout:

```sh
node scripts/check-cloud-connections.ts
```

The check examines exactly two provider configurations, makes zero network requests, obtains no tokens, and starts no model session. It reports `not-configured`, `missing-connector`, `awaiting-read-catalog`, or `configured`. Invalid configuration exits nonzero with a redacted error. Authorization and execution always remain `not-tested`; this command cannot certify a connection.

After the existing broker setup is repaired, use this bounded live acceptance sequence through an authorized project runtime:

1. Resolve one brokered credential with the supported subject: the Vercel project app, or the real attended Tavus user. Record the connector, project, subject type, timestamp, and success/error code only. Never record the token.
2. Read the native authenticated MCP tool catalog once. Confirm exact tool names, schemas, and read semantics. This is metadata discovery, not permission to run every published operation.
3. Put only the reviewed read names into the corresponding configuration, then invoke one low-impact account read through the native Eve connection in the same authorized scope. Record the tool name, sanitized account identity, timestamp, revision, and provider receipt.
4. Stop on a missing grant, wrong subject, 401/403, or an unknown required field. Report that exact missing requirement; do not rotate credentials, widen scopes, add a fallback provider, or retry indefinitely.

Allow at most one repair and one repeated read check after a diagnosed configuration fix. No build, deployment, persona creation, conversation start, outbound message, or paid generation belongs in a readiness check.

The account read proves that operation for the tested subject and revision. It does not establish permissions for writes or other accounts. Keep configured, authenticated, executed, and independently verified states separate.

## Validation and rollback

The deterministic tests in `tests/connections/cloud.test.ts` verify optional setup, exact tool filters, rejection of broad filters, fixed endpoints, app/user separation, and that constructing a connection makes no network request. Run the repository's `pnpm validate` and `pnpm build` before release. A passing local build does not satisfy the live broker and account-read checks above.

To deactivate either optional connection, remove its read-tool configuration or connector UID and redeploy the existing factory. Existing GitHub, Linear, intake, model policy, and chat configuration remain independent. No provider credential needs to be copied or deleted for this source rollback.
