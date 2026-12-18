import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  resume: vi.fn(),
  revoke: vi.fn(),
  input: vi.fn(),
  mode: vi.fn(),
  close: vi.fn(),
  cancel: vi.fn(),
  current: true,
  channels: [] as Array<{ onmessage: (value: string) => void }>,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = (_value: string) => {};
    constructor() {
      m.channels.push(this);
    }
  },
}));
vi.mock("@/platform/i18n", () => ({ tx: (value: string) => value }));
vi.mock("./store", () => ({
  capturePreviewScope: () => ({ project: { sessionId: "project-1" }, generation: 3 }),
  previewScopeCurrent: () => m.current,
}));
vi.mock("@/platform/ipc", () => ({
  call: async (value: Promise<unknown>) => value,
  nextRequestId: () => 9,
  commands: {
    displayAgentResume: m.resume,
    displayAgentRevoke: m.revoke,
    displayInput: m.input,
    displayMode: m.mode,
    displayClose: m.close,
    cancelRequest: m.cancel,
  },
}));
import {
  resumeDisplayAgent,
  takeDisplayControl,
  displayInput,
  displayMode,
  resetDisplay,
  useDisplay,
} from "./displayStore";
const session = {
  id: "session-1",
  window: { id: 7, app: "Fixture", title: "Fixture", width: 400, height: 300 },
  interactive: false,
  controlEpoch: 0,
};
const frame = { sessionId: session.id, sequence: 1, geometryRevision: 1, width: 400, height: 300, jpeg: "" };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
};
beforeEach(() => {
  m.close.mockResolvedValue(undefined);
  m.cancel.mockResolvedValue(undefined);
  resetDisplay();
  vi.clearAllMocks();
  m.current = true;
  m.channels = [];
  m.resume.mockResolvedValue({ ...session, interactive: true, controlEpoch: 1 });
  m.revoke.mockResolvedValue(undefined);
  m.input.mockResolvedValue(undefined);
  m.mode.mockImplementation(async (_id, interactive) => ({ ...session, interactive, controlEpoch: 2 }));
  useDisplay.setState({ session: { ...session }, frame: { ...frame } });
});
it("only explicit resume invokes the owning-view command with exact scope and a private channel", async () => {
  expect(m.resume).not.toHaveBeenCalled();
  await resumeDisplayAgent();
  expect(m.resume).toHaveBeenCalledOnce();
  const args = m.resume.mock.calls[0]!;
  expect(args.slice(0, 3)).toEqual(["session-1", "project-1", 3]);
  expect(args[4]).toBe(m.channels[0]);
  expect(useDisplay.getState().agentStatus).toBe("active");
  expect(m.input).not.toHaveBeenCalled();
});
it("manual input waits for the backend revoke barrier and rapid inputs share one revocation", async () => {
  await resumeDisplayAgent();
  const stop = deferred<void>();
  m.revoke.mockReturnValue(stop.promise);
  const one = displayInput({ type: "text", text: "a" }),
    two = displayInput({ type: "text", text: "b" });
  await Promise.resolve();
  expect(m.revoke).toHaveBeenCalledOnce();
  expect(m.input).not.toHaveBeenCalled();
  stop.resolve();
  await Promise.all([one, two]);
  expect(m.input.mock.calls.map((args) => args[3])).toEqual([
    { type: "text", text: "a" },
    { type: "text", text: "b" },
  ]);
  expect(m.revoke.mock.calls[0]![1]).toBeGreaterThan(m.resume.mock.calls[0]![3]);
});
it("never sends input to a replacement target after a deferred takeover", async () => {
  await resumeDisplayAgent();
  const stop = deferred<void>();
  m.revoke.mockReturnValue(stop.promise);
  const input = displayInput({ type: "click", x: 0.25, y: 0.5 });
  expect(m.revoke).toHaveBeenCalledOnce();
  resetDisplay();
  const replacement = { ...session, id: "session-2", interactive: true, controlEpoch: 1 };
  useDisplay.setState({ session: replacement, frame: { ...frame, sessionId: replacement.id } });
  stop.resolve();
  await input;
  expect(m.input).not.toHaveBeenCalled();
  expect(m.mode).not.toHaveBeenCalled();
  expect(useDisplay.getState().session).toEqual(replacement);
});
it("never relabels pointer geometry changed while takeover is pending", async () => {
  await resumeDisplayAgent();
  const stop = deferred<void>();
  m.revoke.mockReturnValue(stop.promise);
  const input = displayInput({ type: "click", x: 0.25, y: 0.5 });
  expect(m.revoke).toHaveBeenCalledOnce();
  useDisplay.setState({ frame: { ...frame, sequence: 2, geometryRevision: 2, width: 600 } });
  stop.resolve();
  await input;
  expect(m.input).not.toHaveBeenCalled();
  expect(useDisplay.getState().error).toBe("The app window changed before input was sent. Try again.");
});
it("does not resume old input after mode changes during takeover", async () => {
  await resumeDisplayAgent();
  const stop = deferred<void>();
  m.revoke.mockReturnValue(stop.promise);
  const input = displayInput({ type: "text", text: "old input" });
  expect(m.revoke).toHaveBeenCalledOnce();
  await displayMode(false);
  await displayMode(true);
  stop.resolve();
  await input;
  expect(m.input).not.toHaveBeenCalled();
  expect(useDisplay.getState().session?.interactive).toBe(true);
});
it("a delayed resume response cannot restore agent state after human takeover", async () => {
  const pending = deferred<typeof session>();
  m.resume.mockReturnValue(pending.promise);
  const run = resumeDisplayAgent();
  await takeDisplayControl();
  pending.resolve({ ...session, interactive: true, controlEpoch: 1 });
  await run;
  expect(useDisplay.getState().agentStatus).toBe("idle");
  expect(useDisplay.getState().session?.interactive).toBe(false);
  expect(m.revoke.mock.calls[0]![1]).toBeGreaterThan(m.resume.mock.calls[0]![3]);
});
it("mode change invalidates pending grant with a newer backend intent", async () => {
  const pending = deferred<typeof session>();
  m.resume.mockReturnValue(pending.promise);
  const run = resumeDisplayAgent();
  await displayMode(false);
  pending.resolve({ ...session, interactive: true, controlEpoch: 1 });
  await run;
  expect(useDisplay.getState().session?.interactive).toBe(false);
  expect(useDisplay.getState().agentStatus).toBe("idle");
  expect(m.mode.mock.calls[0]![2]).toBeGreaterThan(m.resume.mock.calls[0]![3]);
});
it("capture-only iOS never requests a grant", async () => {
  useDisplay.setState({ session: { ...session, simulator: "ios", targetId: "ios:fixed" } });
  await expect(resumeDisplayAgent()).rejects.toThrow("not ready");
  expect(m.resume).not.toHaveBeenCalled();
});
