import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisplayAgentControl, type DisplayAgentBinding, type DisplayAgentEvent } from "./displayAgentControl";
const binding: DisplayAgentBinding = {
  providerId: "app-window",
  targetId: "7",
  projectSessionId: "project-1",
  scopeEpoch: 1,
  sessionId: "session-1",
  controlEpoch: 2,
  geometryRevision: 1,
  frameSequence: 4,
  width: 400,
  height: 300,
};
const event = (extra: Partial<DisplayAgentEvent> = {}): DisplayAgentEvent => ({
  ...binding,
  origin: "agent",
  eventSequence: 1,
  actionId: "a1",
  action: "click",
  phase: "pending",
  point: { x: 0.25, y: 0.5 },
  ...extra,
});
let control: DisplayAgentControl, receive: (event: unknown) => void;
beforeEach(() => {
  vi.useFakeTimers();
  control = new DisplayAgentControl();
  control.connect((fn) => {
    receive = fn;
    return () => {};
  });
  control.bind(binding);
});
afterEach(() => {
  control.reset();
  vi.useRealTimers();
});
describe("authenticated source presentation", () => {
  it("shows only real pending then matching completed action; expires without replay", () => {
    expect(control.getSnapshot().activity).toBeNull();
    receive(event());
    expect(control.getSnapshot().activity?.phase).toBe("pending");
    receive(event({ phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity?.phase).toBe("completed");
    vi.advanceTimersByTime(1400);
    expect(control.getSnapshot().activity).toBeNull();
    receive(event());
    expect(control.getSnapshot().activity).toBeNull();
  });
  it("never invents completion and times out abandoned pending", () => {
    receive(event());
    vi.advanceTimersByTime(10000);
    expect(control.getSnapshot().activity).toBeNull();
    receive(event({ phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity).toBeNull();
  });
  it.each([
    "projectSessionId",
    "scopeEpoch",
    "sessionId",
    "providerId",
    "targetId",
    "controlEpoch",
    "geometryRevision",
    "width",
    "height",
    "frameSequence",
  ] as const)("rejects mismatched %s", (key) => {
    const value = typeof binding[key] === "number" ? Number(binding[key]) + 1 : "other";
    receive(event({ [key]: value }));
    expect(control.getSnapshot().activity).toBeNull();
  });
  it("rejects old-frame pending, malformed points, manual origin and unknown phases", () => {
    for (const value of [
      event({ frameSequence: 2 }),
      event({ point: { x: NaN, y: 0.5 } }),
      event({ point: { x: -1, y: 0.5 } }),
      event({ point: { x: 1.01, y: 0.5 } }),
      { ...event(), origin: "manual" },
      { ...event(), phase: "moving" },
      null,
      {},
    ])
      receive(value);
    expect(control.getSnapshot().activity).toBeNull();
  });
  it("permits terminal receipt on a newer frame only with unchanged geometry and original action", () => {
    receive(event());
    control.bind({ ...binding, frameSequence: 5 });
    receive(event({ phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity?.phase).toBe("completed");
  });
  it("rejects unmatched and duplicate terminal receipts", () => {
    receive(event({ phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity).toBeNull();
    receive(event());
    receive(event({ actionId: "wrong", phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity?.phase).toBe("pending");
    receive(event({ phase: "failed", eventSequence: 2 }));
    receive(event({ phase: "completed", eventSequence: 3 }));
    expect(control.getSnapshot().activity?.phase).toBe("failed");
  });
  it("hides and rejects every late event on takeover until a new host control epoch", () => {
    receive(event());
    control.takeover();
    control.bind({ ...binding, frameSequence: 5 });
    receive(event({ frameSequence: 5, eventSequence: 2 }));
    expect(control.getSnapshot().activity).toBeNull();
    control.bind({ ...binding, controlEpoch: 3 });
    receive(event({ controlEpoch: 3 }));
    expect(control.getSnapshot().activity?.phase).toBe("pending");
  });
  it("geometry changes clear the pointer and reject old completion", () => {
    receive(event());
    control.bind({ ...binding, geometryRevision: 2, frameSequence: 5, width: 300, height: 400 });
    receive(event({ phase: "completed", eventSequence: 2 }));
    expect(control.getSnapshot().activity).toBeNull();
  });
  it("old source callbacks cannot publish after reconnect", () => {
    const stale = receive;
    const off = control.connect((fn) => {
      receive = fn;
      return () => {};
    });
    control.bind({ ...binding, controlEpoch: 3 });
    stale(event({ controlEpoch: 3 }));
    expect(control.getSnapshot().activity).toBeNull();
    receive(event({ controlEpoch: 3 }));
    expect(control.getSnapshot().activity).not.toBeNull();
    off();
    receive(event({ controlEpoch: 3, eventSequence: 2 }));
    expect(control.getSnapshot().activity).toBeNull();
  });
  it("text and key events have status only, without fabricated target coordinates", () => {
    receive(event({ action: "text", point: undefined }));
    expect(control.getSnapshot().activity?.point).toBeUndefined();
    receive(event({ action: "key", actionId: "a2", eventSequence: 2, point: { x: 0.5, y: 0.5 } }));
    expect(control.getSnapshot().activity?.action).toBe("text");
  });
  it("reset, null and invalid bindings hide activity", () => {
    receive(event());
    control.bind({ ...binding, width: Infinity });
    expect(control.getSnapshot().activity).toBeNull();
    expect(control.getSnapshot().binding).toBeNull();
    control.reset();
    receive(event());
    expect(control.getSnapshot().activity).toBeNull();
  });
});

it("shows a genuine pending event arriving one frame behind, only with identical geometry", () => {
  control.bind({ ...binding, frameSequence: 5 });
  receive(event());
  expect(control.getSnapshot().activity?.phase).toBe("pending");
  control.bind({ ...binding, frameSequence: 6 });
  receive(event({ actionId: "too-old", eventSequence: 2 }));
  expect(control.getSnapshot().activity?.actionId).toBe("a1");
  receive(event({ frameSequence: 6, geometryRevision: 2, eventSequence: 3 }));
  expect(control.getSnapshot().activity?.actionId).toBe("a1");
});
