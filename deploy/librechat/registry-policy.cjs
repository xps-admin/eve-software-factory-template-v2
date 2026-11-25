"use strict";

function exactValues(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    new Set(actual).size === actual.length &&
    expected.every((value) => actual.includes(value))
  );
}

function verifyAgent(agent, definition, delimiter) {
  const required = definition.tools.map(
    (name) => `${name}${delimiter}eve_factory`
  );
  if (!exactValues(agent.tools, required)) {
    throw new Error("AGENT_TOOL_REGISTRATION_FAILED");
  }
  if (
    agent.model !== "reflection/beam-free" ||
    agent.provider !== "Vercel Free"
  ) {
    throw new Error("AGENT_PROVIDER_MISMATCH");
  }
}

function verifyTeam(subagents, expectedIds) {
  if (
    subagents?.enabled !== true ||
    subagents.allowSelf !== false ||
    subagents.shareFiles !== false ||
    !exactValues(subagents.agent_ids, expectedIds)
  ) {
    throw new Error("FOREMAN_TEAM_REGISTRATION_FAILED");
  }
}

module.exports = { verifyAgent, verifyTeam };
