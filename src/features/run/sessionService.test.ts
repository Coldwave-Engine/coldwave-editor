import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  runStart: vi.fn(async (_config: unknown, _channel: unknown, _request: unknown) => ({
    status: "ok" as const,
    data: { id: 71, configId: "preview", name: "Preview app", pid: 123, running: true, pty: false },
  })),
  runStop: vi.fn(async () => ({ status: "ok" as const, data: null })),
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, isTauri: () => true, commands: { ...real.commands, ...ipc } };
});
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

import type { RunConfig } from "@/bindings";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { registerRunConfigType } from "@/workbench/contributions";
import { runSessionService } from "./sessionService";
import { resetRuns, setBeforeLaunchRunner, useRun } from "./store";

const config: RunConfig = {
  id: "preview",
  name: "Preview app",
  kind: "shell",
  command: "node",
  args: ["server.mjs"],
  cwd: null,
  env: {},
  detected: false,
  isTest: false,
  debugAdapter: null,
  params: { existing: "preserved" },
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRuns();
  useProject.setState({ project: { root: "/preview-service", trusted: true } as never });
  useRun.setState({ configs: [config], loaded: true });
});
afterEach(() => {
  resetRuns();
  setBeforeLaunchRunner(null);
  useRemote.setState({ session: null });
  useProject.setState({ project: null });
});

describe("shared Run session service", () => {
  it("starts through the existing runner and keeps launch receipts out of saved/rerun configurations", async () => {
    const result = await runSessionService.start("preview", { launchParams: { "browser.preview": "receipt" } });
    expect(result).toMatchObject({ runId: 71, configId: "preview", status: "running" });
    expect(ipc.runStart).toHaveBeenCalledOnce();
    expect(ipc.runStart.mock.calls[0]?.[0]).toMatchObject({
      params: { existing: "preserved", "browser.preview": "receipt" },
    });
    expect(useRun.getState().configs[0]?.params).toEqual({ existing: "preserved" });
    expect(useRun.getState().sessions[0]?.config.params).toEqual({ existing: "preserved" });
  });

  it("does not redirect an exact-run subscription when the Run tab is reused", async () => {
    const first = await runSessionService.start("preview");
    const seen: (number | undefined)[] = [];
    const off = runSessionService.subscribe(first.runId, (value) => seen.push(value?.runId));
    useRun.setState((state) => ({
      sessions: state.sessions.map((session) => ({ ...session, runId: 72 })),
    }));
    expect(seen).toEqual([71, undefined]);
    expect(runSessionService.get(first.runId)).toBeUndefined();
    off();
  });

  it("stops only a currently tracked exact process, rejecting the prior process after tab reuse", async () => {
    await runSessionService.start("preview");
    useRun.setState((state) => ({ sessions: state.sessions.map((session) => ({ ...session, runId: 72 })) }));
    await expect(runSessionService.stop(71)).rejects.toThrow("Run session is no longer available");
    expect(ipc.runStop).not.toHaveBeenCalled();
    await runSessionService.stop(72);
    expect(ipc.runStop).toHaveBeenCalledWith(72);
  });

  it("invalidates subscriptions when the project session changes even at the same path", async () => {
    await runSessionService.start("preview");
    const seen: (number | undefined)[] = [];
    const off = runSessionService.subscribe(71, (value) => seen.push(value?.runId));
    useProject.setState({ project: { root: "/preview-service", trusted: true } as never });
    expect(seen).toEqual([71, undefined]);
    off();
  });

  it("rejects missing configs and oversized launch metadata before launching", async () => {
    await expect(runSessionService.start("missing")).rejects.toThrow("Run configuration is unavailable");
    await expect(runSessionService.start("preview", { launchParams: { context: "x".repeat(513) } })).rejects.toThrow(
      "Invalid run launch context",
    );
    expect(ipc.runStart).not.toHaveBeenCalled();
  });

  it("rejects a project switch during preparation before stopping or reusing an existing run", async () => {
    const first = await runSessionService.start("preview");
    vi.clearAllMocks();
    let release!: (value: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    let preparing!: () => void;
    const entered = new Promise<void>((resolve) => {
      preparing = resolve;
    });
    setBeforeLaunchRunner(async () => {
      preparing();
      return gate;
    });
    useRun.setState({ configs: [{ ...config, beforeLaunch: [{ kind: "build" }] }] });
    const launch = runSessionService.start("preview");
    const rejected = expect(launch).rejects.toThrow("Project changed");
    await entered;
    useProject.setState({ project: { root: "/preview-service", trusted: true } as never });
    release(true);
    await rejected;
    expect(ipc.runStart).not.toHaveBeenCalled();
    expect(ipc.runStop).not.toHaveBeenCalled();
    expect(runSessionService.get(first.runId)?.sessionId).toBe(first.sessionId);
  });

  it("rechecks remote identity after async launch resolution before final process IPC", async () => {
    let release!: (value: RunConfig) => void;
    const gate = new Promise<RunConfig>((resolve) => {
      release = resolve;
    });
    let preparing!: () => void;
    const entered = new Promise<void>((resolve) => {
      preparing = resolve;
    });
    const dispose = registerRunConfigType({
      id: "delayed-preview",
      label: "Delayed preview",
      icon: "web",
      fields: [],
      commandLine: () => ({ command: "node", args: [] }),
      prepareLaunch: async () => {
        preparing();
        return gate;
      },
    });
    const delayed = { ...config, kind: "delayed-preview" };
    useRun.setState({ configs: [delayed] });
    try {
      const launch = runSessionService.start("preview");
      const rejected = expect(launch).rejects.toThrow("Project changed");
      await entered;
      useRemote.setState({ session: { id: "replacement" } as never });
      release(delayed);
      await rejected;
      expect(ipc.runStart).not.toHaveBeenCalled();
      expect(ipc.runStop).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("rejects a remote configuration before process effects for a local-only launch", async () => {
    useRun.setState({ configs: [{ ...config, target: "ssh" }] });
    await expect(runSessionService.start("preview", { requireLocal: true })).rejects.toThrow(
      "Run configuration must be local",
    );
    expect(ipc.runStart).not.toHaveBeenCalled();
    expect(ipc.runStop).not.toHaveBeenCalled();
  });

  it("rejects a resolved remote target at the final process boundary", async () => {
    const dispose = registerRunConfigType({
      id: "resolved-remote",
      label: "Resolved remote",
      icon: "web",
      fields: [],
      commandLine: () => ({ command: "node", args: [] }),
      prepareLaunch: async (launch) => ({ ...launch, target: "ssh" }),
    });
    useRun.setState({ configs: [{ ...config, kind: "resolved-remote" }] });
    try {
      await expect(runSessionService.start("preview", { requireLocal: true })).rejects.toThrow(
        "Run configuration must be local",
      );
      expect(ipc.runStart).not.toHaveBeenCalled();
      expect(ipc.runStop).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("reports local configuration capability and excludes compound launches", async () => {
    useRun.setState({
      configs: [config, { ...config, id: "remote", target: "ssh" }, { ...config, id: "compound", kind: "compound" }],
    });
    expect(await runSessionService.configurations()).toEqual([
      { id: "preview", name: "Preview app", local: true },
      { id: "remote", name: "Preview app", local: false },
    ]);
  });
});
