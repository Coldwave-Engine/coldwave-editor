import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelDeparture, departFrom, takeDeparture } from "@/platform/travel";
import { installArrival } from "./arrival";
import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { executeAction } from "@/platform/actions";
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));

describe("the landing picture travels", () => {
  let stop: () => void;
  let animate: ReturnType<typeof vi.fn>;
  const from = new DOMRect(40, 580, 176, 98);
  const to = new DOMRect(260, 80, 640, 360);
  beforeEach(() => {
    useProject.setState({ project: null });
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    animate = vi.fn(() => ({ finished: new Promise(() => {}), cancel: vi.fn() }));
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 16));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    Object.defineProperty(Element.prototype, "animate", { configurable: true, value: animate });
    document.body.innerHTML =
      '<div id="root"><div data-testid="start-landing"><div id="well"><img src="data:image/png;base64,AA=="></div></div><div data-stage><div role="img" data-step="0" aria-label="游戏"></div></div></div>';
    vi.spyOn(document.querySelector("#well")!, "getBoundingClientRect").mockReturnValue(from);
    vi.spyOn(document.querySelector('[role="img"]')!, "getBoundingClientRect").mockReturnValue(to);
    stop = installArrival();
  });
  afterEach(() => {
    stop();
    takeDeparture(-1);
    document.body.innerHTML = "";
    Reflect.deleteProperty(Element.prototype, "animate");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it("travels from the well to the game in 420 ms in either language", () => {
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(32);
    expect(animate).toHaveBeenCalledWith(
      [
        { left: "40px", top: "580px", width: "176px", height: "98px", borderRadius: "4px" },
        { left: "260px", top: "80px", width: "640px", height: "360px", borderRadius: "0px" },
      ],
      { duration: 420, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    expect(document.querySelector("[data-travel]")?.getAttribute("src")).toContain("data:image/png");
    expect(takeDeparture(6000)).toBeNull();
  });
  it("holds the last start frame synchronously, before the editor can draw", () => {
    document.querySelector("[data-stage]")!.remove();
    departFrom(document.querySelector("#well"));
    expect(document.querySelector("[data-travel-cover]")).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(document.querySelector("[data-travel-cover]")).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
  it("keeps the destination picture hidden until the travelling picture is removed", () => {
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(32);
    const picture = document.querySelector<HTMLElement>('#root [role="img"]')!;
    expect(picture.style.visibility).toBe("hidden");
    stop();
    expect(picture.style.visibility).toBe("");
    expect(document.querySelector("[data-travel-cover]")).toBeNull();
  });
  it("reveals the live picture and removes every transition layer when the flight finishes", async () => {
    let finish!: () => void;
    animate.mockImplementationOnce(() => ({
      finished: new Promise<void>((resolve) => {
        finish = resolve;
      }),
      cancel: vi.fn(),
    }));
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(32);
    finish();
    await Promise.resolve();
    expect(document.querySelector<HTMLElement>('#root [role="img"]')!.style.visibility).toBe("");
    expect(document.querySelector("[data-travel], [data-travel-frame], [data-travel-cover]")).toBeNull();
  });
  it("shows no travel for reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(32);
    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelector("[data-travel]")).toBeNull();
  });
  it("cleans up a travelling picture when deactivated", () => {
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(32);
    expect(document.querySelector("[data-travel]")).not.toBeNull();
    stop();
    expect(document.querySelector("[data-travel]")).toBeNull();
  });
  it("expires an opening that never reaches a picture", () => {
    document.querySelector("[data-stage]")!.remove();
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(6100);
    expect(animate).not.toHaveBeenCalled();
    expect(takeDeparture(10000)).toBeNull();
  });
  it("releases a cancelled opening and never hides later columns", () => {
    document.querySelector("[data-stage]")!.remove();
    departFrom(document.querySelector("#well"));
    cancelDeparture();
    expect(document.querySelector("[data-travel-cover]")).toBeNull();
    vi.advanceTimersByTime(6100);
    expect(animate).not.toHaveBeenCalled();
  });
  it("does not start a late flight after the held frame expires", () => {
    const stage = document.querySelector("[data-stage]")!;
    stage.remove();
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(6100);
    expect(document.querySelector("[data-travel-cover]")).toBeNull();
    document.querySelector("#root")!.append(stage);
    vi.advanceTimersByTime(100);
    expect(animate).not.toHaveBeenCalled();
  });
  it("closing takes the picture back to the game's front well", () => {
    useProject.setState({ project: { root: "/games/one" } as ProjectInfo });
    useProject.setState({ project: null });
    expect(document.querySelector("[data-travel-cover]")).not.toBeNull();
    expect(executeAction).toHaveBeenCalledWith("start.front", { game: "/games/one" });
    const well = document.querySelector<HTMLElement>("#well")!;
    well.dataset.testid = "start-stage";
    document.querySelector("[data-stage]")!.remove();
    vi.advanceTimersByTime(32);
    expect(document.querySelector("[data-travel]")?.getAttribute("data-travel")).toBe("back");
    expect(well.style.visibility).toBe("hidden");
    stop();
    expect(well.style.visibility).toBe("");
  });
  it("closing with reduced motion creates no held frame or flight", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    useProject.setState({ project: { root: "/games/one" } as ProjectInfo });
    useProject.setState({ project: null });
    vi.advanceTimersByTime(32);
    expect(document.querySelector("[data-travel-cover]")).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
  it("takes a departure once and rejects an expired one", () => {
    stop();
    departFrom(document.querySelector("#well"));
    expect(takeDeparture(6000)).toMatchObject({ x: 40, width: 176 });
    expect(takeDeparture(6000)).toBeNull();
    departFrom(document.querySelector("#well"));
    vi.advanceTimersByTime(100);
    expect(takeDeparture(50)).toBeNull();
  });
});

it("installs the departure capture before the project listener can clear the canvas", () => {
  const activation = readFileSync("src/features/studio/index.ts", "utf8");
  expect(activation.indexOf("installArrival(),")).toBeLessThan(activation.indexOf("useProject.subscribe("));
});
