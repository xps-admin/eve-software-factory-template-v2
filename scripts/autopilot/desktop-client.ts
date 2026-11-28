import { internalReviewRequestSchema } from "./completion-contract.ts";
import {
  blockedOwnerResult,
  DESKTOP_CONNECTOR_ID,
  DESKTOP_ENDPOINT,
  desktopText,
  OWNER_DEVICE_ID,
  OWNER_SUBJECT_ID,
  type OwnerInternalRequest,
  type OwnerResult,
  ownerCommand,
  ownerConfiguration,
  ownerDeviceOnline,
  ownerProcessId,
  ownerReceipt,
  ownerRequestSchema,
  ownerReviewCommand,
} from "./desktop-contract.ts";

const PROCESS_FINISHED = /Process (?:completed|finished execution)/;

export interface OwnerDesktopClient {
  call: (
    name: "list_devices" | "start_process" | "read_process_output",
    args: Record<string, unknown>
  ) => Promise<unknown>;
  close: () => Promise<void>;
}

export const connectOwnerDesktop = async (
  signal: AbortSignal
): Promise<OwnerDesktopClient> => {
  const [{ getToken }, { Client }, { StreamableHTTPClientTransport }] =
    await Promise.all([
      import("@vercel/connect"),
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    ]);
  // Consent is an explicit owner setup action. Runtime calls never start it.
  const token = await getToken(DESKTOP_CONNECTOR_ID, {
    resources: [DESKTOP_ENDPOINT],
    scopes: ["mcp:tools"],
    subject: { id: OWNER_SUBJECT_ID, type: "user" },
  });
  signal.throwIfAborted();
  const client = new Client({ name: "eve-owner-codex", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL(DESKTOP_ENDPOINT),
    {
      fetch: (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url !== DESKTOP_ENDPOINT) {
          throw new Error("OWNER_DESKTOP_ENDPOINT_REJECTED");
        }
        return fetch(input, { ...init, redirect: "error", signal });
      },
      reconnectionOptions: {
        initialReconnectionDelay: 1000,
        maxReconnectionDelay: 1000,
        maxRetries: 0,
        reconnectionDelayGrowFactor: 1,
      },
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }
  );
  try {
    await client.connect(transport, { signal, timeout: 15_000 });
    if (client.getServerVersion()?.name !== "desktop-commander-remote-mcp") {
      throw new Error("OWNER_DESKTOP_SERVER_UNVERIFIED");
    }
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
  return {
    call: (name, args) =>
      client.callTool({ arguments: args, name }, undefined, {
        signal,
        timeout: 15_000,
      }),
    close: () => client.close(),
  };
};

const dispatch = async (
  request: OwnerInternalRequest,
  options: {
    environment?: Readonly<Record<string, string | undefined>>;
    signal?: AbortSignal;
    connect?: (signal: AbortSignal) => Promise<OwnerDesktopClient>;
  } = {}
): Promise<OwnerResult> => {
  const config = ownerConfiguration(options.environment ?? process.env);
  if (!config.enabled) {
    return blockedOwnerResult(
      request,
      config.code ?? "OWNER_EXECUTOR_DISABLED"
    );
  }
  const deadline = AbortSignal.timeout(45_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  let client: OwnerDesktopClient | undefined;
  let commandStarted = false;
  try {
    signal.throwIfAborted();
    client = await (options.connect ?? connectOwnerDesktop)(signal);
    const devices = desktopText(await client.call("list_devices", {}));
    if (!ownerDeviceOnline(devices)) {
      return blockedOwnerResult(request, "OWNER_DESKTOP_DEVICE_NOT_ONLINE");
    }
    signal.throwIfAborted();
    commandStarted = true;
    let output = desktopText(
      await client.call("start_process", {
        command:
          request.operation === "attest"
            ? ownerReviewCommand(request)
            : ownerCommand(request),
        deviceId: OWNER_DEVICE_ID,
        shell: "powershell",
        timeout_ms: 3000,
      })
    );
    let receipt = ownerReceipt(output, request);
    if (receipt) {
      return receipt;
    }
    const pid = ownerProcessId(output);
    if (pid === null) {
      return blockedOwnerResult(
        request,
        "OWNER_EXECUTOR_OUTCOME_UNKNOWN_RECONCILE"
      );
    }
    // The PID comes from this invocation; the model cannot select a process.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      signal.throwIfAborted();
      output = desktopText(
        // biome-ignore lint/performance/noAwaitInLoops: Each read consumes the same process output stream.
        await client.call("read_process_output", {
          deviceId: OWNER_DEVICE_ID,
          length: 80,
          pid,
          timeout_ms: 3000,
        })
      );
      receipt = ownerReceipt(output, request);
      if (receipt) {
        return receipt;
      }
      if (PROCESS_FINISHED.test(output)) {
        return blockedOwnerResult(
          request,
          "OWNER_EXECUTOR_RECEIPT_MISSING_RECONCILE"
        );
      }
    }
    return {
      ...blockedOwnerResult(request, "OWNER_EXECUTOR_RECEIPT_PENDING"),
      status: "pending",
    };
  } catch {
    return blockedOwnerResult(
      request,
      commandStarted
        ? "OWNER_EXECUTOR_OUTCOME_UNKNOWN_RECONCILE"
        : "OWNER_DESKTOP_AUTHORIZATION_OR_TRANSPORT_UNAVAILABLE"
    );
  } finally {
    // Closing this connection does not cancel or repeat an owner process.
    await client?.close().catch(() => undefined);
  }
};
export const dispatchOwnerCommand = (
  input: unknown,
  options?: Parameters<typeof dispatch>[1]
) => dispatch(ownerRequestSchema.parse(input), options);

/** Not a model tool. Only the completed runtime reviewer path imports this function. */
export const dispatchOwnerReview = (
  input: unknown,
  options?: Parameters<typeof dispatch>[1]
) => dispatch(internalReviewRequestSchema.parse(input), options);
