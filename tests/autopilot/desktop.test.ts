import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callOwnerExecutor,
  ownerCallerAllowed,
  ownerExecutorPolicy,
  routeOwnerImplementer,
} from "../../agent/lib/autopilot/owner.js";
import runImplementer from "../../agent/tools/run_implementer.js";
import {
  type OwnerControllerDependencies,
  ownerWorkerInvocation,
  runOwnerController,
} from "../../scripts/autopilot/controller.js";
import {
  dispatchOwnerCommand,
  type OwnerDesktopClient,
} from "../../scripts/autopilot/desktop-client.js";
import {
  DESKTOP_CONNECTOR,
  OWNER_CHECKOUT,
  OWNER_DEVICE_ID,
  OWNER_NODE,
  type OwnerInternalRequest,
  type OwnerRequest,
  type OwnerResult,
  ownerCommand,
  ownerConfiguration,
  ownerDeviceOnline,
  ownerProcessId,
  ownerReceipt,
  ownerRequestSchema,
  RESULT_MARKER,
} from "../../scripts/autopilot/desktop-contract.js";
import { approvalContext, CALLERS, outcome } from "../helpers.js";

const environment = {
  DESKTOP_COMMANDER_CONNECTOR: DESKTOP_CONNECTOR,
  FACTORY_OWNER_CODEX_ENABLED: "1",
};
const missionId = "eve-canary-approved";
const online =
  "Desktop Commander devices\n\n1. JARVIS-COMMAND\n" +
  "   Status: Online\n   ID: " +
  OWNER_DEVICE_ID +
  "\n   Last seen: 3m ago\n   App version: 0.3.4\n";
const textResult = (text: string) => ({
  content: [{ text, type: "text" }],
});
const request: OwnerRequest = { missionId, operation: "submit" };
const receipt: OwnerResult = {
  missionId,
  operation: "submit",
  schemaVersion: 1,
  status: "observed",
  summary: {
    missionId,
    phase: "submitted",
    requestHash: "a".repeat(64),
    taskUrl: "https://chatgpt.com/codex/tasks/task_12345678",
  },
};
const enrolledMission = {
  missionId,
  projectItemId: "PVTI_lAHOEDwFpM4BtMwCzhL1oI4",
  requestHash: "a".repeat(64),
};
const marked = (value: unknown) => RESULT_MARKER + JSON.stringify(value);

const fakeDesktop = (
  handler: OwnerDesktopClient["call"] = () =>
    Promise.resolve(textResult(online))
) => {
  const client = {
    call: vi.fn(handler),
    close: vi.fn(() => Promise.resolve()),
  };
  const connect = vi.fn(() => Promise.resolve(client));
  return { client, connect };
};

