import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { cancelDeparture, departFrom } from "@/platform/travel";
import { installArrival } from "./arrival";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));

const landing = `
  <div data-testid="start-stage" data-game-picture="/games/one"><img src="hero.png"></div>
  <div data-testid="start-scrub" data-game-picture="/games/one"><img src="scrubbed.png" style="visibility: visible"></div>
  <div data-game-picture="/games/other"><img src="other.png"></div>`;
const stage = '<div data-stage><div role="img" data-step="60"><img src="engine.png"></div></div>';
const copies = '[data-game-picture="/games/one"]';
let stop: () => void;
let finish: () => void;
let animations: { currentTime: number; finished: Promise<void>; cancel: () => void }[];

beforeEach(() => {
  useProject.setState({ project: null });
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  animations = [];
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: () => {
      const animation = {
        currentTime: 0,
        cancel: vi.fn(),
        finished: new Promise<void>((resolve) => {
          if (!animations.length) finish = resolve;
        }),
      };
      animations.push(animation);
      return animation;
    },
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 120, 640, 360));
  document.body.innerHTML = '<div id="root"></div>';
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

for (const direction of ["in", "back"] as const)
  describe(`one picture travelling ${direction}`, () => {
    for (const well of direction === "in" ? ["start-stage", "start-scrub"] : ["start-stage"])
      it.each(["finished", "cancelled"])(`hides every origin and destination from ${well} until %s`, async (end) => {
        const root = document.getElementById("root")!;
        root.innerHTML = direction === "in" ? landing : stage;
        if (direction === "in") departFrom(root.querySelector(`[data-testid="${well}"]`));
        else {
          useProject.setState({ project: { root: "/games/one" } as ProjectInfo });
          useProject.setState({ project: null });
        }
        const cover = document.querySelector<HTMLElement>("[data-travel-cover]")!;
        const origins = [...cover.querySelectorAll<HTMLImageElement>("img")].filter(
          (img) => !img.closest('[data-game-picture="/games/other"]'),
        );
        // During the engine wait the held page remains exactly as it was at the click.
        expect(origins).toHaveLength(direction === "in" ? 2 : 1);
        for (const origin of origins) expect(getComputedStyle(origin).visibility).toBe("visible");
        root.innerHTML = direction === "in" ? stage : landing;
        const restingVisibility = [...root.querySelectorAll<HTMLElement>("*")].map(
          (part) => [part, part.style.visibility] as const,
        );
        vi.advanceTimersByTime(32);
        expect(document.querySelector("[data-travel]")?.getAttribute("data-travel")).toBe(direction);
        const destinations = [...root.querySelectorAll<HTMLImageElement>(direction === "in" ? "img" : `${copies} img`)];
        // Start, middle, end, then scrub backwards and forwards without completing the flight.
        for (const at of [0, 210, 420, 210, 0, 210, 420]) {
          animations.forEach((animation) => (animation.currentTime = at));
          vi.advanceTimersByTime(16);
          for (const picture of [...origins, ...destinations])
            expect(getComputedStyle(picture).visibility, `${direction} at ${at} ms`).toBe("hidden");
          expect(document.querySelector("[data-travel]")).not.toBeNull();
          const other = document.querySelector('[data-game-picture="/games/other"] img')!;
          expect(getComputedStyle(other).visibility).toBe("visible");
        }
        if (end === "finished") {
          finish();
          await Promise.resolve();
        } else cancelDeparture();
        expect(document.querySelector("[data-travel], [data-travel-cover]")).toBeNull();
        for (const [part, visibility] of restingVisibility) expect(part.style.visibility).toBe(visibility);
        for (const picture of destinations) expect(getComputedStyle(picture).visibility).toBe("visible");
      });
  });
