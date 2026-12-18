import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  ack: vi.fn(),
  simulators: vi.fn(),
  openSimulator: vi.fn(),
  rotate: vi.fn(),
  permissions: vi.fn(),
  windows: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  mode: vi.fn(),
  input: vi.fn(),
  stream: vi.fn(),
  cancel: vi.fn(),
  permission: vi.fn(),
  current: true,
  channels: [] as Array<{ onmessage: (frame: unknown) => void }>,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
    constructor() {
      m.channels.push(this);
    }
  },
}));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("./store", () => ({
  capturePreviewScope: () => ({ project: { sessionId: "project-1" } }),
  previewScopeCurrent: () => m.current,
}));
vi.mock("@/platform/ipc", () => ({
  call: async (p: Promise<unknown>) => p,
  nextRequestId: () => 42,
  commands: {
    displayAck: m.ack,
    displaySimulators: m.simulators,
    displayOpenSimulator: m.openSimulator,
    displayRotate: m.rotate,
    displayPermissions: m.permissions,
    displayWindows: m.windows,
    displayOpen: m.open,
    displayClose: m.close,
    displayMode: m.mode,
    displayInput: m.input,
    displayStream: m.stream,
    cancelRequest: m.cancel,
    displayRequestPermission: m.permission,
  },
}));
import {
  discoverWindows,
  discoverSimulators,
  displayInput,
  displayMode,
  openDisplay,
  resetDisplay,
  stopDisplay,
  useDisplay,
} from "./displayStore";
const session = {
  id: "preview-1",
  window: { id: 7, app: "Counter", title: "Synthetic", width: 300, height: 200 },
  interactive: false,
  controlEpoch: 0,
};
const frame = { sequence: 1, sessionId: "preview-1", geometryRevision: 1, width: 300, height: 200, jpeg: "AA==" };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
beforeEach(() => {
  resetDisplay();
  vi.clearAllMocks();
  m.current = true;
  m.ack.mockResolvedValue(undefined);
  m.channels = [];
  m.permissions.mockResolvedValue({ supported: true, capture: true, input: true });
  m.windows.mockResolvedValue([session.window]);
  m.open.mockResolvedValue({ ...session });
  m.stream.mockImplementation(() => new Promise(() => {}));
  m.close.mockResolvedValue(undefined);
  m.cancel.mockResolvedValue(undefined);
  m.input.mockResolvedValue(undefined);
  m.mode.mockImplementation(async (_: string, interactive: boolean) => ({
    ...session,
    interactive,
    controlEpoch: interactive ? 1 : 2,
  }));
});
async function ready() {
  await openDisplay(7);
  m.channels.at(-1)!.onmessage(frame);
}
describe("owned Display session", () => {
  it("discovers explicitly and does not capture or grant permission", async () => {
    expect(m.permissions).not.toHaveBeenCalled();
    await discoverWindows();
    expect(m.windows).toHaveBeenCalledOnce();
    expect(m.open).not.toHaveBeenCalled();
    expect(m.permission).not.toHaveBeenCalled();
  });
  it("does not list windows without capture permission", async () => {
    m.permissions.mockResolvedValue({ supported: true, capture: false, input: false });
    await discoverWindows();
    expect(m.windows).not.toHaveBeenCalled();
    expect(useDisplay.getState().permissions?.capture).toBe(false);
  });
  it("opens view only with exact project identity, accepts only owned frames", async () => {
    await ready();
    expect(m.open).toHaveBeenCalledWith(7, "project-1");
    expect(useDisplay.getState().frame).toEqual(frame);
    m.channels[0]!.onmessage({ ...frame, sessionId: "wrong" });
    expect(useDisplay.getState().frame).toEqual(frame);
    expect(m.ack).toHaveBeenCalledExactlyOnceWith("preview-1", 1);
    await displayInput({ type: "click", x: 0.5, y: 0.5 });
    expect(m.input).not.toHaveBeenCalled();
  });
  it("closes a late open after reset without starting its stream", async () => {
    const d = deferred<typeof session>();
    m.open.mockReturnValue(d.promise);
    const request = openDisplay(7);
    stopDisplay();
    d.resolve(session);
    await request;
    expect(m.close).toHaveBeenCalledWith("preview-1");
    expect(m.stream).not.toHaveBeenCalled();
  });
  it("cancels capture, closes only owned session, and rejects late frames", async () => {
    await ready();
    const channel = m.channels[0]!;
    stopDisplay();
    expect(m.cancel).toHaveBeenCalledWith(42);
    expect(m.close).toHaveBeenCalledWith("preview-1");
    m.ack.mockClear();
    channel.onmessage(frame);
    expect(m.ack).not.toHaveBeenCalled();
    expect(useDisplay.getState().frame).toBeNull();
  });
  it("serializes rapid text rather than silently dropping it", async () => {
    await ready();
    await displayMode(true);
    const d = deferred<void>();
    m.input.mockReturnValueOnce(d.promise);
    const a = displayInput({ type: "text", text: "a" });
    const b = displayInput({ type: "text", text: "b" });
    await Promise.resolve();
    expect(m.input).toHaveBeenCalledTimes(1);
    d.resolve(undefined);
    await Promise.all([a, b]);
    expect(m.input.mock.calls.map((c) => c[3])).toEqual([
      { type: "text", text: "a" },
      { type: "text", text: "b" },
    ]);
  });
  it("drops queued input after mode revocation, without reviving stale mode replies", async () => {
    await ready();
    await displayMode(true);
    const d = deferred<void>();
    m.input.mockReturnValueOnce(d.promise);
    const a = displayInput({ type: "text", text: "a" });
    const b = displayInput({ type: "text", text: "b" });
    await Promise.resolve();
    await displayMode(false);
    d.resolve(undefined);
    await Promise.all([a, b]);
    expect(m.input).toHaveBeenCalledTimes(1);
    expect(useDisplay.getState().session?.interactive).toBe(false);
  });
  it("ignores an old input rejection after Interactive is enabled again", async () => {
    await ready();
    await displayMode(true);
    let reject!: (error: Error) => void;
    m.input.mockReturnValueOnce(
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
    );
    const input = displayInput({ type: "text", text: "a" });
    await Promise.resolve();
    expect(m.input).toHaveBeenCalledOnce();
    await displayMode(false);
    await displayMode(true);
    reject(new Error("Old control epoch was cancelled"));
    await input;
    expect(useDisplay.getState().session?.interactive).toBe(true);
    expect(useDisplay.getState().error).toBeNull();
    expect(m.mode).toHaveBeenCalledTimes(3);
  });
  it("does not publish an obsolete error after a newer mode replaces failure recovery", async () => {
    await ready();
    await displayMode(true);
    const stopping = deferred<typeof session>();
    m.mode.mockReturnValueOnce(stopping.promise);
    m.input.mockRejectedValueOnce(new Error("Target moved"));
    const input = displayInput({ type: "click", x: 0.5, y: 0.5 });
    await vi.waitFor(() => expect(m.mode).toHaveBeenCalledTimes(2));
    await displayMode(true);
    stopping.resolve({ ...session, interactive: false, controlEpoch: 2 });
    await input;
    expect(useDisplay.getState().session?.interactive).toBe(true);
    expect(useDisplay.getState().error).toBeNull();
  });
  it("does not deliver queued input to a replacement project", async () => {
    await ready();
    await displayMode(true);
    m.current = false;
    await displayInput({ type: "key", key: "Enter" });
    expect(m.input).not.toHaveBeenCalled();
  });
  it("retains meaningful failure and turns interactive off", async () => {
    await ready();
    await displayMode(true);
    m.input.mockRejectedValue(new Error("target moved"));
    await displayInput({ type: "click", x: 0.5, y: 0.5 });
    expect(useDisplay.getState().error).toContain("Input was not accepted");
    expect(useDisplay.getState().details).toBe("target moved");
    expect(useDisplay.getState().session?.interactive).toBe(false);
  });
  it("never relabels queued pointer input after window geometry changes", async () => {
    await ready();
    await displayMode(true);
    const d = deferred<void>();
    m.input.mockReturnValueOnce(d.promise);
    const first = displayInput({ type: "text", text: "first" });
    const queued = displayInput({ type: "click", x: 0.5, y: 0.5 });
    await Promise.resolve();
    m.channels[0]!.onmessage({ ...frame, geometryRevision: 2 });
    d.resolve(undefined);
    await Promise.all([first, queued]);
    expect(m.input).toHaveBeenCalledTimes(1);
    expect(useDisplay.getState().session?.interactive).toBe(false);
    expect(useDisplay.getState().error).toContain("window changed");
  });
  it("does not restore Interactive when its old response arrives after Escape", async () => {
    await ready();
    const d = deferred<typeof session>();
    m.mode.mockReturnValueOnce(d.promise);
    const old = displayMode(true);
    await displayMode(false);
    d.resolve({ ...session, interactive: true, controlEpoch: 1 });
    await old;
    expect(useDisplay.getState().session?.interactive).toBe(false);
    const intents = m.mode.mock.calls.map((c) => c[2]);
    expect(intents[1]).toBeGreaterThan(intents[0]);
  });
  it("surfaces a reconnect error instead of failing silently when frame acknowledgement fails", async () => {
    await ready();
    m.ack.mockRejectedValueOnce(new Error("session lost"));
    m.channels[0]!.onmessage({ ...frame, sequence: 2 });
    await vi.waitFor(() => expect(useDisplay.getState().session).toBeNull());
    expect(useDisplay.getState().error).toContain("preview stopped");
    expect(useDisplay.getState().details).toBe("session lost");
  });
});

