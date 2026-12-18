import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { EngineFrame } from "@/bindings";
import { Moment } from "./TurnCard";
import { attachCanvas, feedStats, lastShown, offerFrame, resetFeed } from "./frames";
import { useStudio } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));

const frame = (step: number): EngineFrame => ({
  step,
  png: "AQI=",
  width: 960,
  height: 540,
  ms: 0,
  sentAt: 0,
  view: null,
  viewProjection: null,
  wound: null,
  keptTo: null,
  keyframes: null,
  took: null,
});
let decode: ReturnType<typeof vi.fn>;
let draw: ReturnType<typeof vi.fn>;
beforeEach(() => {
  draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: draw,
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  resetFeed();
  attachCanvas(document.createElement("canvas"));
  offerFrame(frame(0));
  decode = vi.fn(() => Promise.resolve());
  vi.stubGlobal(
    "Image",
    class {
      width = 960;
      height = 540;
      src = "";
      decode = decode;
    },
  );
  useStudio.setState({ phase: "ready", project: "game.toml", scene: "room.toml", step: 0 });
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(null);
});
afterEach(() => {
  attachCanvas(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("captures the requested moment at once without moving the game's frame or clock", async () => {
  vi.mocked(invoke).mockResolvedValue(frame(384));
  const { container } = render(<Moment step={384} />);
  await waitFor(() => expect(container.querySelector("canvas")).toHaveAttribute("data-step", "384"));
  expect(invoke).toHaveBeenCalledWith("engine_capture_at", { step: 384 });
  expect(draw).toHaveBeenCalledOnce();
  expect(lastShown()?.step).toBe(0);
  expect(feedStats().offered).toBe(1);
  expect(useStudio.getState().step).toBe(0);
});

it("keeps the old fallback when the host says capture at a step is unavailable", async () => {
  const { container } = render(<Moment step={384} />);
  await act(async () => {});
  expect(container.querySelector("canvas")).not.toHaveAttribute("data-step");
  expect(decode).not.toHaveBeenCalled();
  act(() => offerFrame(frame(384)));
  expect(container.querySelector("canvas")).toHaveAttribute("data-step", "384");
  expect(draw).toHaveBeenCalledOnce();
});

it("does not label a different returned step as the requested moment", async () => {
  vi.mocked(invoke).mockResolvedValue(frame(380));
  const { container } = render(<Moment step={384} />);
  await act(async () => {});
  expect(container.querySelector("canvas")).not.toHaveAttribute("data-step");
  expect(decode).not.toHaveBeenCalled();
});

it("discards a late decode after the moment changes and clears the old picture", async () => {
  vi.mocked(invoke).mockResolvedValue(frame(384));
  let finish!: () => void;
  decode.mockReturnValue(
    new Promise<void>((done) => {
      finish = done;
    }),
  );
  const { container, rerender } = render(<Moment step={384} />);
  await waitFor(() => expect(decode).toHaveBeenCalledOnce());
  vi.mocked(invoke).mockResolvedValue(null);
  rerender(<Moment step={400} />);
  await act(async () => finish());
  expect(container.querySelector("canvas")).not.toHaveAttribute("data-step");
  expect(draw).not.toHaveBeenCalled();
  act(() => offerFrame(frame(400)));
  expect(container.querySelector("canvas")).toHaveAttribute("data-step", "400");
  rerender(<Moment step={500} />);
  expect(container.querySelector("canvas")).not.toHaveAttribute("data-step");
});

it("keeps following shown frames after a capture refusal", async () => {
  vi.mocked(invoke).mockRejectedValue(new Error("The engine refused the picture"));
  const { container } = render(<Moment step={384} />);
  await act(async () => {});
  act(() => offerFrame(frame(384)));
  expect(container.querySelector("canvas")).toHaveAttribute("data-step", "384");
});