const controllerDependencies = (
  overrides: Partial<OwnerControllerDependencies> = {}
): OwnerControllerDependencies => ({
  assertCheckout: vi.fn(),
  assertEnrolledMission: vi.fn((input: OwnerInternalRequest) =>
    input.operation === "doctor" ? null : enrolledMission
  ),
  platform: "win32",
  run: vi.fn(() => ({
    status: 0,
    stderr: "",
    stdout: JSON.stringify(receipt.summary),
  })),
  ...overrides,
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("owner command boundary", () => {
  it.each([
    { command: "whoami", operation: "exec" },
    { command: "whoami", operation: "doctor" },
    { deviceId: "another-device", operation: "doctor" },
    { operation: "doctor", subject: "someone-else" },
    { cwd: "C:\\other", operation: "doctor" },
    { env: { OPENAI_API_KEY: "not-a-key" }, operation: "doctor" },
    { operation: "doctor", prompt: "arbitrary objective" },
    { missionId: "x'; whoami; '", operation: "submit" },
    { missionId: "../mission", operation: "submit" },
    { missionId: "approved\nwhoami", operation: "submit" },
    { missionId: "eve-canary-Ａ", operation: "submit" },
    { execute: false, missionId: "eve-canary", operation: "submit" },
    { missionId, operation: "sync", pullRequest: -1 },
    { missionId, operation: "sync", pullRequest: "1;whoami" },
    { missionId, operation: "sync", pullRequest: 2_147_483_648 },
  ])("rejects authority or command selection: %j", (input) => {
    expect(ownerRequestSchema.safeParse(input).success).toBe(false);
    expect(() => ownerCommand(input)).toThrow();
  });

  it("uses only the pinned local controller and known node executable", () => {
    const command = ownerCommand({
      missionId,
      operation: "sync",
      pullRequest: 17,
    });
    expect(command).toContain(`'${OWNER_NODE}'`);
    expect(command).toContain(`'${OWNER_CHECKOUT}'`);
    expect(command).toContain("\\scripts\\autopilot\\controller.ts'");
    expect(command).toContain("'--operation' 'sync'");
    expect(command).toContain("'--pr' '17'");
    expect(command).not.toContain("codex exec");
    expect(command).not.toContain("ExecutionPolicy");
    expect(command).not.toContain("Invoke-Expression");
  });

  it("retains the worker plan/execute distinction and never applies a Cloud diff", () => {
    expect(
      ownerWorkerInvocation({ missionId, operation: "plan" }).args
    ).not.toContain("--execute");
    expect(
      ownerWorkerInvocation(request).args.filter((arg) => arg === "--execute")
    ).toHaveLength(1);
    expect(ownerWorkerInvocation({ missionId, operation: "diff" }).script).toBe(
      "worker.ts"
    );
    expect(
      ownerWorkerInvocation({ missionId, operation: "diff" }).args[0]
    ).toBe("diff");
    expect(
      ownerWorkerInvocation({ missionId, operation: "sync", pullRequest: 17 })
    ).toMatchObject({ script: "sync.ts" });
  });
});

describe("disabled and caller gates", () => {
  it.each([
    {},
    { FACTORY_OWNER_CODEX_ENABLED: "0" },
    { FACTORY_OWNER_CODEX_ENABLED: "true" },
    { FACTORY_OWNER_CODEX_ENABLED: "1" },
    { ...environment, DESKTOP_COMMANDER_CONNECTOR: "oauth/other-owner" },
  ])(
    "performs no network call without exact activation and connector: %j",
    async (env) => {
      const fake = fakeDesktop();
      const result = await dispatchOwnerCommand(request, {
        connect: fake.connect,
        environment: env,
      });
      expect(result.status).toBe("blocked");
      expect(fake.connect).not.toHaveBeenCalled();
    }
  );

  it.each(["anonymous", "summary", "untrusted", "schedule"] as const)(
    "denies %s before desktop I/O",
    async (caller) => {
      const fake = fakeDesktop();
      const auth = CALLERS[caller];
      expect(ownerCallerAllowed(auth)).toBe(false);
      expect(outcome(ownerExecutorPolicy(approvalContext(auth, request)))).toBe(
        "denied"
      );
      expect(
        await callOwnerExecutor(request, auth, {
          connect: fake.connect,
          environment,
        })
      ).toMatchObject({
        code: "OWNER_EXECUTOR_CALLER_DENIED",
        status: "blocked",
      });
      expect(fake.connect).not.toHaveBeenCalled();
    }
  );

  it.each(["trusted", "autonomous", "ticket"] as const)(
    "recognizes channel-stamped %s without weakening mission gates",
    (caller) => {
      expect(ownerCallerAllowed(CALLERS[caller])).toBe(true);
      expect(ownerConfiguration(environment).enabled).toBe(true);
    }
  );
});

describe("desktop transport and receipts", () => {
  it.each([
    online.replace("Status: Online", "Status: Offline"),
    online.replace(OWNER_DEVICE_ID, "00000000-0000-0000-0000-000000000000"),
    online + online,
    `ID: ${OWNER_DEVICE_ID}\nStatus: Online`,
  ])("rejects unverified or ambiguous device metadata", async (devices) => {
    expect(ownerDeviceOnline(devices)).toBe(false);
    const fake = fakeDesktop(() => Promise.resolve(textResult(devices)));
    expect(
      await dispatchOwnerCommand(request, {
        connect: fake.connect,
        environment,
      })
    ).toMatchObject({ code: "OWNER_DESKTOP_DEVICE_NOT_ONLINE" });
    expect(fake.client.call.mock.calls.map(([name]) => name)).toEqual([
      "list_devices",
    ]);
    expect(fake.client.close).toHaveBeenCalledOnce();
  });

  it("returns a bound submission receipt without claiming code completion", async () => {
    const fake = fakeDesktop((name) =>
      Promise.resolve(
        textResult(name === "list_devices" ? online : marked(receipt))
      )
    );
    const result = await dispatchOwnerCommand(request, {
      connect: fake.connect,
      environment,
    });
    expect(result).toEqual(receipt);
    expect(fake.client.call.mock.calls.map(([name]) => name)).toEqual([
      "list_devices",
      "start_process",
    ]);
    expect(fake.client.call.mock.calls[1][1]).toMatchObject({
      deviceId: OWNER_DEVICE_ID,
      shell: "powershell",
      timeout_ms: 3000,
    });
    expect(result.summary?.phase).toBe("submitted");
    expect(result.summary?.status).toBeUndefined();
    expect(fake.client.close).toHaveBeenCalledOnce();
  });

  it("polls only the PID from this invocation and stops at the fixed bound", async () => {
    const fake = fakeDesktop((name) =>
      Promise.resolve(
        textResult(
          {
            list_devices: online,
            read_process_output:
              "Timeout reached; process may still be running",
            start_process: "Process started with PID 2468\nProcess is running",
          }[name]
        )
      )
    );
    expect(
      await dispatchOwnerCommand(request, {
        connect: fake.connect,
        environment,
      })
    ).toMatchObject({
      code: "OWNER_EXECUTOR_RECEIPT_PENDING",
      status: "pending",
    });
    const polls = fake.client.call.mock.calls.filter(
      ([name]) => name === "read_process_output"
    );
    expect(polls).toHaveLength(6);
    expect(
      polls.every(
        ([, args]) => args.pid === 2468 && args.deviceId === OWNER_DEVICE_ID
      )
    ).toBe(true);
    expect(
      fake.client.call.mock.calls.filter(([name]) => name === "start_process")
    ).toHaveLength(1);
  });

  it("keeps an ambiguous start blocked with no automatic second attempt or raw error", async () => {
    const fake = fakeDesktop((name) =>
      name === "list_devices"
        ? Promise.resolve(textResult(online))
        : Promise.reject(
            new Error("Bearer secret-example must never be returned")
          )
    );
    const result = await dispatchOwnerCommand(request, {
      connect: fake.connect,
      environment,
    });
    expect(result).toMatchObject({
      code: "OWNER_EXECUTOR_OUTCOME_UNKNOWN_RECONCILE",
      status: "blocked",
    });
    expect(JSON.stringify(result)).not.toContain("secret-example");
    expect(
      fake.client.call.mock.calls.filter(([name]) => name === "start_process")
    ).toHaveLength(1);
    expect(fake.client.close).toHaveBeenCalledOnce();
  });

  it.each([
    { ...receipt, missionId: "another-mission" },
    { ...receipt, operation: "doctor" },
    {
      ...receipt,
      summary: { ...receipt.summary, missionId: "another-mission" },
    },
    {
      ...receipt,
      summary: { ...receipt.summary, taskUrl: "https://attacker.example/task" },
    },
  ])("rejects a receipt for another operation or task domain: %j", (value) => {
    expect(() => ownerReceipt(marked(value), request)).toThrow();
  });

  it("does not accept duplicate receipts or ordinary process success as task evidence", () => {
    expect(() =>
      ownerReceipt(`${marked(receipt)}\n${marked(receipt)}`, request)
    ).toThrow();
    expect(
      ownerReceipt("Process completed with exit code 0", request)
    ).toBeNull();
  });

  it("observes a later bound receipt without a second start", async () => {
    const fake = fakeDesktop((name) =>
      Promise.resolve(
        textResult(
          {
            list_devices: online,
            read_process_output: marked(receipt),
            start_process: "Process started with PID 2468",
          }[name]
        )
      )
    );
    expect(
      await dispatchOwnerCommand(request, {
        connect: fake.connect,
        environment,
      })
    ).toEqual(receipt);
    expect(fake.client.call.mock.calls.map(([name]) => name)).toEqual([
      "list_devices",
      "start_process",
      "read_process_output",
    ]);
  });
});

describe("local owner enrollment and output boundary", () => {
  it.each([
    "CODEX_ENVIRONMENT_UNVERIFIED",
    "OWNER_MISSION_ENROLLMENT_REQUIRED",
    "OWNER_MISSION_BINDING_MISMATCH",
    "OWNER_STATE_NOT_PRIVATE",
  ])("blocks %s before invoking a worker", (code) => {
    const deps = controllerDependencies({
      assertEnrolledMission: () => {
        throw new Error(code);
      },
    });
    expect(runOwnerController(request, deps)).toMatchObject({
      code,
      status: "blocked",
    });
    expect(deps.run).not.toHaveBeenCalled();
  });

  it("rejects another platform and checkout before execution", () => {
    const deps = controllerDependencies({ platform: "linux" });
    expect(runOwnerController(request, deps).code).toBe(
      "WINDOWS_OWNER_EXECUTOR_REQUIRED"
    );
    expect(deps.assertCheckout).not.toHaveBeenCalled();
    expect(deps.run).not.toHaveBeenCalled();
    const wrongCheckout = controllerDependencies({
      assertCheckout: () => {
        throw new Error("OWNER_EXECUTOR_LOCATION_UNVERIFIED");
      },
    });
    expect(runOwnerController(request, wrongCheckout).code).toBe(
      "OWNER_EXECUTOR_LOCATION_UNVERIFIED"
    );
    expect(wrongCheckout.run).not.toHaveBeenCalled();
  });

  it("keeps credentials, local artifact paths and prompt content out of the receipt", () => {
    const deps = controllerDependencies({
      run: () => ({
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          ...receipt.summary,
          artifactPath: "C:\\private\\artifact",
          objective: "private task prose",
          token: "secret-example",
        }),
      }),
    });
    const result = runOwnerController(request, deps);
    expect(result.status).toBe("observed");
    expect(JSON.stringify(result)).not.toContain("secret-example");
    expect(JSON.stringify(result)).not.toContain("artifactPath");
    expect(JSON.stringify(result)).not.toContain("private task prose");
  });

  it("keeps doctor diagnostic-only even with a valid CLI login", () => {
    const deps = controllerDependencies({
      run: () => ({
        status: 2,
        stderr: "",
        stdout: JSON.stringify({
          chatgptAuthenticated: true,
          dispatchReady: false,
          environmentVerified: false,
          versionMatches: true,
          visibleTaskCount: 0,
        }),
      }),
    });
    const result = runOwnerController({ operation: "doctor" }, deps);
    expect(result).toMatchObject({
      code: "CODEX_ENVIRONMENT_UNVERIFIED",
      status: "observed",
      summary: { dispatchReady: false, environmentVerified: false },
    });
  });

  it("does not expose unstructured worker output after an uncertain process failure", () => {
    const deps = controllerDependencies({
      run: () => ({
        status: null,
        stderr: "Bearer secret-example",
        stdout: "",
      }),
    });
    const result = runOwnerController(request, deps);
    expect(result.code).toBe("OWNER_WORKER_OUTCOME_UNKNOWN_RECONCILE");
    expect(JSON.stringify(result)).not.toContain("secret-example");
  });
});

