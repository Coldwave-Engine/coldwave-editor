import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ input: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("./store", () => ({
  capturePreviewScope: () => ({ project: { sessionId: "p" } }),
  previewScopeCurrent: () => true,
}));
vi.mock("@/platform/ipc", () => ({
  call: async (p: Promise<unknown>) => p,
  nextRequestId: () => 1,
  commands: { displayInput: m.input },
}));
import { displayInput, useDisplay } from "./displayStore";
import { displayAgentControl } from "@/workbench/displayAgentControl";
beforeEach(() => {
  vi.clearAllMocks();
  m.input.mockResolvedValue(undefined);
});
it("manual input hides an agent cursor immediately and cannot animate its completion", async () => {
  let receive!: (value: unknown) => void;
  const off = displayAgentControl.connect((fn) => {
    receive = fn;
    return () => {};
  });
  const binding = {
    providerId: "app-window",
    targetId: "7",
    projectSessionId: "p",
    scopeEpoch: 1,
    sessionId: "manual-test",
    controlEpoch: 8,
    geometryRevision: 1,
    frameSequence: 1,
    width: 400,
    height: 300,
  };
  displayAgentControl.bind(binding);
  const pending = {
    ...binding,
    origin: "agent",
    eventSequence: 1,
    actionId: "agent-1",
    action: "click",
    phase: "pending",
    point: { x: 0.5, y: 0.5 },
  };
  receive(pending);
  expect(displayAgentControl.getSnapshot().activity).not.toBeNull();
  useDisplay.setState({
    session: {
      id: binding.sessionId,
      interactive: true,
      controlEpoch: 8,
      window: { id: 7, app: "Fixture", title: "Fixture", width: 400, height: 300 },
    },
    frame: { sessionId: binding.sessionId, sequence: 1, geometryRevision: 1, width: 400, height: 300, jpeg: "" },
  });
  const input = displayInput({ type: "click", x: 0.25, y: 0.25 });
  expect(displayAgentControl.getSnapshot().activity).toBeNull();
  await input;
  expect(m.input).toHaveBeenCalledOnce();
  receive({ ...pending, phase: "completed", eventSequence: 2 });
  expect(displayAgentControl.getSnapshot().activity).toBeNull();
  off();
  displayAgentControl.reset();
});
