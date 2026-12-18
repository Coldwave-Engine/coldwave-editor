import { beforeEach, describe, it, expect, vi } from "vitest";
import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { registerInsightService } from "@/workbench/insightService";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args: unknown) => null),
}));
vi.mock("@/platform/tauriCore", async (original) => ({
  ...(await original<typeof import("@/platform/tauriCore")>()),
  invokeLocal: mocks.invoke,
}));
import { handleMcpRequest, dropConfirm } from "./requests";
beforeEach(() => {
  mocks.invoke.mockClear();
  useProject.setState({
    project: { root: "/fixture", sessionId: "session-1", trusted: true } as ProjectInfo,
    opening: false,
  });
});
describe("scoped insight MCP replies", () => {
  it("rejects a queued request after A to B to A reopens the same path in a new session", async () => {
    const service = vi.fn();
    const off = registerInsightService(service);
    const old = {
      type: "insight" as const,
      project: "/fixture",
      projectSessionId: "session-1",
      method: "restore",
      params: '{"id":"saved"}',
    };
    useProject.setState({ project: { root: "/other", sessionId: "session-2", trusted: true } as ProjectInfo });
    useProject.setState({ project: { root: "/fixture", sessionId: "session-3", trusted: true } as ProjectInfo });
    await handleMcpRequest(99, old);
    expect(service).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledWith(
      "mcp_respond_data",
      expect.objectContaining({ id: 99, data: null, error: expect.stringContaining("project changed") }),
    );
    off();
  });

  it("returns actual service output through window reply IPC", async () => {
    const service = vi.fn(async () => ({ revision: 4, rows: [["9007199254740993"]] }));
    const off = registerInsightService(service);
    await handleMcpRequest(15, {
      type: "insight",
      projectSessionId: "session-1",
      project: "/fixture",
      method: "inspect",
      params: '{"targetId":"t"}',
    });
    expect(service).toHaveBeenCalledWith("inspect", { targetId: "t" }, expect.any(AbortSignal));
    expect(mocks.invoke).toHaveBeenCalledWith("mcp_respond_data", {
      id: 15,
      data: '{"revision":4,"rows":[["9007199254740993"]]}',
      error: null,
    });
    off();
  });
  it("rejects a request for another project before invoking its service", async () => {
    const service = vi.fn();
    const off = registerInsightService(service);
    await handleMcpRequest(16, {
      type: "insight",
      projectSessionId: "session-1",
      project: "/other",
      method: "save",
      params: "{}",
    });
    expect(service).not.toHaveBeenCalled();
    expect(mocks.invoke.mock.calls[0]?.[0]).toBe("mcp_respond_data");
    off();
  });
  it("does not reply after native cancellation closes the request", async () => {
    let resolve!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const off = registerInsightService(async (_m, _p, s) => {
      signal = s;
      return new Promise((r) => {
        resolve = r;
      });
    });
    const pending = handleMcpRequest(17, {
      type: "insight",
      projectSessionId: "session-1",
      project: "/fixture",
      method: "export",
      params: "{}",
    });
    dropConfirm(17);
    expect(signal?.aborted).toBe(true);
    resolve({ done: true });
    await pending;
    expect(mocks.invoke).not.toHaveBeenCalled();
    off();
  });
});
