import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fixture } from "./completion-fixtures.js";

describe("canonical mission legacy sync isolation", () => {
  it("rejects before any state, Git, provider or board operation", () => {
    const item = fixture();
    try {
      const binding = join(item.context.state, "binding.json");
      const mission = join(item.context.state, "mission.json");
      writeFileSync(binding, JSON.stringify(item.context.binding));
      writeFileSync(mission, JSON.stringify(item.context.mission));
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("../../scripts/autopilot/sync.ts", import.meta.url)
          ),
          "--binding",
          binding,
          "--mission",
          mission,
          "--state",
          join(item.context.state, "deliberately-absent"),
          "--write",
        ],
        { encoding: "utf8", shell: false, timeout: 10_000 }
      );
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr)).toEqual({
        error: "CANONICAL_MISSION_REQUIRES_COMPLETION_SETTLEMENT",
        ok: false,
      });
    } finally {
      item.dispose();
    }
  });
});
