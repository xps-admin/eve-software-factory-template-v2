"use strict";
const { spawn } = require("node:child_process");
const { createServer } = require("./gateway-guard.cjs");
process.env.NODE_ENV = "production";
process.env.CONFIG_PATH ||= "/app/eve/librechat.yaml";
const children = new Set();
let stopping = false;

function child(file) {
  const processChild = spawn(process.execPath, [file], {
    cwd: "/app",
    env: process.env,
    stdio: "inherit",
  });
  children.add(processChild);
  processChild.on("exit", () => children.delete(processChild));
  return processChild;
}
function stop(code = 0) {
  if (stopping) {
    return;
  }
  stopping = true;
  for (const processChild of children) {
    processChild.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 5000).unref();
}
process.on("SIGTERM", () => stop());
process.on("SIGINT", () => stop());

const bootstrap = child("/app/eve/bootstrap-owner.cjs");
bootstrap.on("exit", (code) => {
  if (code !== 0) {
    return process.exit(code || 1);
  }
  const guard = createServer();
  guard.on("error", () => {
    console.error("EVE model guard failed to start.");
    stop(1);
  });
  guard.listen(3081, "127.0.0.1", () => {
    console.log("EVE free-model guard listening on loopback.");
    const backend = child("/app/api/server/index.js");
    backend.on("exit", (backendCode) => {
      guard.close();
      stop(backendCode || 1);
    });
    const registry = child("/app/eve/register-agents.cjs");
    registry.on("exit", (registryCode) => {
      if (registryCode !== 0) {
        console.error("EVE agent registry failed. Stopping the application.");
        guard.close();
        stop(1);
      }
    });
  });
});
