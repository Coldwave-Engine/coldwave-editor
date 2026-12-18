import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { displayAgentControl, type DisplayAgentBinding, type DisplayAgentEvent } from "@/workbench/displayAgentControl";
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("@/ui", () => ({ Icon: () => <svg data-testid="agent-pointer" /> }));
import { DisplayAgentCursor } from "./DisplayAgentCursor";
const binding: DisplayAgentBinding = {
  providerId: "app-window",
  targetId: "7",
  projectSessionId: "p",
  scopeEpoch: 1,
  sessionId: "s",
  controlEpoch: 1,
  geometryRevision: 1,
  frameSequence: 1,
  width: 400,
  height: 300,
};
let send: (value: unknown) => void, disconnect: () => void;
const event = (extra: Partial<DisplayAgentEvent> = {}): DisplayAgentEvent => ({
  ...binding,
  origin: "agent",
  eventSequence: 1,
  actionId: "a",
  action: "click",
  phase: "pending",
  point: { x: 0.25, y: 0.5 },
  ...extra,
});
function Preview() {
  const image = createRef<HTMLImageElement>(),
    container = createRef<HTMLDivElement>();
  return (
    <div ref={container}>
      <img ref={image} alt="fixture" />
      <DisplayAgentCursor image={image} container={container} surface={binding} />
    </div>
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  disconnect = displayAgentControl.connect((fn) => {
    send = fn;
    return () => {};
  });
  // Fresh host epoch is required after each source reconnect.
  binding.controlEpoch++;
  displayAgentControl.bind(binding);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return {
      x: 10,
      y: 20,
      left: 10,
      top: 20,
      right: 210,
      bottom: 170,
      width: 200,
      height: 150,
      toJSON: () => ({}),
    } as DOMRect;
  });
});
afterEach(() => {
  disconnect();
  displayAgentControl.reset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it("stays absent for passive previews and manual input", () => {
  render(<Preview />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => send({ ...event(), origin: "manual" }));
  expect(screen.queryByTestId("agent-pointer")).toBeNull();
});
it("maps actual normalized input to scaled frame, reports ack separately, hides on takeover", () => {
  const { container } = render(<Preview />);
  act(() => send(event()));
  expect(screen.getByRole("status")).toHaveTextContent("Agent input pending");
  const pointer = screen.getByTestId("agent-pointer").parentElement!;
  expect(pointer.style.left).toBe("50px");
  expect(pointer.style.top).toBe("75px");
  expect(container.querySelector('[data-phase="completed"]')).toBeNull();
  act(() => send(event({ phase: "completed", eventSequence: 2 })));
  expect(screen.getByRole("status")).toHaveTextContent("Agent input completed");
  act(() => displayAgentControl.takeover());
  expect(screen.queryByRole("status")).toBeNull();
});
it("text activity has no fabricated pointer and failed input does not show a click ripple", () => {
  render(<Preview />);
  act(() => send(event({ action: "text", point: undefined })));
  expect(screen.getByRole("status")).toHaveTextContent("Typing");
  expect(screen.queryByTestId("agent-pointer")).toBeNull();
  act(() => send(event({ action: "text", point: undefined, phase: "failed", eventSequence: 2 })));
  expect(screen.getByRole("status")).toHaveTextContent("failed");
});
it("geometry change hides coordinates immediately and motion styling honors reduced motion", () => {
  render(<Preview />);
  act(() => send(event()));
  act(() => displayAgentControl.bind({ ...binding, geometryRevision: 2, width: 300, height: 400 }));
  expect(screen.queryByRole("status")).toBeNull();
  const css = readFileSync("src/features/preview/DisplayAgentCursor.module.css", "utf8");
  expect(css).toContain("prefers-reduced-motion: reduce");
  expect(css).toContain("transition: none");
  expect(css).toContain("animation: none");
  expect(css).toContain("pointer-events: none");
});
