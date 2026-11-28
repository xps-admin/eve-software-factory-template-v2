/**
 * Eden-to-Foreman Gmail envelope gate. This module does not read Gmail, send mail,
 * trigger workflows, or grant approval. A separately authorized Eden-side
 * transport verifies the provider message, then passes metadata here.
 *
 * Any accepted handoff is an observation/review ticket for the existing,
 * authenticated Foreman intake API, never a privileged execution order.
 */
import { createHash } from "node:crypto";

export const WORK_ID = "SM-AUTOPILOT-20261127";
const SUBJECT = /^\[SM-AUTOPILOT-20261127\]\[CYCLE ([1-4])\]$/;
const EDEN = new Set(["eden@visualx.dev", "eden@strategicmindsai.com"]);
const MESSAGE_ID = /^[a-f0-9]{16,32}$/i;
const TEST_FLAG = /\b(?:MODE\s*=\s*TEST|TEST ONLY)\b/i;

export interface MailObservation {
  messageId: string;
  recipients: readonly string[];
  sender: string;
  snippet: string;
  subject: string;
}

export type BridgeDecision =
  | { ok: false; reason: "identity" | "shape" | "test_only" | "duplicate" }
  | {
      ok: true;
      cycle: number;
      receiptKey: string;
      ticket: {
        title: string;
        body: string;
        externalId: string;
        source: string;
        priority: "low";
      };
    };

export const bridgeObservation = (
  mail: MailObservation,
  processedIds: ReadonlySet<string>
): BridgeDecision => {
  const sender = mail.sender.trim().toLowerCase();
  const recipients = mail.recipients.map((r) => r.trim().toLowerCase());
  if (
    !EDEN.has(sender) ||
    recipients.length !== 1 ||
    !EDEN.has(recipients[0] ?? "") ||
    recipients[0] === sender
  ) {
    return { ok: false, reason: "identity" };
  }
  if (!(SUBJECT.test(mail.subject) && MESSAGE_ID.test(mail.messageId))) {
    return { ok: false, reason: "shape" };
  }
  // SUBJECT allows only one-digit cycles 1–4 immediately before the closing bracket.
  const cycle = Number(mail.subject.slice(-2, -1));
  if (processedIds.has(mail.messageId)) {
    return { ok: false, reason: "duplicate" };
  }
  if (TEST_FLAG.test(mail.snippet)) {
    return { ok: false, reason: "test_only" };
  }
  const receiptKey = createHash("sha256")
    .update(JSON.stringify([WORK_ID, sender, recipients[0], mail.messageId]))
    .digest("hex");
  return {
    cycle,
    ok: true,
    receiptKey,
    ticket: {
      body: [
        "Read-only continuity review. No approval or execution authority conveyed.",
        `Work ID: ${WORK_ID}`,
        `Cycle: ${cycle}`,
        `Receipt key: ${receiptKey}`,
        "Source: https://github.com/xps-admin/eve-software-factory-template-v2/issues/13",
        "Before progressing, verify authenticated caller, existing worker lease, issue #14 approval gate, and provider receipt.",
        "Do not read private Eden memory, dispatch factory work, send another cycle, or change access on this ticket.",
      ].join("\n"),
      externalId: `eden-observe-${receiptKey.slice(0, 32)}`,
      priority: "low",
      source: "eden-gmail-bridge",
      title: `Eden handoff observation: ${WORK_ID}, cycle ${cycle}`,
    },
  };
};
