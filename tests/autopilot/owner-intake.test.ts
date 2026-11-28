import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boundOwnerIssue,
  ownerExecutionSchema,
  ownerRequestMatchesCaller,
  ownerTicketBlocker,
  stampOwnerExecution,
} from "../../agent/lib/autopilot/owner-intake.js";
import { selectOwnerLane } from "../../agent/lib/autopilot/owner-steps.js";
import {
  executionTicketId,
  ticketAddress,
  ticketIdFor,
  ticketSchema,
} from "../../agent/lib/intake/ticket.js";
import {
  autonomousForTicket,
  intakeIssueNumber,
  stampIssueIntake,
} from "../../agent/lib/trust.js";
import { DESKTOP_CONNECTOR } from "../../scripts/autopilot/desktop-contract.js";

const require = createRequire(import.meta.url);
const bridge = require("../../deploy/librechat/mcp-bridge.cjs");
const execution = { backend: "owner-codex" as const, issueNumber: 21 };
const ticket = {
  body: "Use the existing authorized issue.",
  externalId: "same-key",
  title: "Owner Codex request",
};
afterEach(() => vi.unstubAllEnvs());
describe("explicit Codex intake selection", () => {
  it.each([
    { backend: "beam", issueNumber: 21 },
    { ...execution, command: "whoami" },
    { ...execution, issueNumber: -1 },
    { ...execution, issueNumber: 2_147_483_648 },
  ])("rejects unsupported routing %j", (value) => {
    expect(ownerExecutionSchema.safeParse(value).success).toBe(false);
    expect(
      ticketSchema.safeParse({ ...ticket, execution: value }).success
    ).toBe(false);
  });
  it("isolates explicit owner execution from a prior native ticket with the same caller/key", () => {
    const owner = ticketSchema.parse({ ...ticket, execution });
    const nativeId = executionTicketId("intake:shared-token", ticket);
    const ownerId = executionTicketId("intake:shared-token", owner);
    expect(nativeId).toBe(
      ticketIdFor("intake:shared-token", ticket.externalId)
    );
    expect(ownerId).not.toBe(nativeId);
    expect(executionTicketId("intake:shared-token", owner)).toBe(ownerId);
    expect(
      executionTicketId("intake:shared-token", {
        ...owner,
        execution: { ...execution, issueNumber: 22 },
      })
    ).not.toBe(ownerId);
    expect(ticketAddress(ownerId, "another-caller")).not.toBe(
      ticketAddress(ownerId, "intake:shared-token")
    );
  });
  it("rejects disabled/wrong backend before an explicit owner ticket can create a session", () => {
    expect(ownerTicketBlocker(execution, {})).toBe(
      "OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED"
    );
    expect(
      ownerTicketBlocker(execution, {
        FACTORY_IMPLEMENTER_BACKEND: "owner-codex",
      })
    ).toBe("OWNER_EXECUTOR_DISABLED");
    expect(ownerTicketBlocker(undefined, {})).toBeNull();
  });
  it("stamps routing without changing identity, trust or thread permissions", () => {
    const original = autonomousForTicket("a".repeat(32), "intake:shared-token");
    const auth = stampOwnerExecution(original, execution);
    expect(auth.principalId).toBe(original.principalId);
    expect(auth.principalType).toBe(original.principalType);
    expect(auth.attributes.intakeTicket).toBe(original.attributes.intakeTicket);
    expect(intakeIssueNumber(auth)).toBeNull();
    expect(boundOwnerIssue(auth)).toBe(21);
    expect(
      ownerRequestMatchesCaller({ issueNumber: 22, operation: "enroll" }, auth)
    ).toBe(false);
    expect(
      ownerRequestMatchesCaller(
        { missionId: "eve-issue-22-1234567890abcdef", operation: "submit" },
        auth
      )
    ).toBe(false);
    expect(
      ownerRequestMatchesCaller(
        { missionId: "eve-issue-21-1234567890abcdef", operation: "submit" },
        auth
      )
    ).toBe(true);
  });
  it("preserves native Beam routing for ordinary signed GitHub issue intake", async () => {
    const auth = stampIssueIntake(
      {
        attributes: {},
        authenticator: "github",
        principalId: "fixture-owner",
        principalType: "user",
      },
      21
    );
    vi.stubEnv("FACTORY_IMPLEMENTER_BACKEND", "beam");
    expect(await selectOwnerLane(undefined, undefined, auth)).toBeNull();
    expect(await selectOwnerLane(undefined, 21, auth)).toMatchObject({
      blocked: { code: "OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED" },
    });
    vi.stubEnv("FACTORY_IMPLEMENTER_BACKEND", "owner-codex");
    vi.stubEnv("FACTORY_OWNER_CODEX_ENABLED", "1");
    vi.stubEnv("DESKTOP_COMMANDER_CONNECTOR", DESKTOP_CONNECTOR);
    vi.stubEnv("FACTORY_OWNER_CODEX_REVISION", "e".repeat(40));
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    expect(await selectOwnerLane(undefined, undefined, auth)).toMatchObject({
      issueNumber: 21,
    });
  });
  it("enforces the server-bound issue even when model arguments omit or contradict it", async () => {
    const auth = stampOwnerExecution(
      autonomousForTicket("a".repeat(32), "intake:shared-token"),
      execution
    );
    vi.stubEnv("FACTORY_IMPLEMENTER_BACKEND", "owner-codex");
    vi.stubEnv("FACTORY_OWNER_CODEX_ENABLED", "1");
    vi.stubEnv("DESKTOP_COMMANDER_CONNECTOR", DESKTOP_CONNECTOR);
    vi.stubEnv("FACTORY_OWNER_CODEX_REVISION", "e".repeat(40));
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    expect(await selectOwnerLane(undefined, undefined, auth)).toMatchObject({
      issueNumber: 21,
      revision: "e".repeat(40),
    });
    expect(await selectOwnerLane(undefined, 22, auth)).toMatchObject({
      blocked: { code: "OWNER_ISSUE_BINDING_MISMATCH" },
    });
    vi.stubEnv("FACTORY_IMPLEMENTER_BACKEND", "beam");
    expect(await selectOwnerLane(undefined, undefined, auth)).toMatchObject({
      blocked: { code: "OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED" },
    });
  });
  it("forwards the closed execution field through the existing authenticated chat tool", async () => {
    const fetcher = vi.fn(
      async (_url: URL, _init: RequestInit) =>
        new Response(JSON.stringify({ ok: true, ticketId: "a".repeat(32) }), {
          status: 202,
        })
    );
    const env = {
      EVE_ALLOWED_CHAT_EMAIL: "owner@example.invalid",
      EVE_BASE_URL: "https://factory.example.invalid",
      EVE_CHAT_USER_EMAIL: "owner@example.invalid",
      EVE_CHAT_USER_ID: "owner-id",
      FACTORY_INTAKE_TOKEN: "x".repeat(40),
    };
    await bridge.callTool(
      "eve_submit_ticket",
      {
        body: ticket.body,
        execution,
        requestKey: "request-key",
        title: ticket.title,
      },
      env,
      fetcher
    );
    const body = JSON.parse(String(fetcher.mock.calls[0][1].body));
    expect(body.execution).toEqual(execution);
    expect(fetcher.mock.calls[0][0].pathname).toBe("/intake/v1/tickets");
    await expect(
      bridge.callTool(
        "eve_submit_ticket",
        {
          body: ticket.body,
          execution: { ...execution, command: "whoami" },
          requestKey: "request-key",
          title: ticket.title,
        },
        env,
        fetcher
      )
    ).rejects.toThrow("INVALID_OWNER_EXECUTION");
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