describe("explicit implementer routing", () => {
  it("preserves the ordinary station only when no owner lane was requested", async () => {
    expect(
      await routeOwnerImplementer(undefined, CALLERS.trusted, {
        environment: {},
      })
    ).toBeNull();
    expect(
      await routeOwnerImplementer(missionId, CALLERS.trusted, {
        environment: {},
      })
    ).toMatchObject({ code: "OWNER_IMPLEMENTER_BACKEND_NOT_SELECTED" });
  });

  it("fails closed for an invalid backend, missing mission, or disabled owner lane", async () => {
    expect(
      await routeOwnerImplementer(undefined, CALLERS.trusted, {
        environment: { FACTORY_IMPLEMENTER_BACKEND: "unknown" },
      })
    ).toMatchObject({ code: "OWNER_IMPLEMENTER_BACKEND_INVALID" });
    expect(
      await routeOwnerImplementer(undefined, CALLERS.trusted, {
        environment: { FACTORY_IMPLEMENTER_BACKEND: "owner-codex" },
      })
    ).toMatchObject({ code: "OWNER_MISSION_ENROLLMENT_REQUIRED" });
    expect(
      await routeOwnerImplementer(missionId, CALLERS.trusted, {
        environment: { FACTORY_IMPLEMENTER_BACKEND: "owner-codex" },
      })
    ).toMatchObject({ code: "OWNER_EXECUTOR_DISABLED" });
  });

  it("routes the selected owner mission to the fixed transport", async () => {
    const fake = fakeDesktop((name) =>
      Promise.resolve(
        textResult(name === "list_devices" ? online : marked(receipt))
      )
    );
    expect(
      await routeOwnerImplementer(missionId, CALLERS.trusted, {
        connect: fake.connect,
        environment: {
          ...environment,
          FACTORY_IMPLEMENTER_BACKEND: "owner-codex",
        },
      })
    ).toEqual(receipt);
    expect(
      fake.client.call.mock.calls.filter(([name]) => name === "start_process")
    ).toHaveLength(1);
  });

  it("the real run_implementer wrapper never starts Beam when owner enrollment is blocked", async () => {
    vi.stubEnv("FACTORY_IMPLEMENTER_BACKEND", "owner-codex");
    const agent = vi.fn(() => {
      throw new Error("BEAM_MUST_NOT_START");
    });
    const tool = runImplementer as unknown as {
      execute: (input: { message: string }, ctx: unknown) => Promise<unknown>;
    };
    const result = await tool.execute(
      { message: "This prose must not become an owner mission." },
      { agent, session: { auth: { current: CALLERS.trusted } } }
    );
    expect(result).toMatchObject({
      code: "OWNER_MISSION_ENROLLMENT_REQUIRED",
      status: "blocked",
    });
    expect(agent).not.toHaveBeenCalled();
  });
});

