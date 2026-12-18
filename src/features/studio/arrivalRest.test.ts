import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { cancelDeparture, departFrom } from "@/platform/travel";
import { installArrival } from "./arrival";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));

let stop: () => void;
let finish: () => void;
let animate: ReturnType<typeof vi.fn>;
const cancellations: ReturnType<typeof vi.fn>[] = [];

beforeEach(() => {
  useProject.setState({ project: null });
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  cancellations.length = 0;
  animate = vi.fn(() => {
    const cancel = vi.fn();
    cancellations.push(cancel);
    return {
      cancel,
      finished: new Promise<void>((resolve) => {
        if (cancellations.length === 1) finish = resolve;
      }),
    };
  });
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
  document.body.innerHTML = `
    <div id="root">
      <div class="land" data-testid="start-landing">
        <div class="left"><div class="meta"><span>A</span><span>D</span></div></div>
        <div class="right"></div>
        <div data-testid="start-stage"><img src="data:image/png;base64,AA=="></div>
      </div>
      <div data-stage><div role="img" data-step="0"></div></div>
      <aside data-anchor="left"></aside><aside data-anchor="right"></aside>
      <footer><div data-transport></div></footer>
    </div>`;
  // Include the actual resting layout rules; jsdom does not load CSS Module imports.
  const sheet = document.createElement("style");
  sheet.textContent = readFileSync("src/features/start/Landing.module.css", "utf8");
  document.body.append(sheet);
  vi.spyOn(document.querySelector('[data-testid="start-stage"]')!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(354, 124, 640, 360),
  );
  vi.spyOn(document.querySelector('[role="img"]')!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(260, 80, 640, 360),
  );
  stop = installArrival();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
  Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function expectRest() {
  expect(document.querySelector("[data-travel], [data-travel-cover], [data-travel-frame]")).toBeNull();
  for (const element of document.querySelectorAll<HTMLElement>("#root, #root *")) {
    expect(element.style.transform).toBe("");
    expect(element.style.willChange).toBe("");
    const style = getComputedStyle(element);
    expect(["", "none"]).toContain(style.transform);
    expect(["", "auto"]).toContain(style.willChange);
  }
  for (const cancel of cancellations) expect(cancel).toHaveBeenCalledOnce();
}

it("leaves the resting start page without any transform or will-change", () => {
  vi.advanceTimersByTime(6100);
  expect(animate).not.toHaveBeenCalled();
  expectRest();
});

for (const direction of ["in", "back"])
  it.each(["finished", "cancelled", "deactivated"])(
    `removes every animation when travel ${direction} is %s`,
    async (end) => {
      if (direction === "in") departFrom(document.querySelector('[data-testid="start-stage"]'));
      else {
        useProject.setState({ project: { root: "/games/one" } as ProjectInfo });
        useProject.setState({ project: null });
      }
      vi.advanceTimersByTime(32);
      // The picture, held window, two columns and transport all participate.
      expect(animate).toHaveBeenCalledTimes(5);
      if (end === "finished") {
        finish();
        await Promise.resolve();
      } else if (end === "cancelled") cancelDeparture();
      else stop();
      expectRest();
    },
  );

it("does not add transforms or will-change for reduced motion", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  departFrom(document.querySelector('[data-testid="start-stage"]'));
  vi.advanceTimersByTime(32);
  expect(animate).not.toHaveBeenCalled();
  expectRest();
});