describe("simulator sessions", () => {
  it("discovers explicitly with partial provider failures", async () => {
    const result = {
      targets: [{ id: "android:7:emulator-5554", name: "Synthetic", kind: "android", ready: true }],
      androidError: null,
      iosError: "No runtime",
    };
    m.simulators.mockResolvedValue(result);
    await discoverSimulators();
    expect(m.simulators).toHaveBeenCalledWith(42);
    expect(useDisplay.getState().simulators).toEqual(result);
    expect(useDisplay.getState().simulatorStatus).toBe("ready");
    expect(m.openSimulator).not.toHaveBeenCalled();
    expect(m.permission).not.toHaveBeenCalled();
  });
  it("cancels discovery and ignores late results after stop", async () => {
    const pending = deferred<{ targets: []; androidError: null; iosError: null }>();
    m.simulators.mockReturnValue(pending.promise);
    const operation = discoverSimulators();
    stopDisplay();
    pending.resolve({ targets: [], androidError: null, iosError: null });
    await operation;
    expect(m.cancel).toHaveBeenCalledWith(42);
    expect(useDisplay.getState().simulators).toBeNull();
  });
  it("opens an exact simulator view-only and closes a late project response", async () => {
    const pending = deferred<typeof session>();
    m.openSimulator.mockReturnValue(pending.promise);
    const operation = openDisplay("android:7:emulator-5554");
    expect(m.openSimulator).toHaveBeenCalledWith("android:7:emulator-5554", "project-1", 42);
    m.current = false;
    pending.resolve(session);
    await operation;
    expect(m.close).toHaveBeenCalledWith(session.id);
    expect(m.stream).not.toHaveBeenCalled();
  });
  it("never rotates in view-only; queued coordinates wait for a new frame", async () => {
    const android = { ...session, simulator: "android" as const };
    m.openSimulator.mockResolvedValue(android);
    m.mode.mockImplementation(async (_: string, interactive: boolean) => ({
      ...android,
      interactive,
      controlEpoch: interactive ? 1 : 2,
    }));
    await openDisplay("android:7:emulator-5554");
    m.channels.at(-1)!.onmessage({ ...frame, jpeg: "", png: "AA==" });
    await displayInput("rotate");
    expect(m.rotate).not.toHaveBeenCalled();
    await displayMode(true);
    const pending = deferred<void>();
    m.rotate.mockReturnValue(pending.promise);
    const rotating = displayInput("rotate");
    const click = displayInput({ type: "click", x: 0.5, y: 0.5 });
    await Promise.resolve();
    pending.resolve();
    await rotating;
    await click;
    expect(m.rotate).toHaveBeenCalledWith(session.id, 1, 1);
    expect(m.input).not.toHaveBeenCalled();
    expect(useDisplay.getState().frame).toBeNull();
    m.channels.at(-1)!.onmessage({ ...frame, geometryRevision: 2, png: "AA==", jpeg: "" });
    await displayInput({ type: "click", x: 0.5, y: 0.5 });
    expect(m.input).toHaveBeenCalledWith(session.id, 1, 2, { type: "click", x: 0.5, y: 0.5 });
  });
  it("keeps a newer frame delivered before rotation acknowledgement", async () => {
    const android = { ...session, simulator: "android" as const, interactive: true, controlEpoch: 1 };
    useDisplay.setState({ session: android, frame });
    const pending = deferred<void>();
    m.rotate.mockReturnValue(pending.promise);
    const rotating = displayInput("rotate");
    await Promise.resolve();
    useDisplay.setState({ frame: { ...frame, geometryRevision: 2 } });
    pending.resolve();
    await rotating;
    expect(useDisplay.getState().frame?.geometryRevision).toBe(2);
  });
});

it("cancels pending simulator discovery before switching to app windows", async () => {
  const pending = deferred<{ targets: []; androidError: null; iosError: null }>();
  m.simulators.mockReturnValue(pending.promise);
  const operation = discoverSimulators();
  await discoverWindows();
  pending.resolve({ targets: [], androidError: null, iosError: null });
  await operation;
  expect(m.cancel).toHaveBeenCalledWith(42);
  expect(useDisplay.getState().simulators).toBeNull();
  expect(useDisplay.getState().simulatorStatus).toBe("idle");
  expect(useDisplay.getState().windows).toEqual([session.window]);
});