describe("Guardian receipt and process regressions", () => {
  it.each([
    ["Process started with PID 1234567890 (shell: powershell)", 1_234_567_890],
    ["Process started with PID 2147483648 (shell: powershell)", null],
    ["Process started with PID 1234567890123456", null],
    ["Process started with PID 2468malformed", null],
    ["Process started with PID 2468.5", null],
    ["Process started with PID 0", null],
    ["Process started with PID 02468", null],
    ["spoof Process started with PID 2468", null],
    ["Process started with PID 2468\nProcess started with PID 2468", null],
  ] as const)("never truncates or guesses a PID: %s", (text, expected) => {
    expect(ownerProcessId(text)).toBe(expected);
  });

  it.each(["doctor", "plan", "submit", "status", "diff", "sync"] as const)(
    "empty successful %s output is never observed evidence",
    (operation) => {
      const input: OwnerRequest =
        operation === "doctor" ? { operation } : { missionId, operation };
      const deps = controllerDependencies({
        run: () => ({ status: 0, stderr: "", stdout: "{}" }),
      });
      expect(runOwnerController(input, deps).status).toBe("blocked");
      expect(() =>
        ownerReceipt(
          marked({
            missionId: operation === "doctor" ? undefined : missionId,
            operation,
            schemaVersion: 1,
            status: "observed",
          }),
          input
        )
      ).toThrow();
    }
  );

  it("rejects a worker hash different from the enrolled mission", () => {
    const deps = controllerDependencies({
      run: () => ({
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          ...receipt.summary,
          requestHash: "b".repeat(64),
        }),
      }),
    });
    expect(runOwnerController(request, deps)).toMatchObject({
      code: "OWNER_WORKER_REQUEST_HASH_MISMATCH",
      status: "blocked",
    });
  });

  it("requires a submitted task URL and original worker mission/hash evidence", () => {
    for (const payload of [
      { missionId, phase: "submitted", requestHash: "a".repeat(64) },
      { missionId, phase: "submitted", taskUrl: receipt.summary?.taskUrl },
      {
        phase: "submitted",
        requestHash: "a".repeat(64),
        taskUrl: receipt.summary?.taskUrl,
      },
    ]) {
      const deps = controllerDependencies({
        run: () => ({ status: 0, stderr: "", stdout: JSON.stringify(payload) }),
      });
      expect(runOwnerController(request, deps).status).toBe("blocked");
    }
  });

  it("adds the locally verified binding to a complete plan without implying submission", () => {
    const deps = controllerDependencies({
      run: () => ({
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          attempts: 1,
          deadlineCancelsRemoteTask: false,
          gatesPassed: true,
          merges: false,
          missionId,
          mode: "plan",
        }),
      }),
    });
    expect(
      runOwnerController({ missionId, operation: "plan" }, deps)
    ).toMatchObject({
      status: "observed",
      summary: {
        missionId,
        mode: "plan",
        requestHash: enrolledMission.requestHash,
      },
    });
  });

  it.each(["status", "diff"] as const)(
    "requires the %s observation hash",
    (operation) => {
      const incomplete = controllerDependencies({
        run: () => ({
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            ...receipt.summary,
            observation: operation,
          }),
        }),
      });
      expect(
        runOwnerController({ missionId, operation }, incomplete).status
      ).toBe("blocked");
      const complete = controllerDependencies({
        run: () => ({
          status: 0,
          stderr: "",
          stdout: JSON.stringify({
            ...receipt.summary,
            artifactPath: "C:\\private\\never-return",
            observation: operation,
            sha256: "c".repeat(64),
          }),
        }),
      });
      const result = runOwnerController({ missionId, operation }, complete);
      expect(result.status).toBe("observed");
      expect(JSON.stringify(result)).not.toContain("artifactPath");
    }
  );

  it("accepts sync only with exact ledger item and mission/hash evidence", () => {
    const base = {
      confirmed: true,
      evidence: `mission=${missionId}\nrequest=${enrolledMission.requestHash}`,
      leaseReleased: false,
      mode: "write",
      projectItemId: enrolledMission.projectItemId,
      status: "Review",
      unchanged: false,
    };
    for (const bad of [
      { ...base, evidence: "" },
      { ...base, projectItemId: "PVTI_foreign" },
      {
        ...base,
        evidence: `${base.evidence}\nrequest=${enrolledMission.requestHash}`,
      },
      { ...base, evidence: `${base.evidence}\nmission=foreign-mission` },
      { ...base, evidence: `${base.evidence}\nrequest=${"b".repeat(64)}` },
    ]) {
      const deps = controllerDependencies({
        run: () => ({ status: 0, stderr: "", stdout: JSON.stringify(bad) }),
      });
      expect(
        runOwnerController({ missionId, operation: "sync" }, deps)
      ).toMatchObject({
        code: "OWNER_WORKER_SYNC_EVIDENCE_MISMATCH",
        status: "blocked",
      });
    }
    const deps = controllerDependencies({
      run: () => ({ status: 0, stderr: "", stdout: JSON.stringify(base) }),
    });
    expect(
      runOwnerController({ missionId, operation: "sync" }, deps)
    ).toMatchObject({
      status: "observed",
      summary: {
        missionId,
        requestHash: enrolledMission.requestHash,
        status: "Review",
      },
    });
  });

  it("rejects status fields from another operation even in an otherwise valid doctor result", () => {
    const input: OwnerRequest = { operation: "doctor" };
    expect(() =>
      ownerReceipt(
        marked({
          operation: "doctor",
          schemaVersion: 1,
          status: "observed",
          summary: {
            chatgptAuthenticated: true,
            dispatchReady: false,
            environmentVerified: false,
            status: "Done",
            versionMatches: true,
            visibleTaskCount: 0,
          },
        }),
        input
      )
    ).toThrow();
  });
});

describe("conflicting metadata and diagnostics", () => {
  it.each([
    online.replace(
      "   Status: Online",
      "   Status: Online\n   Status: Offline"
    ),
    online.replace("   Status: Online", "   Status: Online\n   Status: Online"),
    `${online}   ID: 00000000-0000-0000-0000-000000000000\n`,
  ])(
    "denies multiple identity or status claims within one device record",
    (value) => {
      expect(ownerDeviceOnline(value)).toBe(false);
    }
  );

  it("rejects a valid PID beside a malformed competing PID record", () => {
    expect(
      ownerProcessId(
        "Process started with PID 2468\nProcess started with PID 999999999999999"
      )
    ).toBeNull();
  });
});
