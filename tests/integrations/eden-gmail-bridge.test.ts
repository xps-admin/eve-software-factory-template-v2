import { describe, expect, it } from "vitest";
import { bridgeObservation } from "../../agent/lib/integrations/eden-gmail-bridge.js";

const message = {
  messageId: "1a21c957e733dbbe",
  recipients: ["eden@visualx.dev"],
  sender: "eden@strategicmindsai.com",
  snippet: "Continue read-only checkpoint reconciliation.",
  subject: "[SM-AUTOPILOT-20261127][CYCLE 1]",
} as const;

describe("Eden Gmail bridge fail-closed admission", () => {
  it("emits a read-only ticket with stable provider-message idempotency", () => {
    const first = bridgeObservation(message, new Set());
    const second = bridgeObservation(message, new Set());
    expect(first.ok).toBe(true);
    expect(first).toEqual(second);
    if (first.ok) {
      expect(first.cycle).toBe(1);
      expect(first.ticket.externalId).toMatch(/^eden-observe-[a-f0-9]{32}$/);
      expect(first.ticket.body).toContain("No approval or execution authority");
    }
  });

  it("rejects duplicates", () => {
    expect(bridgeObservation(message, new Set([message.messageId]))).toEqual({
      ok: false,
      reason: "duplicate",
    });
  });

  it("rejects test-only canaries without creating tickets", () => {
    expect(
      bridgeObservation(
        { ...message, snippet: "MODE=TEST. No action." },
        new Set()
      )
    ).toEqual({
      ok: false,
      reason: "test_only",
    });
  });

  it("rejects spoofing and third-party recipients", () => {
    expect(
      bridgeObservation(
        { ...message, sender: "attacker@example.org" },
        new Set()
      )
    ).toEqual({
      ok: false,
      reason: "identity",
    });
    expect(
      bridgeObservation(
        { ...message, recipients: ["outside@example.org"] },
        new Set()
      )
    ).toEqual({
      ok: false,
      reason: "identity",
    });
  });

  it("rejects bad subject, unbounded cycles and malformed message IDs", () => {
    expect(
      bridgeObservation(
        { ...message, subject: "[SM-AUTOPILOT-20261127][CYCLE 5]" },
        new Set()
      )
    ).toEqual({
      ok: false,
      reason: "shape",
    });
    expect(
      bridgeObservation({ ...message, messageId: "fake" }, new Set())
    ).toEqual({
      ok: false,
      reason: "shape",
    });
  });
});
