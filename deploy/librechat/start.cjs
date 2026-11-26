"use strict";
const { spawn } = require("node:child_process");
const { createServer } = require("./gateway-guard.cjs");
const { installMobileCompatibility } = require("./mobile-compat.cjs");
const {
  installBeamReasoningCompatibility,
} = require("./beam-reasoning-compat.cjs");
process.env.NODE_ENV = "production";
process.env.CONFIG_PATH ||= "/app/eve/librechat.yaml";
const children = new Set();
let stopping = false;
let guard;

function child(file) {
  const processChild = spawn(process.execPath, [file], {
    cwd: "/app",
    env: process.env,
    stdio: "inherit",
  });
  children.add(processChild);
  processChild.on("exit", () => children.delete(processChild));
  processChild.on("error", () => {
    console.error("EVE application process failed to start.");
    stop(1);
  });
  return processChild;
}
function stop(code = 0) {
  if (stopping) {
    return;
  }
  stopping = true;
  process.exitCode = code;
  guard?.close();
  for (const processChild of children) {
    processChild.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 5000).unref();
}
process.on("SIGTERM", () => stop());
process.on("SIGINT", () => stop());

function start() {
  try {
    const compatibility = installBeamReasoningCompatibility();
    console.log(
      `EVE Beam reasoning compatibility verified: ${compatibility.version} ${compatibility.sha256}`
    );
  } catch {
    console.error(
      "EVE native reasoning compatibility failed. Application remains stopped."
    );
    process.exitCode = 1;
    return;
  }
  try {
    const mobile = installMobileCompatibility();
    console.log(
      `EVE mobile compatibility verified: ${mobile.version} ${mobile.sha256["index.html"]}`
    );
  } catch {
    console.error(
      "EVE mobile compatibility failed. Application remains stopped."
    );
    process.exitCode = 1;
    return;
  }
  const bootstrap = child("/app/eve/bootstrap-owner.cjs");
  bootstrap.on("exit", (code) => {
    if (stopping) {
      return;
    }
    if (code !== 0) {
      stop(1);
      return;
    }
    // Registration uses native startup services. No public listener exists until
    // ownership, ACLs and all eight Foreman relationships have passed read-back.
    const registry = child("/app/eve/register-agents.cjs");
    registry.on("exit", (registryCode) => {
      if (stopping) {
        return;
      }
      if (registryCode !== 0) {
        console.error(
          "EVE agent registry failed. Application remains stopped."
        );
        stop(1);
        return;
      }
      guard = createServer();
      guard.on("error", () => {
        console.error("EVE model guard failed to start.");
        stop(1);
      });
      guard.listen(3081, "127.0.0.1", () => {
        if (stopping) {
          return;
        }
        console.log("EVE free-model guard listening on loopback.");
        const backend = child("/app/api/server/index.js");
        backend.on("exit", (backendCode) => stop(backendCode || 1));
      });
    });
  });
}
start();
